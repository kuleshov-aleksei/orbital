// Command hltb is the official HowLongToBeat bot of Orbital: /howlongtobeat
// and /hltb <game> answer with how long the game takes to beat.
//
// Environment:
//
//	ORBITAL_URL        the server, default http://backend:8080 (the internal Docker network)
//	ORBITAL_BOT_TOKEN  the bot token from Settings → Developer (never logged)
//
// When the token is missing or the server refuses the bot for good (a fatal
// close code), the bot logs why and waits for SIGTERM instead of exiting, so
// a restart policy doesn't loop it against the server.
package main

import (
	"context"
	"errors"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	orbitalbot "github.com/kuleshov-aleksei/orbital/official-bots/orbitalbot-go/v3"
)

// version is set at build time (-ldflags "-X main.version=...").
var version = "dev"

func main() {
	logger := log.New(os.Stderr, "[hltb] ", log.LstdFlags)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	baseURL := os.Getenv("ORBITAL_URL")
	if baseURL == "" {
		baseURL = "http://backend:8080"
	}
	token := os.Getenv("ORBITAL_BOT_TOKEN")
	if token == "" {
		park(ctx, logger, "ORBITAL_BOT_TOKEN is not set: create the bot in Settings → Developer, get it approved, and put its token in HLTB_BOT_TOKEN in .env")
		return
	}

	client, err := orbitalbot.New(orbitalbot.Options{
		BaseURL: baseURL,
		Token:   token,
		Intents: []string{"interactions"},
		Client:  &orbitalbot.ClientInfo{Name: "orbital-hltb", Version: version},
		Logger:  logger,
	})
	if err != nil {
		park(ctx, logger, err.Error())
		return
	}
	searcher, err := newHLTBSearcher()
	if err != nil {
		park(ctx, logger, "HowLongToBeat client: "+err.Error())
		return
	}
	bot := &Bot{api: client, search: newCachedSearcher(searcher, 10*time.Minute, 256), log: logger}
	client.OnReady(bot.OnReady)
	client.OnInteraction(bot.OnInteraction)

	logger.Printf("starting %s against %s", version, baseURL)
	err = client.Run(ctx)
	var fatal *orbitalbot.FatalCloseError
	if errors.As(err, &fatal) {
		park(ctx, logger, fatal.Error()+"; fix it and restart the container")
		return
	}
	logger.Printf("stopped")
}

// park logs why the bot can't run and waits for a stop signal.
func park(ctx context.Context, logger *log.Logger, why string) {
	logger.Printf("not running: %s", why)
	<-ctx.Done()
}
