package chatstore

import (
	"context"
	"slices"
)

// Community posts (docs/specs/CHAT_SYSTEM.md §7.19).

// MaxCommunityEditors caps each of the granted users and roles.
const MaxCommunityEditors = 25

// maxCoAuthors bounds the co-author list of one post.
const maxCoAuthors = 100

// addCoAuthors appends the users who are not the sender and not listed yet.
// It reports whether the list changed.
func addCoAuthors(m *Message, users []string) bool {
	changed := false
	for _, id := range users {
		if id == "" || id == m.SenderID || slices.Contains(m.CoAuthorIDs, id) || len(m.CoAuthorIDs) >= maxCoAuthors {
			continue
		}
		m.CoAuthorIDs = append(m.CoAuthorIDs, id)
		changed = true
	}
	return changed
}

// CommitCollab stores the text of a live co-editing session and credits
// every contributor as a co-author. The caller checked that the committing
// user may edit. changed reports whether anything was written (several
// participants may commit the same text).
func (s *Service) CommitCollab(ctx context.Context, id, content string, contributors []string) (msg *Message, changed bool, err error) {
	msg, err = s.mutate(ctx, id, func(m *Message) (map[string]any, error) {
		if !m.Community {
			return nil, ErrForbidden
		}
		fields, err := s.applyEdit(m, content, contributors)
		if err != nil || fields != nil {
			changed = fields != nil
			return fields, err
		}
		// Same text (e.g. typed and undone) still credits the contributors.
		if addCoAuthors(m, contributors) {
			changed = true
			return map[string]any{"co_author_ids": m.CoAuthorIDs}, nil
		}
		return nil, nil
	})
	return msg, changed, err
}

// SetCommunity turns a message into a community post or back. Only the
// author may. Turning it off drops the edit grants (co-authors stay) and is
// refused while the text is longer than a regular message allows.
func (s *Service) SetCommunity(ctx context.Context, id, actorID string, on bool) (*Message, error) {
	return s.mutate(ctx, id, func(m *Message) (map[string]any, error) {
		if m.SenderID != actorID || m.Command != nil || m.Poll != nil {
			return nil, ErrForbidden
		}
		if m.Community == on {
			return nil, nil
		}
		if !on {
			if _, err := normalizeContent(m.Content, true, false); err != nil {
				return nil, invalid("this post is too long for a regular message; shorten it first")
			}
			m.EditorUserIDs, m.EditorRoleIDs = []string{}, []string{}
		}
		m.Community = on
		return map[string]any{
			"community": on, "editor_user_ids": m.EditorUserIDs, "editor_role_ids": m.EditorRoleIDs,
		}, nil
	})
}

// SetEditors replaces the users and roles who may edit a community post.
// Only the author may. The caller filters ids that don't exist.
func (s *Service) SetEditors(ctx context.Context, id, actorID string, users, roles []string) (*Message, error) {
	return s.mutate(ctx, id, func(m *Message) (map[string]any, error) {
		if m.SenderID != actorID || !m.Community {
			return nil, ErrForbidden
		}
		u := uniqueIDs(users, m.SenderID)
		r := uniqueIDs(roles, "")
		if len(u) > MaxCommunityEditors || len(r) > MaxCommunityEditors {
			return nil, invalid("too many editors")
		}
		if slices.Equal(u, m.EditorUserIDs) && slices.Equal(r, m.EditorRoleIDs) {
			return nil, nil
		}
		m.EditorUserIDs, m.EditorRoleIDs = u, r
		return map[string]any{"editor_user_ids": u, "editor_role_ids": r}, nil
	})
}

// uniqueIDs drops empty and duplicate ids and skip, keeping order.
func uniqueIDs(ids []string, skip string) []string {
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if id == "" || id == skip || slices.Contains(out, id) {
			continue
		}
		out = append(out, id)
	}
	return out
}
