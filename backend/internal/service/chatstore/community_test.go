package chatstore

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
)

const (
	communityRoom   = "20261110145113MiTbtB"
	communityAuthor = "qkUrdzLDoqslx8EEy2cM7Q=="
	communityEditor = "Zk3pW-1vTq2bS9nXeLr0aA=="
	communityOther  = "8sJd_0QmVb7yHc1tRw4uNg=="
)

func mustCommunity(t *testing.T, s *Service, content string) *Message {
	t.Helper()
	m, err := s.Create(context.Background(), CreateInput{
		RoomID: communityRoom, SenderID: communityAuthor, Content: content, Community: true,
	})
	if err != nil {
		t.Fatalf("create community post: %v", err)
	}
	return m
}

func TestCommunityEditByGrantAddsCoAuthor(t *testing.T) {
	s, _, _ := newTestService(t)
	ctx := context.Background()
	m := mustCommunity(t, s, "draft")
	grantedTo := func(actor string) func(m *Message) bool {
		return func(m *Message) bool { return slices.Contains(m.EditorUserIDs, actor) }
	}
	granted := grantedTo(communityEditor)

	if _, err := s.EditAs(ctx, m.ID, communityEditor, "hijack", granted); !errors.Is(err, ErrForbidden) {
		t.Fatalf("edit before grant: %v", err)
	}
	if _, err := s.SetEditors(ctx, m.ID, communityAuthor, []string{communityEditor, communityEditor, communityAuthor}, nil); err != nil {
		t.Fatal(err)
	}
	got, err := s.EditAs(ctx, m.ID, communityEditor, "better draft", granted)
	if err != nil {
		t.Fatalf("edit with grant: %v", err)
	}
	if got.Content != "better draft" || !slices.Equal(got.CoAuthorIDs, []string{communityEditor}) {
		t.Fatalf("after edit: content %q co-authors %v", got.Content, got.CoAuthorIDs)
	}
	if !slices.Equal(got.EditorUserIDs, []string{communityEditor}) {
		t.Fatalf("editors = %v, want deduplicated without the author", got.EditorUserIDs)
	}
	// The author's own edits never list them as a co-author.
	got, err = s.EditAs(ctx, m.ID, communityAuthor, "final", granted)
	if err != nil || len(got.CoAuthorIDs) != 1 {
		t.Fatalf("author edit: %v, co-authors %v", err, got.CoAuthorIDs)
	}
	if _, err := s.EditAs(ctx, m.ID, communityOther, "x", grantedTo(communityOther)); !errors.Is(err, ErrForbidden) {
		t.Fatalf("edit by a non-editor: %v", err)
	}
}

func TestGrantsDoNothingOnRegularMessages(t *testing.T) {
	s, _, _ := newTestService(t)
	ctx := context.Background()
	m := mustCreate(t, s, communityRoom, communityAuthor, "plain")
	if _, err := s.EditAs(ctx, m.ID, communityEditor, "x", func(*Message) bool { return true }); !errors.Is(err, ErrForbidden) {
		t.Fatalf("grant check on a regular message: %v", err)
	}
	if _, err := s.SetEditors(ctx, m.ID, communityAuthor, []string{communityEditor}, nil); !errors.Is(err, ErrForbidden) {
		t.Fatalf("editors on a regular message: %v", err)
	}
}

func TestCommunityContentLimit(t *testing.T) {
	s, _, _ := newTestService(t)
	ctx := context.Background()
	long := strings.Repeat("a", 5000)
	if _, err := s.Create(ctx, CreateInput{RoomID: communityRoom, SenderID: communityAuthor, Content: long}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("5000 characters in a regular message: %v", err)
	}
	m := mustCommunity(t, s, long)
	if _, err := s.Edit(ctx, m.ID, communityAuthor, strings.Repeat("b", MaxCommunityContentRunes+1)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("over the community limit: %v", err)
	}
	if _, err := s.SetCommunity(ctx, m.ID, communityAuthor, false); !errors.Is(err, ErrInvalid) {
		t.Fatalf("turning a long post into a message: %v", err)
	}
}

func TestSetCommunityAuthorOnly(t *testing.T) {
	s, _, _ := newTestService(t)
	ctx := context.Background()
	m := mustCreate(t, s, communityRoom, communityAuthor, "hello")
	if _, err := s.SetCommunity(ctx, m.ID, communityOther, true); !errors.Is(err, ErrForbidden) {
		t.Fatalf("set by another user: %v", err)
	}
	got, err := s.SetCommunity(ctx, m.ID, communityAuthor, true)
	if err != nil || !got.Community {
		t.Fatalf("set by the author: %v %+v", err, got)
	}
	if _, err := s.SetEditors(ctx, m.ID, communityOther, []string{communityOther}, nil); !errors.Is(err, ErrForbidden) {
		t.Fatalf("editors set by another user: %v", err)
	}
	if _, err := s.SetEditors(ctx, m.ID, communityAuthor, []string{communityEditor}, []string{"role-1"}); err != nil {
		t.Fatal(err)
	}
	got, err = s.SetCommunity(ctx, m.ID, communityAuthor, false)
	if err != nil || got.Community || len(got.EditorUserIDs) != 0 || len(got.EditorRoleIDs) != 0 {
		t.Fatalf("turn off: %v %+v", err, got)
	}
}

func TestCommitCollabCreditsContributors(t *testing.T) {
	s, _, _ := newTestService(t)
	ctx := context.Background()
	m := mustCommunity(t, s, "draft")
	got, changed, err := s.CommitCollab(ctx, m.ID, "draft", []string{communityAuthor, communityEditor})
	if err != nil || !changed || !slices.Equal(got.CoAuthorIDs, []string{communityEditor}) {
		t.Fatalf("unchanged text: %v, changed %v, co-authors %v", err, changed, got.CoAuthorIDs)
	}
	got, changed, err = s.CommitCollab(ctx, m.ID, "draft, together", []string{communityOther})
	if err != nil || !changed || got.Content != "draft, together" || !slices.Equal(got.CoAuthorIDs, []string{communityEditor, communityOther}) {
		t.Fatalf("changed text: %v, %q, co-authors %v", err, got.Content, got.CoAuthorIDs)
	}
	// A second participant committing the same text writes nothing.
	if _, changed, err = s.CommitCollab(ctx, m.ID, "draft, together", []string{communityOther}); err != nil || changed {
		t.Fatalf("repeated commit: %v, changed %v", err, changed)
	}
	plain := mustCreate(t, s, communityRoom, communityAuthor, "plain")
	if _, _, err := s.CommitCollab(ctx, plain.ID, "x", nil); !errors.Is(err, ErrForbidden) {
		t.Fatalf("collab commit on a regular message: %v", err)
	}
}

func TestPollsCantBeCommunity(t *testing.T) {
	s, _, _ := newTestService(t)
	_, err := s.Create(context.Background(), CreateInput{
		RoomID: communityRoom, SenderID: communityAuthor, Content: "x", Community: true,
		Command: &Command{Name: CommandRandom},
	})
	if !errors.Is(err, ErrInvalid) {
		t.Fatalf("community command: %v", err)
	}
}
