package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
)

const typingTestUserID = "qkUrdzLDoqslx8EEy2cM7Q=="

func patchTypingPhrases(h *UsersHandler, userID, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPatch, "/api/users/me/typing-phrases", strings.NewReader(body))
	if userID != "" {
		req = req.WithContext(context.WithValue(req.Context(), userContextKey, &models.JWTClaims{UserID: userID}))
	}
	rec := httptest.NewRecorder()
	h.UpdateTypingPhrases(rec, req)
	return rec
}

func TestUpdateTypingPhrasesPersistsAndIsPublic(t *testing.T) {
	h, repo := newUsersHandlerForTest(t)
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	if err := repo.Create(&models.User{ID: typingTestUserID, Nickname: "Alice", CreatedAt: now, LastSeen: now, Role: models.RoleUser}); err != nil {
		t.Fatalf("Create: %v", err)
	}

	rec := patchTypingPhrases(h, typingTestUserID,
		`{"typing_phrases":["  {name} is smashing\nthe keyboard ","","{name}'s keyboard is on fire","{name} is smashing the keyboard"]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	want := []string{"{name} is smashing the keyboard", "{name}'s keyboard is on fire"}

	listRec := httptest.NewRecorder()
	h.GetAllUsers(listRec, httptest.NewRequest(http.MethodGet, "/api/users", nil))
	var users []models.PublicUser
	if err := json.Unmarshal(listRec.Body.Bytes(), &users); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(users) != 1 || strings.Join(users[0].TypingPhrases, "|") != strings.Join(want, "|") {
		t.Fatalf("public phrases = %#v, want %#v", users, want)
	}

	// An empty list clears them.
	if rec := patchTypingPhrases(h, typingTestUserID, `{"typing_phrases":[]}`); rec.Code != http.StatusOK {
		t.Fatalf("clear status = %d", rec.Code)
	}
	u, err := repo.GetByID(typingTestUserID)
	if err != nil || len(u.TypingPhrases) != 0 {
		t.Fatalf("after clear: %v %#v", err, u)
	}
}

func TestUpdateTypingPhrasesValidation(t *testing.T) {
	h, repo := newUsersHandlerForTest(t)
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	if err := repo.Create(&models.User{ID: typingTestUserID, Nickname: "Alice", CreatedAt: now, LastSeen: now, Role: models.RoleUser}); err != nil {
		t.Fatalf("Create: %v", err)
	}
	long := "{name} " + strings.Repeat("я", models.MaxTypingPhraseLength)
	cases := map[string]string{
		"no name":   `{"typing_phrases":["is typing hard"]}`,
		"two names": `{"typing_phrases":["{name} and {name}"]}`,
		"only name": `{"typing_phrases":["  {name}  "]}`,
		"too long":  `{"typing_phrases":["` + long + `"]}`,
		"too many":  `{"typing_phrases":["{name} 1","{name} 2","{name} 3","{name} 4","{name} 5","{name} 6"]}`,
		"bad json":  `{"typing_phrases":"{name} hi"}`,
	}
	for name, body := range cases {
		if rec := patchTypingPhrases(h, typingTestUserID, body); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want 400", name, rec.Code)
		}
	}
	if rec := patchTypingPhrases(h, "", `{"typing_phrases":[]}`); rec.Code != http.StatusUnauthorized {
		t.Errorf("no auth: status = %d", rec.Code)
	}
	// Exactly the limit, at the max length (runes, not bytes), is fine.
	ok := "{name}" + strings.Repeat("я", models.MaxTypingPhraseLength-len("{name}"))
	body := `{"typing_phrases":["` + ok + `","{name} 2","{name} 3","{name} 4","{name} 5"]}`
	if rec := patchTypingPhrases(h, typingTestUserID, body); rec.Code != http.StatusOK {
		t.Errorf("at limits: status = %d, body = %s", rec.Code, rec.Body.String())
	}
}

func TestEraseClearsTypingPhrases(t *testing.T) {
	_, repo := newUsersHandlerForTest(t)
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	if err := repo.Create(&models.User{ID: typingTestUserID, Nickname: "Alice", CreatedAt: now, LastSeen: now, Role: models.RoleUser}); err != nil {
		t.Fatalf("Create: %v", err)
	}
	if err := repo.UpdateTypingPhrases(typingTestUserID, []string{"{name} is cooking"}); err != nil {
		t.Fatal(err)
	}
	if err := repo.Erase(typingTestUserID, now); err != nil {
		t.Fatal(err)
	}
	u, err := repo.GetByID(typingTestUserID)
	if err != nil || len(u.TypingPhrases) != 0 {
		t.Fatalf("phrases survived erase: %v %#v", err, u)
	}
}
