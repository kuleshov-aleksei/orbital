package metrics

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/gorilla/mux"
	"github.com/prometheus/client_golang/prometheus"
	dto "github.com/prometheus/client_model/go"
)

func value(t *testing.T, c prometheus.Collector) float64 {
	t.Helper()
	ch := make(chan prometheus.Metric, 1)
	go func() { c.Collect(ch); close(ch) }()
	var sum float64
	for m := range ch {
		var pb dto.Metric
		if err := m.Write(&pb); err != nil {
			t.Fatal(err)
		}
		switch {
		case pb.Counter != nil:
			sum += pb.Counter.GetValue()
		case pb.Gauge != nil:
			sum += pb.Gauge.GetValue()
		case pb.Histogram != nil:
			sum += float64(pb.Histogram.GetSampleCount())
		}
	}
	return sum
}

func TestReason(t *testing.T) {
	proxyErr := &url.Error{Op: "Get", URL: "https://example.com", Err: &net.OpError{Op: "proxyconnect", Net: "tcp", Err: syscall.ECONNREFUSED}}
	cases := []struct {
		name string
		err  error
		want string
	}{
		{"status 404", fmt.Errorf("fetch: %w", StatusError{Code: 404}), "http_4xx"},
		{"status 502", StatusError{Code: 502}, "http_5xx"},
		{"proxy", proxyErr, "proxy"},
		{"deadline", fmt.Errorf("x: %w", context.DeadlineExceeded), "timeout"},
		{"canceled", context.Canceled, "canceled"},
		{"dns", &url.Error{Op: "Get", URL: "https://nope.invalid", Err: &net.OpError{Op: "dial", Err: &net.DNSError{Err: "no such host", Name: "nope.invalid"}}}, "dns"},
		{"refused", &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ECONNREFUSED}, "network"},
		{"tls", errors.New("tls: handshake failure"), "tls"},
		{"other", errors.New("boom"), "other"},
	}
	for _, c := range cases {
		if got := Reason(c.err); got != c.want {
			t.Errorf("%s: Reason = %q, want %q", c.name, got, c.want)
		}
	}
}

func TestObserve(t *testing.T) {
	reqs := externalRequests.WithLabelValues(ServiceEmail)
	errs := externalErrors.WithLabelValues(ServiceEmail, "http_5xx")
	r0, e0 := value(t, reqs), value(t, errs)

	Observe(ServiceEmail, time.Now(), nil)
	Observe(ServiceEmail, time.Now(), StatusError{Code: 503})

	if got := value(t, reqs) - r0; got != 2 {
		t.Errorf("requests += %v, want 2", got)
	}
	if got := value(t, errs) - e0; got != 1 {
		t.Errorf("errors += %v, want 1", got)
	}
}

func TestHTTPMiddleware(t *testing.T) {
	r := mux.NewRouter()
	r.Use(HTTPMiddleware)
	r.HandleFunc("/api/rooms/{id}", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	})
	r.HandleFunc("/ws/{roomId}", func(w http.ResponseWriter, _ *http.Request) {})

	ok := httpRequests.WithLabelValues("GET", "/api/rooms/{id}", "418")
	ws := httpRequests.WithLabelValues("GET", "/ws/{roomId}", "200")
	ok0, ws0 := value(t, ok), value(t, ws)

	for _, path := range []string{"/api/rooms/20261110145113MiTbtB", "/ws/20261110145113MiTbtB"} {
		r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", path, nil))
	}
	if got := value(t, ok) - ok0; got != 1 {
		t.Errorf("templated route count += %v, want 1", got)
	}
	if got := value(t, ws) - ws0; got != 0 {
		t.Errorf("websocket route counted: += %v, want 0", got)
	}
}

func TestHandlerServesOrbitalMetrics(t *testing.T) {
	SetWebSocketStats(func() (int, int) { return 3, 2 })
	rec := httptest.NewRecorder()
	Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/metrics", nil))
	body := rec.Body.String()
	for _, want := range []string{"orbital_build_info", "orbital_external_requests_total", "orbital_websocket_clients 3", "orbital_websocket_room_clients 2", "go_goroutines"} {
		if !strings.Contains(body, want) {
			t.Errorf("metrics output lacks %s", want)
		}
	}
}
