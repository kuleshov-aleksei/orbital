# Webhooks are not users

A webhook lets an outside service post into one text channel. A bot is a `users` row, so a webhook
could have been one too. We gave it no account: it has its own table, and its name and picture are
saved on every message it posts. Its secret sits in the URL, although a bot token never may.

An account would have to be hidden everywhere accounts show up: the member list, direct messages,
mentions, roles, Wrapped. It would also pass through permission checks that mean nothing for it. What
a webhook may do is fixed: post in its channel, and edit or delete what it posted.

The secret is in the URL because most services that send webhooks offer a single URL field. The risk is
smaller than with a bot token: it opens one channel, reads nothing, pings nobody by default, and is
replaced with one click.

## Considered Options

- **A hidden bot-like account**: rejected. Name lookups would work unchanged, but every list of
  users would need an exception, and a forgotten one shows a fake member.
- **Posting as the person who made it**: rejected. A leaked URL would speak as that person.
- **The secret in a header**: rejected. Discord-compatible senders could not use it.

## Consequences

- Code that resolves a `sender_id` to a user must handle `webhook:<id>`, which has none.
- Renaming a webhook doesn't change its old messages, and old pictures are kept for them.
- Senders choose the name shown, so the WEBHOOK badge must always stand next to it.
- Request paths under `/api/webhooks/` must never be logged as they are.
