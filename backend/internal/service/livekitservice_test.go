package service

import (
	"slices"
	"testing"

	livekit "github.com/livekit/protocol/livekit"

	"github.com/kuleshov-aleksei/orbital/internal/permissions"
)

func TestBuildVideoGrantPeople(t *testing.T) {
	g := buildVideoGrant("20261110145113MiTbtB", permissions.Connect|permissions.Speak, false)
	if !g.GetCanSubscribe() || !g.GetCanPublishData() || !g.GetCanUpdateOwnMetadata() {
		t.Fatalf("people must subscribe, publish data and update metadata: %+v", g)
	}
	if !slices.Equal(g.GetCanPublishSources(), []livekit.TrackSource{livekit.TrackSource_MICROPHONE}) {
		t.Fatalf("sources = %v", g.GetCanPublishSources())
	}
}

func TestBuildVideoGrantBots(t *testing.T) {
	deaf := buildVideoGrant("20261110145113MiTbtB", permissions.Connect|permissions.Speak|permissions.Screenshare, true)
	if deaf.GetCanSubscribe() {
		t.Fatal("a bot without listen_voice must not subscribe")
	}
	if deaf.GetCanPublishData() || deaf.GetCanUpdateOwnMetadata() {
		t.Fatal("a bot gets neither the data channel nor metadata updates")
	}
	want := []livekit.TrackSource{livekit.TrackSource_MICROPHONE, livekit.TrackSource_SCREEN_SHARE, livekit.TrackSource_SCREEN_SHARE_AUDIO}
	if !slices.Equal(deaf.GetCanPublishSources(), want) {
		t.Fatalf("sources = %v, want %v", deaf.GetCanPublishSources(), want)
	}

	listening := buildVideoGrant("20261110145113MiTbtB", permissions.Connect|permissions.ListenVoice, true)
	if !listening.GetCanSubscribe() {
		t.Fatal("listen_voice must let a bot subscribe")
	}
	if listening.GetCanPublish() || len(listening.GetCanPublishSources()) != 0 {
		t.Fatal("a bot without speak or screenshare publishes nothing")
	}
}
