package httpserver

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"
)

type rateBucket struct {
	tokens     float64
	last       time.Time
	lastAccess time.Time
}

const maxTrackedClientBuckets = 50_000

type RateLimiter struct {
	mu         sync.Mutex
	writers    chan struct{}
	buckets    map[string]*rateBucket
	lastReport map[string]time.Time
	lastSweep  time.Time
}

type SecurityEventSink interface {
	RecordBoundary(ctx context.Context, sourceIP, bucket, method string, status, retryAfter int) error
}

func NewRateLimiter() *RateLimiter {
	now := time.Now()
	return &RateLimiter{
		writers:    make(chan struct{}, 8),
		buckets:    make(map[string]*rateBucket),
		lastReport: make(map[string]time.Time),
		lastSweep:  now,
	}
}

func (l *RateLimiter) Allow(key string, ratePerSecond, burst float64) (bool, int) {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if now.Sub(l.lastSweep) > 5*time.Minute || len(l.buckets) > 50_000 {
		cutoff := now.Add(-15 * time.Minute)
		for candidate, bucket := range l.buckets {
			if bucket.lastAccess.Before(cutoff) {
				delete(l.buckets, candidate)
			}
		}
		for candidate, reported := range l.lastReport {
			if reported.Before(cutoff) {
				delete(l.lastReport, candidate)
			}
		}
		l.lastSweep = now
	}
	bucket := l.buckets[key]
	if bucket == nil && len(l.buckets) >= maxTrackedClientBuckets {
		// A spoofed/proxy-address flood cannot grow the map without bound.
		// Unknown sources fail closed until stale buckets are collected.
		return false, 60
	}
	if bucket == nil {
		bucket = &rateBucket{tokens: burst, last: now, lastAccess: now}
		l.buckets[key] = bucket
	}
	elapsed := now.Sub(bucket.last).Seconds()
	bucket.tokens += elapsed * ratePerSecond
	if bucket.tokens > burst {
		bucket.tokens = burst
	}
	bucket.last = now
	bucket.lastAccess = now
	if bucket.tokens >= 1 {
		bucket.tokens -= 1
		return true, 0
	}
	wait := int((1-bucket.tokens)/ratePerSecond) + 1
	if wait < 1 {
		wait = 1
	}
	return false, wait
}

func (l *RateLimiter) ShouldReport(key string, interval time.Duration) bool {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if previous, ok := l.lastReport[key]; ok && now.Sub(previous) < interval {
		return false
	}
	if len(l.lastReport) >= maxTrackedClientBuckets {
		return false
	}
	l.lastReport[key] = now
	return true
}

func rateLimitMiddleware(limiter *RateLimiter, sink SecurityEventSink, resolveClientIP func(*http.Request) string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health/live" || r.URL.Path == "/health/ready" {
			next.ServeHTTP(w, r)
			return
		}
		ip := "unknown"
		if resolveClientIP != nil {
			ip = resolveClientIP(r)
		} else {
			ip = remoteIP(r)
		}
		rate, burst, bucketName := 20.0, 40.0, "general"
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/v1/groups") && r.Method == "POST":
			rate, burst, bucketName = 0.2, 6, "group-write"
		case strings.HasSuffix(r.URL.Path, "/files"):
			rate, burst, bucketName = 6, 20, "file-upload"
		case strings.HasPrefix(r.URL.Path, "/api/v1/contacts/profile/"):
			rate, burst, bucketName = 0.5, 10, "profile-preview"
		case r.URL.Path == "/api/v1/contacts/resolve" || r.URL.Path == "/api/v1/contacts/search":
			rate, burst, bucketName = 0.1, 6, "contacts"
		case strings.HasSuffix(r.URL.Path, "/search"):
			rate, burst, bucketName = 1, 5, "history-search"
		case strings.HasPrefix(r.URL.Path, "/api/v1/admin/"):
			rate, burst, bucketName = 5, 30, "admin"
		case (strings.HasPrefix(r.URL.Path, "/api/v1/me/identities/") && strings.HasSuffix(r.URL.Path, "/start")) || r.URL.Path == "/api/v1/auth/email/start" || r.URL.Path == "/api/v1/auth/phone/start" || r.URL.Path == "/api/v1/auth/yandex/start":
			// Preserve strict anti-enumeration / SMTP abuse rate limits.
			rate, burst, bucketName = 1.0/15, 8, "auth-start"
		case r.URL.Path == "/api/v1/auth/refresh" || r.URL.Path == "/api/v1/auth/session":
			// Frequent session reads and refreshes from users behind one
			// office NAT must not exhaust the login-attempt budget.
			rate, burst, bucketName = 20, 80, "auth-session"
		case strings.HasPrefix(r.URL.Path, "/api/v1/auth/") || strings.HasPrefix(r.URL.Path, "/api/v1/me/identities/"):
			rate, burst, bucketName = 2, 20, "auth-login"
		case strings.Contains(r.URL.Path, "/media/images") && r.Method == http.MethodPost:
			rate, burst, bucketName = 0.25, 5, "upload"
		case strings.Contains(r.URL.Path, "/messages") && r.Method == http.MethodPost:
			rate, burst, bucketName = 12, 48, "message"
		case r.URL.Path == "/api/v1/realtime/ticket":
			rate, burst, bucketName = 5, 30, "realtime-ticket"
		case r.URL.Path == "/api/v1/growth/events" && r.Method == http.MethodPost:
			rate, burst, bucketName = 1, 10, "growth"
		}
		source := ip
		if addr, err := netip.ParseAddr(ip); err == nil {
			addr = addr.Unmap()
			source = addr.String()
			if addr.Is6() && strings.HasPrefix(bucketName, "auth-") && bucketName != "auth-session" {
				source = netip.PrefixFrom(addr, 64).Masked().String()
			}
		}
		key := bucketName + ":" + source
		allowed, retryAfter := limiter.Allow(key, rate, burst)
		if !allowed {
			limiter.report(sink, key, ip, bucketName, r.Method, 429, retryAfter)
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": map[string]string{"code": "rate_limited", "message": "Too many requests"}})
			return
		}
		if bucketName == "admin" || bucketName == "auth-login" || bucketName == "auth-start" || strings.HasPrefix(r.URL.Path, "/api/v1/chats/") || strings.HasPrefix(r.URL.Path, "/api/v1/messages/") {
			wrapped := &statusWriter{ResponseWriter: w}
			next.ServeHTTP(wrapped, r)
			code := wrapped.status
			if code == 401 || code == 403 || code == 404 || code == 429 {
				scope := bucketName
				if scope != "admin" && scope != "auth-login" && scope != "auth-start" {
					scope = "chat"
				}
				limiter.report(sink, scope+":"+source, ip, scope, r.Method, code, 0)
			}
			return
		}
		next.ServeHTTP(w, r)
	})
}

func remoteIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	if parsed := net.ParseIP(strings.TrimSpace(r.RemoteAddr)); parsed != nil {
		return parsed.String()
	}
	return "unknown"
}

// Keep database logging bounded and independent of request cancellation.
// Only fixed scopes and methods are stored, never paths, credentials or message bodies.
func (l *RateLimiter) report(s SecurityEventSink, key, ip, scope, method string, status, retry int) {
	if s == nil || !l.ShouldReport(key+":"+strconv.Itoa(status), time.Minute) {
		return
	}
	if net.ParseIP(ip) == nil {
		ip = ""
	}
	switch method {
	case "GET", "POST", "PUT", "DELETE", "PATCH", "HEAD":
	default:
		method = "OTHER"
	}
	select {
	case l.writers <- struct{}{}:
	default:
		return
	}
	go func() {
		defer func() { <-l.writers }()
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := s.RecordBoundary(ctx, ip, scope, method, status, retry); err != nil {
			slog.Warn("security event write failed", "scope", scope, "status", status)
		}
	}()
}
