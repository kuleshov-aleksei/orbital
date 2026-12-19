// Package linkpreview makes link previews (embeds) for text channel
// messages: it fetches the linked page on the server, reads its OpenGraph
// tags and proxies the preview image through S3, so viewers never contact
// third-party sites (docs/specs/CHAT_SYSTEM.md §7.15).
package linkpreview

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"syscall"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/metrics"
	"github.com/kuleshov-aleksei/orbital/internal/service/outbound"
)

const (
	fetchTimeout  = 6 * time.Second
	maxRedirects  = 3
	maxHTMLBytes  = 1 << 20
	maxImageBytes = 8 << 20
	userAgent     = "Mozilla/5.0 (compatible; OrbitalBot/1.0; link previews)"
)

var (
	errBlockedAddress = errors.New("address not allowed")
	errTooLarge       = errors.New("response too large")
)

// cgnat is 100.64.0.0/10 (carrier-grade NAT, also Tailscale/Headscale).
var cgnat = netip.MustParsePrefix("100.64.0.0/10")

// publicAddr reports whether a resolved address may be fetched: no
// loopback, private, link-local (cloud metadata), CGNAT, multicast or
// unspecified addresses.
func publicAddr(a netip.Addr) bool {
	a = a.Unmap()
	return a.IsValid() && a.IsGlobalUnicast() && !a.IsPrivate() && !cgnat.Contains(a) &&
		!a.IsLoopback() && !a.IsLinkLocalUnicast()
}

// Fetcher downloads pages and images. Only public addresses are fetched:
//   - direct connections are checked after DNS resolution, in the dialer,
//     which covers redirects and DNS rebinding;
//   - through the admin-set outbound proxy, the target host is resolved and
//     checked before each request (redirects included) and the proxy
//     connects. The proxy resolves the name again, so a rebinding DNS server
//     could still win that race; the proxy itself may be on a private
//     address (it is set by a super admin).
type Fetcher struct {
	client *http.Client
}

// NewFetcher returns a Fetcher. proxy may be nil (always direct).
// allowPrivate turns the address check off (tests against httptest servers
// only).
func NewFetcher(allowPrivate bool, proxy *outbound.Proxy) *Fetcher {
	checked := &net.Dialer{
		Timeout: fetchTimeout,
		Control: func(_, address string, _ syscall.RawConn) error {
			if allowPrivate {
				return nil
			}
			ap, err := netip.ParseAddrPort(address)
			if err != nil || !publicAddr(ap.Addr()) {
				return errBlockedAddress
			}
			return nil
		},
	}
	plain := &net.Dialer{Timeout: fetchTimeout}
	transport := &http.Transport{
		Proxy: func(req *http.Request) (*url.URL, error) {
			pu := proxy.URL()
			if pu == nil {
				return nil, nil
			}
			if !allowPrivate {
				if err := checkHost(req.Context(), req.URL.Hostname()); err != nil {
					return nil, err
				}
			}
			return pu, nil
		},
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			// The connection to the proxy itself is not checked.
			if pu := proxy.URL(); pu != nil && strings.EqualFold(addr, pu.Host) {
				return plain.DialContext(ctx, network, addr)
			}
			return checked.DialContext(ctx, network, addr)
		},
		TLSHandshakeTimeout:   fetchTimeout,
		ResponseHeaderTimeout: fetchTimeout,
		MaxIdleConns:          16,
		IdleConnTimeout:       30 * time.Second,
	}
	return &Fetcher{client: &http.Client{
		Transport: transport,
		Timeout:   fetchTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= maxRedirects {
				return errors.New("too many redirects")
			}
			if !allowedURL(req.URL) {
				return errBlockedAddress
			}
			return nil
		},
	}}
}

// checkHost resolves a host and refuses it unless every address is public.
func checkHost(ctx context.Context, host string) error {
	if a, err := netip.ParseAddr(host); err == nil {
		if !publicAddr(a) {
			return errBlockedAddress
		}
		return nil
	}
	addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return err
	}
	if len(addrs) == 0 {
		return errBlockedAddress
	}
	for _, a := range addrs {
		if !publicAddr(a) {
			return errBlockedAddress
		}
	}
	return nil
}

// allowedURL accepts http(s) URLs without credentials.
func allowedURL(u *url.URL) bool {
	return (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && u.User == nil
}

// response is a fetched body.
type response struct {
	finalURL    *url.URL
	contentType string // media type, lower case, no parameters
	charset     string
	body        []byte
}

// get fetches rawURL. HTML bodies are cut at maxHTMLBytes (the head is all
// we need); images larger than maxImageBytes fail.
func (f *Fetcher) get(ctx context.Context, rawURL, accept string) (*response, error) {
	u, err := url.Parse(rawURL)
	if err != nil || !allowedURL(u) {
		return nil, fmt.Errorf("bad url")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", accept)
	req.Header.Set("Accept-Language", "en,ru;q=0.8,*;q=0.5")
	start := time.Now()
	resp, err := f.client.Do(req)
	if err != nil {
		// A refused private address is our own guard, not an outside failure.
		if !errors.Is(err, errBlockedAddress) {
			metrics.Observe(metrics.ServiceLinkPreview, start, err)
		}
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		err := metrics.StatusError{Code: resp.StatusCode}
		metrics.Observe(metrics.ServiceLinkPreview, start, err)
		return nil, err
	}
	metrics.Observe(metrics.ServiceLinkPreview, start, nil)
	mt, params, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	out := &response{finalURL: resp.Request.URL, contentType: strings.ToLower(mt), charset: params["charset"]}

	limit := int64(maxHTMLBytes)
	if strings.HasPrefix(out.contentType, "image/") {
		limit = maxImageBytes
		if resp.ContentLength > limit {
			return nil, errTooLarge
		}
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(body)) > limit {
		if strings.HasPrefix(out.contentType, "image/") {
			return nil, errTooLarge
		}
		body = body[:limit]
	}
	out.body = body
	return out, nil
}

// FetchImage downloads an image (at most 8 MB) from a public https address,
// with the same address checks as previews. Theme submissions use it to
// copy external images into object storage (docs/specs/THEMES.md).
func (f *Fetcher) FetchImage(ctx context.Context, rawURL string) ([]byte, error) {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme != "https" || !allowedURL(u) {
		return nil, errors.New("only https URLs can be copied")
	}
	r, err := f.get(ctx, u.String(), "image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.8")
	if err != nil {
		return nil, err
	}
	if !strings.HasPrefix(r.contentType, "image/") {
		return nil, fmt.Errorf("not an image (%s)", r.contentType)
	}
	return r.body, nil
}
