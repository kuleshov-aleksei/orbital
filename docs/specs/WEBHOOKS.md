# Webhooks

A webhook is a secret URL that lets an outside service post into one text channel. Why it isn't a user: [ADR 0003](../adr/0003-webhooks-are-not-users.md). Messages themselves: [CHAT_SYSTEM.md](CHAT_SYSTEM.md). Programs that also read or react are [bots](BOTS.md).

## 1. Posting

`POST /api/webhooks/{id}/{token}`. No session or header: the URL is the credential. Answers `204`, or `200` with the message for `?wait=true`.

```bash
curl -H 'Content-Type: application/json' -d '{"content": "Deployed 3.20"}' '<url>'
```

| Field | Meaning |
|---|---|
| `content` | Text with the usual markup, at most 2000 characters. May be empty with components or embeds |
| `components` | Our message components ([BOTS.md §7.4](BOTS.md)). Buttons must be `link`; galleries don't work (no files); `{"type": "image", "url"}` shows a picture |
| `embeds` | Discord embeds, turned into components (§2) |
| `username` | Name for this message (cut at 80 characters) |
| `avatar_url` | Picture for this message |

- The body is JSON up to 256 KB. Forms work too: `payload_json`, or the plain fields `content`, `username`, `avatar_url`. A form with files gets `400`.
- `PATCH …/messages/{message_id}` (same body; a field left out stays) and `DELETE …/messages/{message_id}` work on the webhook's own messages; any other message is `404`. An edit can't change the name or picture and never pings.
- A webhook posts even where members may not write. It can't reply, make polls or run slash commands (a leading `/` is plain text).
- **Errors:** `{message, errors?, retry_after?}`. An unknown id and a wrong token are the same `404`. `429` has `Retry-After` and `retry_after` in seconds.
- **Limits:** 5 messages per 5 s, and as many edits and deletes, per webhook; 30 wrong URLs per minute and IP address; 10 webhooks per channel.

## 2. Discord payloads

`service/webhookformat` (pure, tested with real payloads). It is as forgiving as Discord: unknown fields (`tts`, `flags`, `allowed_mentions`, Discord's numeric `components`) are ignored, numbers and `null` are fine in text fields, and too much content is cut.

- Each embed is a `container` with the embed's colour. Author, title, description and fields become one text (split at 2000 characters, keeping code blocks closed), then the image, then footer and time (UTC).
- Thumbnails and icons are dropped. Inline fields are stacked.
- Past 40 components the remaining embeds become "…".

## 3. Pictures

Viewers never load anything from the sender's servers. The message is stored and shown at once; `linkpreview.Service.ScheduleImages` then copies the pictures (same fetcher, private-address checks, proxy, size and cache as [link previews](CHAT_SYSTEM.md)) and the message is updated. Until then, and without S3 or with `CHAT_LINK_PREVIEWS_ENABLED=false`, an image is a plain link and the webhook's own picture is shown.

## 4. Managing

Channel context menu → Webhooks (`components/WebhooksModal.vue`), for `manage_webhooks` in that channel. No superadmin review. `/api/rooms/{id}/webhooks`: `GET`, `POST {name, allow_mentions?}`; `/{webhook_id}`: `PATCH {name?, allow_mentions?}`, `DELETE`, `POST …/token` (reset), `PUT …/avatar` (multipart `avatar`; an empty body removes it).

- Only `POST` and the reset return the `token`, once; the client builds the URL. The database holds its SHA-256.
- Every call checks that the webhook belongs to the channel in the path: the permission in one channel gives nothing in another.
- Table `webhooks` (migration 79). Rows go with the channel. Deleting the creator's account only clears `created_by`.
- A replaced picture's file is kept, because old messages show it.

## 5. In the message

- `sender_id` is `webhook:<id>` and `webhook: {id, name, avatar_url}` holds the author as it was. Clients use `utils/messageAuthor.ts`; there is no profile, private name or reply ping.
- `chatactions/webhook.go` takes a `Webhook`, not an `Actor`: no permission check ever runs on a made-up user.
- **Mentions** are parsed only when the webhook has `allow_mentions` (off by default). A webhook never triggers a bot, so the two can't loop.
- Bots see its messages with the author `{id: "webhook:<id>", name}`. Wrapped doesn't count them.
- `handlers.LoggablePath` hides the token in the request log.

## 6. Tests

`service/webhookformat`, `chatactions/webhook_test.go`, `handlers/webhookhandler_test.go` (denied paths, limits, forms), `storage/webhooks_migration_test.go`, `frontend/src/utils/messageAuthor.test.ts`, and the webhook part of `make e2e-textchat`.
