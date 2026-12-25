package handlers

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
)

func TestWriteJSONSendsEmptyListsAsArrays(t *testing.T) {
	var none []*models.DebugLog
	for _, c := range []struct {
		name string
		in   any
		want string
	}{
		{"nil slice", none, "[]"},
		{"empty slice", []string{}, "[]"},
		{"filled slice", []string{"a"}, `["a"]`},
		{"nil", nil, "null"},
		{"map", map[string]int{"n": 1}, `{"n":1}`},
	} {
		rec := httptest.NewRecorder()
		writeJSON(rec, c.in)
		if got := strings.TrimSpace(rec.Body.String()); got != c.want {
			t.Errorf("%s: %s, want %s", c.name, got, c.want)
		}
	}
}
