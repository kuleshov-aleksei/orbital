package botapi

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"

	"github.com/gorilla/mux"
)

// The developer docs (guide for people and their AI agents, OpenAPI, JSON
// Schemas, example bots) are part of the binary, so every server serves the
// docs of the API it runs at /api/bot/v1/docs/. They are public: they hold
// nothing about the server.
//
//go:embed devdocs
var devdocsFS embed.FS

// DocsEntry is the file served at /docs and /docs/.
const DocsEntry = "llms.txt"

var devdocTypes = map[string]string{
	".txt":  "text/plain; charset=utf-8",
	".md":   "text/markdown; charset=utf-8",
	".yaml": "application/yaml; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".mjs":  "text/javascript; charset=utf-8",
}

// registerDocs adds GET /docs, /docs/ and /docs/{file} to s.
func registerDocs(s *mux.Router) {
	sub, err := fs.Sub(devdocsFS, "devdocs")
	if err != nil {
		panic(err)
	}
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := mux.Vars(r)["file"]
		if name == "" {
			name = DocsEntry
		}
		serveDoc(w, sub, name)
	})
	s.Handle("/docs", h).Methods(http.MethodGet)
	s.Handle("/docs/", h).Methods(http.MethodGet)
	s.Handle("/docs/{file:.+}", h).Methods(http.MethodGet)
}

func serveDoc(w http.ResponseWriter, docs fs.FS, name string) {
	clean := path.Clean(name)
	ctype, known := devdocTypes[path.Ext(clean)]
	if clean != name || strings.HasPrefix(clean, "../") || !fs.ValidPath(clean) || !known {
		writeError(w, http.StatusNotFound, "not_found", "unknown document")
		return
	}
	body, err := fs.ReadFile(docs, clean)
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found", "unknown document")
		return
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "public, max-age=300")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(body)
}
