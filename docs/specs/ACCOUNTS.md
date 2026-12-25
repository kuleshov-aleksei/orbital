# Accounts: sessions, email, deletion, legal consent

Developer notes for sign-in sessions, account email, account deletion and the legal documents. The rules that must never be broken are also listed in `AGENTS.md` ("Area guides").

## Auth sessions (per-device sign-in)

Every signed-in device is a row in `auth_sessions`, and its JWT carries the row id as the `sid` claim (`service/authsessions.go`). Deleting the row signs out that device only; `/api/auth/logout` ends just the current one.

- Issue tokens for a sign-in with `AuthService.StartSession(user, sessionMetaFromRequest(r))` and refresh them with `RefreshSession`. Never use `GenerateJWT` for a new sign-in path: it makes a legacy token with no `sid`, which can't be listed or signed out on its own.
- Check a token with `CheckSession` (REST `AuthMiddleware` and the WS handshake). Legacy tokens fall back to `users.token_version`, which "sign out all other sessions" bumps. `RevokeTokens` signs out everything, legacy tokens included.
- Ending sessions also drops the push tokens they registered (`push_devices.session_id`) and closes their sockets with close code **4401** (`websocket/sessions.go`). The frontend treats 4401 as an expired session and stops reconnecting (`services/websocket.ts`).
- Settings → Security lists the sessions (`GET /api/auth/sessions`). Last-active is written at most once a minute (`AuthSessionTouchInterval`).

## Account email (verification, password reset)

Plain SMTP (`backend/internal/service/mail`, `SMTP_*` env; unset `SMTP_HOST` = disabled, `/api/config` `email: false`). Flows live in `service.EmailAuthService`.

- **TLS is mandatory**: STARTTLS (587/2525/25) or implicit TLS (465); the sender refuses to continue without it and never skips certificate checks (dev trusts Mailpit's cert through `SMTP_CA_FILE`). Auth is PLAIN or LOGIN (`loginAuth`; `net/smtp` has no LOGIN).
- Tokens: only their SHA-256 is stored (`email_tokens`), single use, verify 24 h / reset 1 h. Verification is soft (a banner, no gate); reset mail goes only to a **verified** email.
- `POST /api/auth/password/forgot` must stay indistinguishable for every email: the lookup runs in the background and every request waits a random 400 ms–1 s. Don't add a branch that answers differently or faster.
- Every send is logged in `email_log` for the superadmin (console → Emails), with the token redacted (`Mailer` replaces the secret). Never put a live link in the log or stdout.
- Settings → Security has change password (ends every *other* session) and change email (`service/accountsecurity.go`).
  - An email change only applies once the link mailed to the new address is opened (`/confirm-email`).
  - A verified old address then gets a "this wasn't me" link (`/restore-email`, 7 days) that restores it, asks for a new password and signs out everywhere.
  - Undo tokens are added with `EmailTokenRepository.Add`, never `Replace`: a later change must not cancel the owner's link. A restore drops undo tokens issued after the one used.
  - "Password changed" notices carry no token.
  - Without SMTP both changes apply directly (email unverified).
- Dev: `make mail-up` (Mailpit with STARTTLS, UI on :8025), env hints in `.env.example`.

## Account deletion (tombstones)

A deleted account keeps its `users` row as an anonymous tombstone (`deleted_at` set, nickname "Deleted user", email/provider/password/avatar cleared, `auth_provider = 'deleted'`), so messages, reactions, poll votes, call stats (`user_sessions`) and uploads (sounds, emojis) keep a valid id.

- Every deletion goes through `service.AccountService.Erase` (`DELETE /api/auth/account`, superadmin `DeleteUser`/`DeleteAllGuests`): debug logs, attachments (`chatmedia.RemoveForUploader`), the user's rows (`UserRepository.Erase`, list `eraseStatements`), avatar, cached permissions, then `Hub.AccountDeleted` (voice kick, sockets closed with 4401, `user_deleted` broadcast). Every account can be deleted.
- **A new table keyed by a user id must be added to `eraseStatements`** (`backend/internal/repository/user.go`), unless its rows must outlive the account; then say so in the Privacy Policy.
- `GetAll` skips tombstones, `CheckSession` rejects them, and the permission `userLookup` treats them as missing. `GetByID` still returns them: check `DeletedAt` when that matters.
- The frontend shows "Deleted user" for any id missing from the user list (`usersStore.displayName`).

## Legal documents (Terms of Service, Privacy Policy)

The texts are Vue components in `frontend/src/components/legal/` (`TermsOfService.vue`, `PrivacyPolicy.vue`). They describe **this deployment** (`orb.encamy.com`), not the software: the contact emails, service URL, minimum age and "last updated" date live in `legalInfo.ts`.

### Keep the Privacy Policy true

A change that collects new personal data, stores it longer, or sends it to a new outside service (a new OAuth provider, a third-party API, analytics, a new kind of log) must update `PrivacyPolicy.vue` (and `lastUpdated`) in the same change. It currently promises:

- no third-party analytics/ads;
- outside services are limited to Google/Discord sign-in, Firebase push, the SMTP relay for account email, link-preview fetches (server-side), and the client-side loads listed in §4 (Klipy/Giphy GIFs, Discord/Google avatar URLs, YouTube player after a click);
- bots (docs/specs/BOTS.md) are third parties approved by the superadmin: a bot receives only messages that ping it (mention of it or its role, a reply with the ping on, its DMs) with the author's id, nickname and avatar, and can fetch messages in channels it can view and public profiles; its operator's own privacy policy applies;
- OCR/image search runs on our own Immich ML;
- calls are never recorded; messages are not end-to-end encrypted;
- call history (`user_sessions`) is kept while the account exists and, unlinked, after deletion;
- account deletion removes uploaded files but keeps messages as "Deleted user".

Open GDPR work (export, retention jobs, controller name) is tracked in `TODO.md`.

### Pages

Public pages: `/legal/terms` and `/legal/privacy` (`views/LegalView.vue`, no sign-in needed; `/legal/privacy` is the store privacy URL). In the app they open in `LegalModal`, so a half-filled form survives. The official bots' privacy policies are separate pages, `/legal/bots/<name>` (`views/BotPolicyView.vue`, texts in `components/legal/bots/`), linked from each bot's profile; they are not part of consent and the main policy only says they exist.

### Consent is required on every way in

- `TermsCheckbox` (unchecked by default) gates "Create account" in `AuthView`; never pre-check it.
- Discord, Google and "Continue as guest" count the click on the button as acceptance (clickwrap): the notice with the minimum age and both document links (`auth-quick-notice`) must stay right next to those buttons, and they must still send the acceptance (`loginWithProvider(p, true)`, `continueAsGuest(true)`).

### Proof of acceptance

- `users.accepted_terms_at` (nullable, migration 55). Register and guest requests send `accepted_terms: true` and the backend stamps it at creation.
- OAuth sets a `sessionStorage` flag before the redirect, and `userStore.syncTermsAcceptance` calls `POST /api/auth/accept-terms` when the user comes back.
- `NULL` = not accepted: `TermsAcceptanceGate` covers the app (an overlay, never unmounting the call view) until the user accepts or signs out. `undefined` on the client means "unknown" (offline) and never blocks.

### Publishing new versions

After a material change, update `lastUpdated` and run `UPDATE users SET accepted_terms_at = NULL;` so everyone accepts again on their next start.

### Tests

E2E helpers (`frontend/tests/e2e/_helpers.ts`) send `accepted_terms: true` and accept on login; a new helper that creates users must do the same, or the gate covers the page under test.
