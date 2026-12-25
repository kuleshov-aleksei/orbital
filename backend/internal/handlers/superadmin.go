package handlers

import (
	"context"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/ratelimit"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

const (
	superadminScheme             = "Superadmin "
	superadminFailuresPerWindow  = 10
	superadminFailureLimitWindow = time.Minute

	superadminContextKey contextKey = "superadmin"
)

// RequireSuperadmin guards /api/superadmin: only the superadmin key gets
// through ("Authorization: Superadmin <key>"), never a user's token. It puts
// no user in the context, so handlers behind it have no caller id.
func RequireSuperadmin(keys *service.SuperadminService, limiter *ratelimit.Limiter) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			key, ok := strings.CutPrefix(r.Header.Get("Authorization"), superadminScheme)
			if !ok || !keys.Verify(key) {
				ip := ratelimit.ClientIP(r)
				if allowed, retry := limiter.Allow("superadmin-failed:"+ip, superadminFailuresPerWindow, superadminFailureLimitWindow); !allowed {
					ratelimit.WriteTooManyRequests(w, retry)
					return
				}
				log.Printf("[Superadmin] Refused a request from %s: wrong or missing key", ip)
				http.Error(w, "Superadmin key required", http.StatusUnauthorized)
				return
			}
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), superadminContextKey, true)))
		})
	}
}

// SuperadminSession handles GET /api/superadmin/session: the console asks it
// whether a key is right.
func SuperadminSession(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, map[string]bool{"ok": true})
}

// roleActorFromRequest returns who manages roles: the superadmin on its own
// routes, otherwise the signed-in user.
func roleActorFromRequest(r *http.Request) (service.Subject, bool) {
	if isSuperadmin, _ := r.Context().Value(superadminContextKey).(bool); isSuperadmin {
		return service.Subject{IsSuperadmin: true}, true
	}
	return subjectFromRequest(r)
}
