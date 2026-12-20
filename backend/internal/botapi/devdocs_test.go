package botapi

import (
	"fmt"
	"io/fs"
	"math/bits"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
)

func docsRouter() *mux.Router {
	r := mux.NewRouter()
	NewREST(RESTDeps{}).Register(r)
	return r
}

func getDoc(t *testing.T, r http.Handler, method, path string) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(method, path, nil))
	return w
}

func TestDocsDenied(t *testing.T) {
	r := docsRouter()
	for _, p := range []string{
		Base + "/docs/nope.txt",
		Base + "/docs/devdocs.go",           // not part of the docs
		Base + "/docs/../rest.go",           // traversal
		Base + "/docs/examples/../llms.txt", // not clean
		Base + "/docs/examples",             // a folder
		Base + "/docs/examples/",
	} {
		// Unclean paths get the router's redirect to the clean one, which
		// is outside the docs.
		if w := getDoc(t, r, http.MethodGet, p); w.Code != http.StatusNotFound && w.Code != http.StatusMovedPermanently {
			t.Errorf("GET %s = %d, want 404 or 301", p, w.Code)
		}
	}
	if w := getDoc(t, r, http.MethodPost, Base+"/docs/llms.txt"); w.Code == http.StatusOK {
		t.Errorf("POST docs = 200")
	}
}

func TestDocsServed(t *testing.T) {
	r := docsRouter()
	entry, err := fs.ReadFile(devdocsFS, "devdocs/"+DocsEntry)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{Base + "/docs", Base + "/docs/", Base + "/docs/llms.txt"} {
		w := getDoc(t, r, http.MethodGet, p)
		if w.Code != http.StatusOK || w.Body.String() != string(entry) {
			t.Fatalf("GET %s = %d (%d bytes)", p, w.Code, w.Body.Len())
		}
		if ct := w.Header().Get("Content-Type"); ct != "text/plain; charset=utf-8" {
			t.Errorf("GET %s Content-Type = %q", p, ct)
		}
	}
	// Every embedded file is served, without a token.
	_ = fs.WalkDir(devdocsFS, "devdocs", func(p string, d fs.DirEntry, _ error) error {
		if d.IsDir() {
			return nil
		}
		name := strings.TrimPrefix(p, "devdocs/")
		w := getDoc(t, r, http.MethodGet, Base+"/docs/"+name)
		if w.Code != http.StatusOK || w.Body.Len() == 0 {
			t.Errorf("GET docs/%s = %d", name, w.Code)
		}
		if w.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("docs/%s: no nosniff", name)
		}
		return nil
	})
}

var guideLink = regexp.MustCompile(`\]\(([^)#:]+)\)`)

// The guide links every file of the docs, every link resolves, and it names
// every intent, event and permission bit of the server.
func TestDocsGuideComplete(t *testing.T) {
	guide := readDoc(t, DocsEntry)

	linked := map[string]bool{}
	for _, m := range guideLink.FindAllStringSubmatch(guide, -1) {
		linked[m[1]] = true
		if _, err := fs.Stat(devdocsFS, "devdocs/"+m[1]); err != nil {
			t.Errorf("llms.txt links %s, which isn't in devdocs/", m[1])
		}
	}
	_ = fs.WalkDir(devdocsFS, "devdocs", func(p string, d fs.DirEntry, _ error) error {
		if name := strings.TrimPrefix(p, "devdocs/"); !d.IsDir() && !linked[name] {
			t.Errorf("llms.txt doesn't link %s", name)
		}
		return nil
	})

	for _, intent := range models.BotIntents {
		if !strings.Contains(guide, "`"+intent+"`") {
			t.Errorf("llms.txt doesn't name intent %s", intent)
		}
	}
	for _, ev := range []string{EventBotPermissionsUpdate, EventInteractionCreate, EventMessageCreate, EventMessageUpdate,
		EventMessageDelete, EventVoiceStateUpdate, EventMemberAdd, EventMemberUpdate, EventMemberRemove, EventRoomCreate,
		EventRoomUpdate, EventRoomDelete} {
		if !strings.Contains(guide, "`"+ev+"`") {
			t.Errorf("llms.txt doesn't name event %s", ev)
		}
	}
	for _, cb := range []string{CallbackReply, CallbackDefer, CallbackUpdateMessage, CallbackDeferUpdate, CallbackModal} {
		if !strings.Contains(guide, "`"+cb+"`") {
			t.Errorf("llms.txt doesn't name callback type %s", cb)
		}
	}
	for name, bit := range permissions.Names {
		if bits.OnesCount64(uint64(bit)) != 1 {
			continue
		}
		want := fmt.Sprintf("| 1 << %d | `%s` |", bits.TrailingZeros64(uint64(bit)), name)
		if !strings.Contains(guide, want) {
			t.Errorf("llms.txt: permission table lacks %q", want)
		}
	}
	for _, code := range []int{CloseAuthFailed, CloseNotApproved, CloseSuspended, CloseInvalidIntents,
		CloseUnsupportedVersion, CloseTokenRegenerated, CloseDeleted} {
		if !strings.Contains(guide, fmt.Sprintf("| %d |", code)) {
			t.Errorf("llms.txt: fatal close code %d missing", code)
		}
	}
}
