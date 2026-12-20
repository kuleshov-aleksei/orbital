package botapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// encodeBody encodes a PUT /commands body the way most bot libraries do:
// without escaping <, > and & (Go's encoder later turns each into \u003c).
func encodeBody(t *testing.T, cmds []Command) []byte {
	t.Helper()
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(cmds); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// worstCaseCommands is a valid command set whose body stays under
// maxCommandsBody and whose text is all '<', the worst case for escaping.
func worstCaseCommands(t *testing.T) []Command {
	t.Helper()
	lt := strings.Repeat("<", service.MaxCommandDescRunes)
	option := func(j int) CommandOption {
		o := CommandOption{Name: fmt.Sprintf("o%d", j), Type: models.BotOptionString, Description: lt}
		for k := range service.MaxOptionChoices {
			o.Choices = append(o.Choices, CommandChoice{Name: strings.Repeat("<", service.MaxChoiceNameRunes), Value: fmt.Sprintf("%d%s", k, lt)})
		}
		return o
	}
	optBytes := len(encodeBody(t, []Command{{Options: []CommandOption{option(0)}}})) -
		len(encodeBody(t, []Command{{Options: []CommandOption{}}}))
	cmdBytes := len(encodeBody(t, []Command{{Name: "c00", Description: lt, Options: []CommandOption{}}}))
	budget := maxCommandsBody - service.MaxBotCommands*cmdBytes
	perCmd := min(service.MaxCommandOptions, budget/service.MaxBotCommands/(optBytes+1))

	cmds := make([]Command, 0, service.MaxBotCommands)
	for i := range service.MaxBotCommands {
		c := Command{Name: fmt.Sprintf("c%02d", i), Description: lt, Options: []CommandOption{}}
		for j := range perCmd {
			c.Options = append(c.Options, option(j))
		}
		cmds = append(cmds, c)
	}
	return cmds
}

// TestGatewayReadyFitsServerFrameLimit: the largest command set a bot may
// register still gives a ready under the documented MaxServerFrameBytes, and
// over the 16 KiB a bot may send (so libraries must not reuse that limit).
func TestGatewayReadyFitsServerFrameLimit(t *testing.T) {
	cmds := worstCaseCommands(t)
	body := encodeBody(t, cmds)
	if len(body) > maxCommandsBody || len(body) < maxCommandsBody*3/4 {
		t.Fatalf("body is %d bytes; want just under %d", len(body), maxCommandsBody)
	}
	var decoded []Command
	if err := json.Unmarshal(body, &decoded); err != nil {
		t.Fatal(err)
	}

	f := newGW(t, models.BotStatusApproved)
	if _, err := f.bots.SetCommands(testBotID, commandsIn(decoded)); err != nil {
		t.Fatalf("the worst-case set is invalid: %v", err)
	}

	ws := dial(t, f.url, authHeader())
	read(t, ws)
	send(t, ws, OpIdentify, Identify{Intents: []string{}})
	_ = ws.SetReadDeadline(time.Now().Add(5 * time.Second))
	_, data, err := ws.ReadMessage()
	if err != nil {
		t.Fatal(err)
	}
	var fr gotFrame
	if err := json.Unmarshal(data, &fr); err != nil || fr.Op != OpReady {
		t.Fatalf("want ready, got %q (%v)", fr.Op, err)
	}
	if len(data) > MaxServerFrameBytes {
		t.Fatalf("ready is %d bytes, over MaxServerFrameBytes %d", len(data), MaxServerFrameBytes)
	}
	if len(data) <= maxBotFrameBytes {
		t.Fatalf("ready is only %d bytes; the test no longer covers frames over %d", len(data), maxBotFrameBytes)
	}
	var ready Ready
	if err := json.Unmarshal(fr.D, &ready); err != nil || len(ready.Commands) != service.MaxBotCommands {
		t.Fatalf("ready commands %d, %v", len(ready.Commands), err)
	}
	t.Logf("body %d bytes → ready %d bytes", len(body), len(data))
}
