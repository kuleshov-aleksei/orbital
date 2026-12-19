// Package metrics holds the server's Prometheus metrics: HTTP traffic,
// WebSocket connections and calls to outside services (link previews,
// Immich ML, SMTP, FCM, Web Push). They are served on a separate listener
// (METRICS_ADDR), never through the public API (docs/CONFIGURATION.md).
//
// Labels stay low-cardinality and carry no personal data: routes are mux
// templates, never raw paths, and errors are reduced to a short reason.
package metrics

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"github.com/kuleshov-aleksei/orbital/internal/version"
)

// Outside services, the values of the "service" label.
const (
	ServiceLinkPreview = "link_preview"
	ServiceML          = "ml"
	ServiceEmail       = "email"
	ServicePushFCM     = "push_fcm"
	ServicePushWebPush = "push_webpush"
)

var registry = prometheus.NewRegistry()

var (
	externalRequests = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "orbital_external_requests_total",
		Help: "Calls to outside services, by service.",
	}, []string{"service"})
	externalErrors = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "orbital_external_errors_total",
		Help: "Failed calls to outside services, by service and reason.",
	}, []string{"service", "reason"})
	externalDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "orbital_external_request_duration_seconds",
		Help:    "Duration of calls to outside services.",
		Buckets: []float64{.05, .1, .25, .5, 1, 2.5, 5, 10, 30},
	}, []string{"service"})

	httpRequests = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "orbital_http_requests_total",
		Help: "HTTP requests served, by method, route template and status code.",
	}, []string{"method", "route", "code"})
	httpDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "orbital_http_request_duration_seconds",
		Help:    "Duration of HTTP requests, by method and route template.",
		Buckets: prometheus.DefBuckets,
	}, []string{"method", "route"})
	httpInFlight = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "orbital_http_requests_in_flight",
		Help: "HTTP requests being served now.",
	})

	buildInfo = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "orbital_build_info",
		Help: "Always 1, labelled with the server version.",
	}, []string{"version"})
)

func init() {
	registry.MustRegister(
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
		externalRequests, externalErrors, externalDuration,
		httpRequests, httpDuration, httpInFlight,
		buildInfo, wsCollector{},
	)
	buildInfo.WithLabelValues(version.GetVersion()).Set(1)
	// Show the series at 0 before the first event, so rate() and alerts
	// work from the start.
	for _, s := range []string{ServiceLinkPreview, ServiceML, ServiceEmail, ServicePushFCM, ServicePushWebPush} {
		externalRequests.WithLabelValues(s)
	}
}

// Handler serves the metrics in the Prometheus text format.
func Handler() http.Handler {
	return promhttp.HandlerFor(registry, promhttp.HandlerOpts{Registry: registry})
}

// StatusError is an HTTP answer outside 2xx from an outside service. Wrap
// it into the returned error so Reason can tell 4xx from 5xx.
type StatusError struct{ Code int }

func (e StatusError) Error() string { return fmt.Sprintf("status %d", e.Code) }

// Observe records one call to service that started at start; err is its
// outcome (nil on success).
func Observe(service string, start time.Time, err error) {
	externalRequests.WithLabelValues(service).Inc()
	externalDuration.WithLabelValues(service).Observe(time.Since(start).Seconds())
	if err != nil {
		externalErrors.WithLabelValues(service, Reason(err)).Inc()
	}
}

// Reason reduces err to one of a few label values: timeout, canceled,
// proxy, dns, tls, network, http_4xx, http_5xx or other.
func Reason(err error) string {
	if err == nil {
		return ""
	}
	var status StatusError
	if errors.As(err, &status) {
		if status.Code >= 500 {
			return "http_5xx"
		}
		return "http_4xx"
	}
	// The proxy check comes first: a dead corporate proxy shows up as a
	// net.OpError (often a timeout) with op "proxyconnect".
	if strings.Contains(err.Error(), "proxyconnect") {
		return "proxy"
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "timeout"
	}
	if errors.Is(err, context.Canceled) {
		return "canceled"
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return "timeout"
	}
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		return "dns"
	}
	if isTLS(err) {
		return "tls"
	}
	var opErr *net.OpError
	var errno syscall.Errno
	if errors.As(err, &opErr) || errors.As(err, &errno) {
		return "network"
	}
	return "other"
}

func isTLS(err error) bool {
	var recordErr tls.RecordHeaderError
	var certErr *tls.CertificateVerificationError
	var unknownAuth x509.UnknownAuthorityError
	var hostErr x509.HostnameError
	var invalidErr x509.CertificateInvalidError
	return errors.As(err, &recordErr) || errors.As(err, &certErr) ||
		errors.As(err, &unknownAuth) || errors.As(err, &hostErr) || errors.As(err, &invalidErr) ||
		strings.Contains(err.Error(), "tls: ")
}

// WebSocketStats reports the connected WebSocket clients and how many of
// them are subscribed to a room. It runs on every scrape.
type WebSocketStats func() (clients, inRoom int)

var wsStats atomic.Pointer[WebSocketStats]

// SetWebSocketStats installs the source of the WebSocket gauges (the hub).
// The hub removes clients in several places, so the gauges are read from
// its maps at scrape time instead of being counted up and down.
func SetWebSocketStats(f WebSocketStats) { wsStats.Store(&f) }

var (
	wsClientsDesc = prometheus.NewDesc("orbital_websocket_clients",
		"Connected (authenticated) WebSocket clients.", nil, nil)
	wsRoomClientsDesc = prometheus.NewDesc("orbital_websocket_room_clients",
		"WebSocket clients subscribed to a room.", nil, nil)
)

type wsCollector struct{}

func (wsCollector) Describe(ch chan<- *prometheus.Desc) {
	ch <- wsClientsDesc
	ch <- wsRoomClientsDesc
}

func (wsCollector) Collect(ch chan<- prometheus.Metric) {
	var clients, inRoom int
	if f := wsStats.Load(); f != nil {
		clients, inRoom = (*f)()
	}
	ch <- prometheus.MustNewConstMetric(wsClientsDesc, prometheus.GaugeValue, float64(clients))
	ch <- prometheus.MustNewConstMetric(wsRoomClientsDesc, prometheus.GaugeValue, float64(inRoom))
}
