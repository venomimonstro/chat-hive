package httpserver

import (
	"context"
	"net"
	"net/http"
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
	buckets    map[string]*rateBucket
	lastReport map[string]time.Time
	lastSweep  time.Time
}

type SecurityEventSink interface {
	RateLimitExceeded(ctx context.Context, sourceIP, bucket, method, path string, retryAfter int) error
}

func NewRateLimiter() *RateLimiter {
	now := time.Now()
	return &RateLimiter{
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
		case r.URL.Path == "/api/v1/contacts/resolve":
			rate, burst, bucketName = 0.1, 6, "contacts"
		case strings.HasSuffix(r.URL.Path, "/search"):
			rate, burst, bucketName = 1, 5, "history-search"
		case r.URL.Path == "/api/v1/auth/email/start":
			// Preserve strict anti-enumeration / SMTP abuse rate limits.
			rate, burst, bucketName = 0.5, 8, "auth-start"
		case r.URL.Path == "/api/v1/auth/refresh" || r.URL.Path == "/api/v1/auth/session":
			// Frequent session reads and refreshes from users behind one
			// office NAT must not exhaust the login-attempt budget.
			rate, burst, bucketName = 20, 80, "auth-session"
		case strings.HasPrefix(r.URL.Path, "/api/v1/auth/"):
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
		key := bucketName + ":" + ip
		allowed, retryAfter := limiter.Allow(key, rate, burst)
		if !allowed {
			if sink != nil && limiter.ShouldReport(key, time.Minute) {
				sourceIP := ip
				if sourceIP == "unknown" {
					sourceIP = ""
				}
				go func() {
					ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
					defer cancel()
					_ = sink.RateLimitExceeded(ctx, sourceIP, bucketName, r.Method, r.URL.Path, retryAfter)
				}()
			}
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": map[string]string{"code": "rate_limited", "message": "Too many requests"}})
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
