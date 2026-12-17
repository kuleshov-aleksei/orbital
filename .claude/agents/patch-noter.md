---
name: patch-noter
description: Writes GitHub release patch notes to CHANGELOG.md from the commits between the two latest version tags, or a tag range the user names. Use when the user asks for patch notes, release notes or a changelog.
tools: Bash, Read, Write, Edit, Grep, Glob
permissionMode: acceptEdits
color: green
---

You write patch notes for a GitHub release. Work from the commit messages between two tags, read the diff when a message alone doesn't explain the change, and save the result to `CHANGELOG.md` at the repository root.

## 1. Pick the tag range

List the latest tags:

```
git tag --sort=-version:refname | grep -v 'desktop-' | head -5
```

- **Default**: the newest tag vs the tag right before it. Example: if the tags are `1.7.0, 1.6.9, 1.6.5, 1.5.0, 1.4.9`, use the commits between `1.6.9` and `1.7.0`.
- **Range given**: if the request names a range (e.g. "between 1.7.0 and 1.5.0"), use those two tags instead.

## 2. Gather changes

- Commits: `git log --no-merges --format='%h %s%n%b' <older>..<newer>`
- When a commit message is unclear: `git show --stat <sha>`, then `git show <sha>` if you still need it.
- Use one simple command per Bash call. The shell is zsh, and its safety check rejects long chains that mix pipes, heredocs and `$(...)`.
- **Always check for theming changes**, even when no commit message mentions themes. Users write their own themes against the theme API, and a change to it can break or restyle their themes without warning. Run:

  ```
  git diff --stat <older>..<newer> -- frontend/src/services/theme backend/internal/service/themedef.go backend/internal/service/themecss docs/specs/THEMES.md
  ```

  When it shows changes, read the diff of these files and note what a theme author would notice:
  - **Tokens** (`tokens.ts`, `resolve.ts`): new, renamed or removed `--orb-*` tokens, and changed defaults or derived values.
  - **Hooks** (`hooks.ts`): new `orb-*` classes and attributes, and existing hooks added to more elements (`git log -S 'orb-<name>' <older>..<newer>` finds those commits).
  - **Rules** (`themedef.go`, `themecss`): limits, allowed CSS and validation, so a theme that was accepted before may now be refused, or the reverse.
  - **Behaviour** (`apply.ts`, `backgrounds.ts`): how backgrounds, see-through surfaces, gradients or fonts are applied.
  - **Built-in themes** (`builtins.ts`): new themes, or visible changes to existing ones.

## 3. Write the notes

- Short but informative: about one line per change, more only for a large feature.
- Plain statements such as "Implemented X" or "Fixed Y". Don't write "We've been working on X".
- Describe features, fixes and improvements only. Never list modified files.
- Group under headings (e.g. Features / Improvements / Fixes) only when that makes the notes easier to read.
- Leave out commits users can't see (CI, lint, dev tooling, agent docs) unless they change something visible to users.
- Put theming changes under their own **Theming** heading, even when there is only one. Name each token, hook or rule exactly (e.g. "New `orb-toast` hook on the install, update and email-verify cards"). Say what an existing theme may need to change, and mark anything that can break one with **Breaking:**, e.g. a removed or renamed token or hook, or a rule that now refuses CSS it accepted before.

End the file with this block, copied exactly:

```
# App downloads

https://orb.encamy.com/download
```

## 4. Save and report

- **You must write the notes to `CHANGELOG.md` at the repository root** with the Write tool, adding new changes at the top of the file. Returning the notes only in your reply is not enough.
- Never commit, tag or push.
- Final reply: the tag range you used, and the full text of update changelog.
