package realtime

import (
	"context"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

// A malicious site must not be able to burn a browser client's short-lived,
// single-use ticket before websocket.Accept rejects its Origin.
func TestForeignOriginDoesNotConsumeTicket(t *testing.T) {
	tickets := NewTicketManager()
	token, _, err := tickets.Issue("user-1")
	if err != nil {
		t.Fatal(err)
	}
	handler := &HTTPHandler{tickets: tickets, originPattern: "chat.example.ru"}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/realtime?ticket="+token, nil)
	request.Header.Set("Origin", "https://malicious.example")
	recorder := httptest.NewRecorder()

	handler.connect(recorder, request)

	if recorder.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", recorder.Code)
	}
	if userID, valid := tickets.Consume(token); !valid || userID != "user-1" {
		t.Fatalf("valid ticket was consumed by a foreign origin; user=%q, valid=%v", userID, valid)
	}
}

func TestMalformedOriginDoesNotConsumeTicket(t *testing.T) {
	tickets := NewTicketManager()
	token, _, err := tickets.Issue("user-2")
	if err != nil {
		t.Fatal(err)
	}
	handler := &HTTPHandler{tickets: tickets, originPattern: "chat.example.ru"}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/realtime?ticket="+token, nil)
	request.Header.Set("Origin", "not a URL")
	recorder := httptest.NewRecorder()

	handler.connect(recorder, request)

	if recorder.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", recorder.Code)
	}
	if _, valid := tickets.Consume(token); !valid {
		t.Fatal("malformed origin consumed valid ticket")
	}
}

func TestInsecureSameHostOriginCannotBurnTicket(t *testing.T) {
	tickets := NewTicketManager()
	token, _, err := tickets.Issue("secure-user")
	if err != nil {
		t.Fatal(err)
	}
	handler := &HTTPHandler{tickets: tickets, originPattern: "chat.example.ru", originScheme: "https"}
	for _, origin := range []string{
		"http://chat.example.ru",
		"http://chat.example.ru:443",
		"https://chat.example.ru.evil.com",
		"https://attacker@chat.example.ru",
		"https://chat.example.ru/path",
		"https://chat.example.ru/?x=1",
	} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/realtime?ticket="+token, nil)
		req.Header.Set("Origin", origin)
		response := httptest.NewRecorder()
		handler.connect(response, req)
		if response.Code != http.StatusForbidden {
			t.Fatalf("origin %q unexpectedly accepted, status=%d", origin, response.Code)
		}
	}
	if userID, valid := tickets.Consume(token); !valid || userID != "secure-user" {
		t.Fatalf("invalid origins consumed valid ticket; user=%q valid=%v", userID, valid)
	}
}

func TestMissingWebsocketOriginFailsClosedWithoutConsumingTicket(t *testing.T) {
	tickets := NewTicketManager()
	token, _, err := tickets.Issue("browser-user")
	if err != nil {
		t.Fatal(err)
	}
	handler := &HTTPHandler{tickets: tickets, originPattern: "chat.example.ru", originScheme: "https"}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/realtime?ticket="+token, nil)
	response := httptest.NewRecorder()
	handler.connect(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("missing Origin accepted: status=%d", response.Code)
	}
	if userID, ok := tickets.Consume(token); !ok || userID != "browser-user" {
		t.Fatalf("missing Origin consumed valid ticket: %q %v", userID, ok)
	}
}

func TestSessionRevocationStopsRealtimeDelivery(t *testing.T) {
	var active atomic.Bool
	active.Store(true)
	h := &HTTPHandler{tickets: NewTicketManager(), hub: NewHub(), logger: slog.Default(), originPattern: "chat.example", originScheme: "https"}
	h.SetSessionCheck(func(_ context.Context, user, sid string) bool { return active.Load() && user == "u" && sid == "s" })
	srv := httptest.NewServer(http.HandlerFunc(h.connect))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	ticket, _, err := h.tickets.Issue("u:s")
	if err != nil {
		t.Fatal(err)
	}
	conn, _, err := websocket.Dial(ctx, "ws"+srv.URL[4:]+"?ticket="+ticket, &websocket.DialOptions{HTTPHeader: http.Header{"Origin": []string{"https://chat.example"}}})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	var event Event
	if err := wsjson.Read(ctx, conn, &event); err != nil || event.Type != "ready" {
		t.Fatalf("ready: %v %v", event, err)
	}
	active.Store(false)
	h.hub.Publish("u", Event{Type: "message"})
	if err := wsjson.Read(ctx, conn, &event); err == nil || ctx.Err() != nil {
		t.Fatalf("expected disconnect, got %v %v", event, err)
	}
	ticket, _, err = h.tickets.Issue("u:s")
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("GET", "/?ticket="+ticket, nil)
	req.Header.Set("Origin", "https://chat.example")
	res := httptest.NewRecorder()
	h.connect(res, req)
	if res.Code != http.StatusUnauthorized {
		t.Fatalf("revoked session got %d", res.Code)
	}
}
