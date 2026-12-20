package main

import (
	"context"
	"errors"
	"log"
	"strings"
	"time"

	orbitalbot "github.com/kuleshov-aleksei/orbital/official-bots/orbitalbot-go/v3"
)

const (
	queryOption    = "query"
	maxQueryLength = 100
	// callbackTimeout keeps the first answer inside the server's 3 s window.
	callbackTimeout = 2500 * time.Millisecond
	searchTimeout   = 10 * time.Second
	followupTimeout = 10 * time.Second
)

// commandNames are the aliases of the one command.
var commandNames = []string{"howlongtobeat", "hltb"}

// commands is the slash command set, registered after every ready.
func commands() []orbitalbot.Command {
	minLen, maxLen := 1, maxQueryLength
	out := make([]orbitalbot.Command, 0, len(commandNames))
	for _, name := range commandNames {
		out = append(out, orbitalbot.Command{
			Name:              name,
			Description:       "How long to beat a game (HowLongToBeat)",
			DefaultPermission: 0,
			Options: []orbitalbot.CommandOption{{
				Name: queryOption, Type: "string", Description: "Game name", Required: true,
				MinLength: &minLen, MaxLength: &maxLen,
			}},
		})
	}
	return out
}

// API is the part of the Orbital client the bot uses.
type API interface {
	RegisterCommands(ctx context.Context, cmds []orbitalbot.Command) error
	Callback(ctx context.Context, it *orbitalbot.Interaction, cb orbitalbot.InteractionCallback) error
	Followup(ctx context.Context, it *orbitalbot.Interaction, f orbitalbot.Followup) (*orbitalbot.Message, error)
}

// Bot answers /howlongtobeat and /hltb.
type Bot struct {
	api    API
	search Searcher
	log    *log.Logger
}

// OnReady registers the commands: the server drops them after 12 h offline.
// RegisterCommands retries temporary failures until this connection closes
// (ctx), so a blip at startup doesn't leave the bot without its commands.
func (b *Bot) OnReady(ctx context.Context, _ *orbitalbot.Ready) {
	cmds := commands()
	err := b.api.RegisterCommands(ctx, cmds)
	var rejected *orbitalbot.CommandsRejectedError
	switch {
	case err == nil:
		b.log.Printf("registered %d commands", len(cmds))
	case errors.As(err, &rejected):
		b.log.Printf("commands rejected (fix the command set): %s %s %v", rejected.Code, rejected.Message, rejected.Errors)
	case ctx.Err() != nil:
		// The connection closed; the next ready registers again.
	default:
		b.log.Printf("registering commands failed: %v", err)
	}
}

func isOurCommand(name string) bool {
	for _, n := range commandNames {
		if n == name {
			return true
		}
	}
	return false
}

// OnInteraction answers a command: a public "thinking…" at once, then the
// card as a follow-up. No results and errors only reach the user who asked.
// Queries are never logged: they are user content.
func (b *Bot) OnInteraction(ctx context.Context, it *orbitalbot.Interaction) {
	if it.Type != orbitalbot.InteractionCommand || !isOurCommand(it.Command) {
		return // clicks, forms and unknown types: nothing of ours
	}
	query, _ := it.StringOption(queryOption)
	query = strings.Join(strings.Fields(query), " ")
	if query == "" {
		msg := "Type a game name, for example **/hltb elden ring**."
		cctx, cancel := context.WithTimeout(ctx, callbackTimeout)
		defer cancel()
		if err := b.api.Callback(cctx, it, orbitalbot.InteractionCallback{Type: orbitalbot.CallbackReply, Content: &msg, Ephemeral: true}); err != nil {
			b.log.Printf("answering an empty query failed: %v", err)
		}
		return
	}

	cctx, cancel := context.WithTimeout(ctx, callbackTimeout)
	err := b.api.Callback(cctx, it, orbitalbot.InteractionCallback{Type: orbitalbot.CallbackDefer})
	cancel()
	if err != nil {
		b.log.Printf("defer failed: %v", err)
		return
	}

	sctx, cancel := context.WithTimeout(ctx, searchTimeout)
	games, err := b.search.Search(sctx, query)
	cancel()

	var answer orbitalbot.Followup
	switch {
	case err != nil:
		b.log.Printf("search failed: %v", err)
		answer = unavailableMessage()
	case len(games) == 0:
		answer = noResultsMessage(query)
	default:
		answer = resultMessage(games)
	}
	fctx, cancel := context.WithTimeout(ctx, followupTimeout)
	defer cancel()
	if _, err := b.api.Followup(fctx, it, answer); err != nil {
		b.log.Printf("follow-up failed: %v", err)
		// A public answer can fail where the user can still see an
		// ephemeral one (say, the bot may not send in this channel).
		var ae *orbitalbot.APIError
		if answer.Ephemeral == nil && errors.As(err, &ae) && ae.Status == 403 {
			_, _ = b.api.Followup(fctx, it, ephemeral("I can't post in this channel. Ask an admin to let me send messages here."))
		}
	}
}
