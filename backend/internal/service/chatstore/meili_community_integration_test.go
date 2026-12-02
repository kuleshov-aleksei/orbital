//go:build integration

package chatstore

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"slices"
	"testing"
	"time"
)

// Community post fields survive real Meilisearch partial updates (§7.19).
func TestMeiliCommunityFieldsIntegration(t *testing.T) {
	url := os.Getenv("MEILI_TEST_URL")
	if url == "" {
		t.Skip("MEILI_TEST_URL not set")
	}
	index := fmt.Sprintf("text_messages_test_%d", time.Now().UnixNano())
	eng := NewMeili(url, os.Getenv("MEILI_TEST_KEY"), index)
	ctx := context.Background()
	t.Cleanup(func() {
		var task taskRef
		if err := eng.do(ctx, http.MethodDelete, eng.indexPath(""), nil, &task); err == nil {
			_ = eng.waitTask(ctx, task.TaskUID)
		}
	})
	s := New(eng, Options{})
	if err := s.Bootstrap(ctx, []string{communityRoom}); err != nil {
		t.Fatal(err)
	}

	m, err := s.Create(ctx, CreateInput{RoomID: communityRoom, SenderID: communityAuthor, Content: "draft", Community: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetEditors(ctx, m.ID, communityAuthor, []string{communityEditor}, []string{"role-1"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.CommitCollab(ctx, m.ID, "draft, together", []string{communityEditor}); err != nil {
		t.Fatal(err)
	}

	// Read straight from Meilisearch (not the write overlay) once applied.
	deadline := time.Now().Add(10 * time.Second)
	for {
		got, err := eng.Get(ctx, m.ID)
		if err == nil && got != nil && got.Content == "draft, together" {
			if !got.Community || !slices.Equal(got.CoAuthorIDs, []string{communityEditor}) ||
				!slices.Equal(got.EditorUserIDs, []string{communityEditor}) || !slices.Equal(got.EditorRoleIDs, []string{"role-1"}) {
				t.Fatalf("stored community fields = %+v", got)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("commit never reached Meilisearch: %+v, %v", got, err)
		}
		time.Sleep(100 * time.Millisecond)
	}
}
