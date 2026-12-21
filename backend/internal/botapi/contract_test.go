package botapi

import (
	"bytes"
	"encoding/json"
	"flag"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"

	"github.com/gorilla/mux"
)

// Contract tests: the JSON shape of API v1 is pinned. Every exported type
// of this package with JSON fields needs an example below, with every
// field set; its JSON must match testdata/<Type>.json. The published
// schema (devdocs/schemas.json) is generated from the same types and
// their doc comments, and the hand-written OpenAPI and gateway files may
// only reference types that exist there and must list every route and
// event.
//
// After an intended (additive!) change, regenerate with
//
//	go test ./internal/botapi/ -run TestContract -update
//
// and review the diff: a changed or removed line is a breaking change.

var update = flag.Bool("update", false, "rewrite the golden files and devdocs/schemas.json")

const docsDir = "devdocs"

func ip(i int) *int           { return &i }
func i64p(i int64) *int64     { return &i }
func f64p(f float64) *float64 { return &f }

// examples has one fully populated value per contract type.
func examples() map[string]any {
	user := User{ID: aliceID, Name: "Alice", AvatarURL: "/api/avatars/alice.webp", IsBot: true}
	att := Attachment{ID: "20261220101010abcdEF", Kind: "image", Mime: "image/webp", Size: 2048, Filename: "dot.webp",
		Width: 640, Height: 480, DurationMS: 1500, Spoiler: true, Removed: "deleted"}
	poll := Poll{Question: "Lunch?", Options: []PollOption{{ID: "a", Text: "Pizza", Count: ip(2), UserIDs: []string{aliceID}}},
		Multiple: true, Anonymous: true, AllowChange: true, ClosesAtTS: i64p(1766400000000), Closed: true, VoterCount: 2}
	button := Component{Type: "button", Style: "primary", Label: "Roll", Emoji: "🎲", CustomID: "roll", Disabled: true}
	component := Component{Type: "container", Children: []Component{button}, AccentColor: ip(0x5865f2),
		Content: "**Hello**", Spacing: "small", Divider: true, Style: "primary", Label: "Roll", Emoji: "🎲",
		CustomID: "roll", URL: "https://example.com", Disabled: true,
		Items:    []GalleryItem{{AttachmentID: att.ID, Description: "A dot", Spoiler: true}},
		Required: true, MinLength: ip(1), MaxLength: ip(100), Placeholder: "Your name", Value: "Alice"}
	msg := Message{ID: "20261220101010msgABC", RoomID: "20261110145113MiTbtB", Author: user, Content: "Hi <@" + testBotID + ">",
		CreatedAtTS: 1766225410000, EditedAtTS: i64p(1766225420000), ReplyToID: strp("20261220101000msgXYZ"),
		MentionUserIDs: []string{testBotID}, MentionRoleIDs: []string{"20261110145113RoleAB"}, Attachments: []Attachment{att},
		Reactions: []Reaction{{Emoji: "👍", Count: 2, Me: true}}, Poll: &poll, Pinned: true,
		Interaction: &MessageInteraction{Command: "roll", UserID: aliceID}, Components: []Component{button}, Ephemeral: true}
	room := Room{ID: "20261110145113MiTbtB", Name: "general", Type: "voice", CategoryID: "20261110145113CatABC",
		Position: 1, MaxUsers: 10, Permissions: 1 << 10}
	role := Role{ID: "20261110145113RoleAB", Name: "DJ", Color: "#ff0000", Position: 2, Permissions: 1 << 3,
		DenyPermissions: 1 << 4, ManagedBy: testBotID, System: "everyone"}
	option := CommandOption{Name: "sides", Type: "integer", Description: "Sides of the die", Required: true,
		Choices: []CommandChoice{{Name: "d6", Value: 6}}, MinValue: f64p(2), MaxValue: f64p(100), MinLength: ip(1), MaxLength: ip(3)}
	command := Command{Name: "roll", Description: "Roll a die", DefaultPermission: 1 << 11, Options: []CommandOption{option}}
	pollCreate := PollCreate{Question: "Lunch?", Options: []string{"Pizza", "Soup"}, Multiple: true, Anonymous: true,
		AllowChange: true, ClosesAtTS: i64p(1766400000000)}
	return map[string]any{
		"Frame":              Frame{Op: OpDispatch, T: EventMessageCreate, S: 42, D: map[string]string{"id": "…"}},
		"Hello":              Hello{HeartbeatIntervalMS: 15000, APIVersion: APIVersion},
		"Identify":           Identify{Token: "<token>", Intents: []string{"pings"}, Client: &ClientInfo{Name: "orbital.js", Version: "1.0.0"}},
		"ClientInfo":         ClientInfo{Name: "orbital.js", Version: "1.0.0"},
		"Ready":              Ready{SessionID: "0f3c", BotUser: BotUser{ID: testBotID, Name: "Helper Bot", AvatarURL: "/a.webp", RoleID: role.ID, Permissions: 1, CustomStatus: "Rolling dice", CustomStatusEmoji: "🎲"}, Server: ServerSnapshot{Rooms: []Room{room}, Roles: []Role{role}}, Commands: []Command{command}, GrantedIntents: []string{"pings"}, Warnings: []string{"v1 is deprecated"}},
		"BotUser":            BotUser{ID: testBotID, Name: "Helper Bot", AvatarURL: "/a.webp", RoleID: role.ID, Permissions: 1, CustomStatus: "Rolling dice", CustomStatusEmoji: "🎲"},
		"ServerSnapshot":     ServerSnapshot{Rooms: []Room{room}, Roles: []Role{role}},
		"Room":               room,
		"VoiceStateUpdate":   VoiceStateUpdate{UserID: aliceID, RoomID: strp(room.ID), PrevRoomID: strp("20261110145113OldRmA")},
		"VoiceState":         VoiceState{UserID: aliceID, RoomID: room.ID, Muted: true, Deafened: true, ScreenSharing: true, Camera: true},
		"VoiceConnection":    VoiceConnection{RoomID: room.ID, URL: "wss://example.com/livekit", Token: "<livekit token>", Permissions: 1<<9 | 1<<10},
		"VoiceStateEdit":     VoiceStateEdit{Muted: boolp(true), ScreenSharing: boolp(true)},
		"Member":             Member{User: user, RoleIDs: []string{role.ID}},
		"MemberRemove":       MemberRemove{UserID: aliceID},
		"Role":               role,
		"PermissionsUpdate":  PermissionsUpdate{Permissions: 1, Intents: []string{"pings"}},
		"Reconnect":          Reconnect{Reason: "deploy"},
		"User":               user,
		"Attachment":         att,
		"Reaction":           Reaction{Emoji: "👍", Count: 2, Me: true},
		"PollOption":         PollOption{ID: "a", Text: "Pizza", Count: ip(2), UserIDs: []string{aliceID}},
		"Poll":               poll,
		"Message":            msg,
		"MessageInteraction": MessageInteraction{Command: "roll", UserID: aliceID},
		"MessageCreate":      MessageCreate{Message: msg, PingReason: "mention"},
		"MessageDelete":      MessageDelete{ID: msg.ID, RoomID: room.ID},
		"CommandChoice":      CommandChoice{Name: "d6", Value: 6},
		"CommandOption":      option,
		"Command":            command,
		"InteractionOption":  InteractionOption{Name: "sides", Type: "integer", Value: 6},
		"Interaction": Interaction{ID: "1a2b", Token: "<interaction token>", Type: "component", RoomID: room.ID, User: user,
			Command: "roll", Options: []InteractionOption{{Name: "sides", Type: "integer", Value: 6}}, CreatedAtTS: 1766225410000,
			MessageID: msg.ID, MessageEphemeral: true, Message: &msg, CustomID: "roll", Values: map[string]string{"name": "Alice"}},
		"GalleryItem": GalleryItem{AttachmentID: att.ID, Description: "A dot", Spoiler: true},
		"Component":   component,
		"InteractionCallback": InteractionCallback{Type: CallbackReply, Content: strp("Rolled 4"), Ephemeral: true, Poll: &pollCreate,
			UploadIDs: []string{att.ID}, SpoilerIDs: []string{att.ID}, Components: &[]Component{button}, CustomID: "form", Title: "Your name"},
		"Followup": Followup{Content: "Done", Ephemeral: boolp(true), Poll: &pollCreate, UploadIDs: []string{att.ID},
			SpoilerIDs: []string{att.ID}, Components: []Component{button}},
		"Category":      Category{ID: "20261110145113CatABC", Name: "General", Position: 1},
		"RoleCreate":    RoleCreate{Name: "DJ", Color: "#ff0000", Permissions: 1 << 3, DenyPermissions: 1 << 4},
		"RoleEdit":      RoleEdit{Name: strp("DJ"), Color: strp("#ff0000"), Permissions: u64p(1 << 3), DenyPermissions: u64p(1 << 4)},
		"RoomCreate":    RoomCreate{Name: "Lounge", Type: "voice", CategoryID: "20261110145113CatABC", MaxUsers: 5},
		"RoomEdit":      RoomEdit{Name: "Lounge", CategoryID: "20261110145113CatABC", MaxUsers: 5},
		"Overwrite":     Overwrite{SubjectType: "role", SubjectID: role.ID, Allow: 1 << 10, Deny: 1 << 20},
		"OverwriteSet":  OverwriteSet{Allow: 1 << 10, Deny: 1 << 20},
		"Error":         Error{Code: "rate_limited", Message: "too many requests", Errors: map[string]string{"content": "too long"}, RetryAfterMS: 1200},
		"PollCreate":    pollCreate,
		"CreateMessage": CreateMessage{Content: "Hello", ReplyToID: msg.ID, ReplyPing: boolp(false), UploadIDs: []string{att.ID}, SpoilerIDs: []string{att.ID}, Poll: &pollCreate, Components: []Component{button}},
		"EditMessage":   EditMessage{Content: strp("Hello again"), Components: &[]Component{button}},
		"EditMe":        EditMe{CustomStatus: strp("Rolling dice"), CustomStatusEmoji: strp("🎲")},
		"Upload":        Upload{UploadID: att.ID, Attachment: att},
		"OpenDM":        OpenDM{UserID: aliceID},
		"DM":            DM{RoomID: "20261220101010DmRoom", Created: true},
	}
}

func boolp(b bool) *bool    { return &b }
func u64p(u uint64) *uint64 { return &u }

// typeDoc is what the package source says about a type.
type typeDoc struct {
	doc    string
	fields map[string]string // Go field name -> comment
}

// contractDocs parses the package (tests excluded) for exported struct
// types with JSON tags, and their comments.
func contractDocs(t *testing.T) map[string]typeDoc {
	t.Helper()
	fset := token.NewFileSet()
	names, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	var files []*ast.File
	for _, name := range names {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		f, err := parser.ParseFile(fset, name, nil, parser.ParseComments)
		if err != nil {
			t.Fatal(err)
		}
		files = append(files, f)
	}
	out := map[string]typeDoc{}
	for _, f := range files {
		for _, decl := range f.Decls {
			gd, ok := decl.(*ast.GenDecl)
			if !ok || gd.Tok != token.TYPE {
				continue
			}
			for _, spec := range gd.Specs {
				ts := spec.(*ast.TypeSpec)
				st, ok := ts.Type.(*ast.StructType)
				if !ok || !ts.Name.IsExported() {
					continue
				}
				td := typeDoc{fields: map[string]string{}}
				tagged := false
				for _, fld := range st.Fields.List {
					if fld.Tag != nil && strings.Contains(fld.Tag.Value, `json:"`) {
						tagged = true
					}
					text := strings.TrimSpace(fld.Doc.Text() + " " + fld.Comment.Text())
					for _, n := range fld.Names {
						td.fields[n.Name] = text
					}
				}
				if !tagged {
					continue
				}
				doc := ts.Doc
				if doc == nil {
					doc = gd.Doc
				}
				td.doc = doc.Text()
				out[ts.Name.Name] = td
			}
		}
	}
	return out
}

func clean(s string) string { return strings.Join(strings.Fields(s), " ") }

// allSet fails for a zero field: an example must show every field, so the
// golden file pins omitempty fields too.
func allSet(t *testing.T, name string, v reflect.Value) {
	t.Helper()
	for i := 0; i < v.NumField(); i++ {
		f := v.Type().Field(i)
		if f.Anonymous {
			allSet(t, name, v.Field(i))
			continue
		}
		if v.Field(i).IsZero() {
			t.Errorf("example %s: field %s is zero, set it so the golden file shows it", name, f.Name)
		}
	}
}

func TestContractGolden(t *testing.T) {
	docs := contractDocs(t)
	ex := examples()
	for name := range docs {
		if _, ok := ex[name]; !ok {
			t.Errorf("%s has JSON fields but no example in contract_test.go: add one (it is part of the API)", name)
		}
	}
	for name, v := range ex {
		if _, ok := docs[name]; !ok {
			t.Errorf("example %s: no such contract type", name)
			continue
		}
		allSet(t, name, reflect.ValueOf(v))
		got, err := json.MarshalIndent(v, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		got = append(got, '\n')
		path := filepath.Join("testdata", name+".json")
		if *update {
			if err := os.MkdirAll("testdata", 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, got, 0o644); err != nil {
				t.Fatal(err)
			}
			continue
		}
		want, err := os.ReadFile(path)
		if err != nil {
			t.Errorf("%s: %v (run with -update to create it)", name, err)
			continue
		}
		if !bytes.Equal(got, want) {
			t.Errorf("%s: JSON shape changed: API v1 is additive only. If this is a new optional field, run with -update and review.\ngot:\n%s\nwant:\n%s", name, got, want)
		}
	}
}

// ---- JSON Schema -----------------------------------------------------------

type schemaGen struct {
	docs map[string]typeDoc
	defs map[string]any
}

func jsonName(f reflect.StructField) (name string, omitempty, skip bool) {
	tag := f.Tag.Get("json")
	if tag == "-" {
		return "", false, true
	}
	parts := strings.Split(tag, ",")
	return parts[0], slices.Contains(parts[1:], "omitempty"), false
}

// schemaFor returns the schema of a Go type: contract structs by $ref.
func (g *schemaGen) schemaFor(t reflect.Type) map[string]any {
	switch t.Kind() {
	case reflect.Pointer:
		return g.schemaFor(t.Elem())
	case reflect.String:
		return map[string]any{"type": "string"}
	case reflect.Bool:
		return map[string]any{"type": "boolean"}
	case reflect.Int, reflect.Int64, reflect.Int32:
		return map[string]any{"type": "integer"}
	case reflect.Uint64, reflect.Uint32, reflect.Uint:
		return map[string]any{"type": "integer", "minimum": 0}
	case reflect.Float64, reflect.Float32:
		return map[string]any{"type": "number"}
	case reflect.Slice:
		return map[string]any{"type": "array", "items": g.schemaFor(t.Elem())}
	case reflect.Map:
		return map[string]any{"type": "object", "additionalProperties": g.schemaFor(t.Elem())}
	case reflect.Interface:
		return map[string]any{}
	case reflect.Struct:
		if _, ok := g.docs[t.Name()]; ok {
			g.define(t)
			return map[string]any{"$ref": "#/$defs/" + t.Name()}
		}
	}
	panic("schema: unsupported type " + t.String())
}

// define adds a contract struct to $defs. Embedded structs are flattened,
// as encoding/json does. Unknown fields are allowed: v1 only grows.
func (g *schemaGen) define(t reflect.Type) {
	if _, ok := g.defs[t.Name()]; ok {
		return
	}
	g.defs[t.Name()] = nil // cycles (Component.children)
	props := map[string]any{}
	required := []string{}
	var walk func(t reflect.Type, docs typeDoc)
	walk = func(t reflect.Type, docs typeDoc) {
		for i := 0; i < t.NumField(); i++ {
			f := t.Field(i)
			if f.Anonymous {
				walk(f.Type, g.docs[f.Type.Name()])
				continue
			}
			name, omitempty, skip := jsonName(f)
			if skip || name == "" {
				continue
			}
			s := g.schemaFor(f.Type)
			nullable := f.Type.Kind() == reflect.Pointer && !omitempty
			if nullable {
				s = map[string]any{"anyOf": []any{s, map[string]any{"type": "null"}}}
			}
			if d := clean(docs.fields[f.Name]); d != "" {
				s["description"] = d
			}
			props[name] = s
			if !omitempty {
				required = append(required, name)
			}
		}
	}
	walk(t, g.docs[t.Name()])
	if req, ok := requestRequired[t.Name()]; ok {
		required = req // a request body: only what the server insists on
	}
	sort.Strings(required)
	def := map[string]any{"type": "object", "description": clean(g.docs[t.Name()].doc), "properties": props}
	if len(required) > 0 {
		def["required"] = required
	}
	g.defs[t.Name()] = def
}

// requestRequired lists the fields a request body must have; the others
// are optional whatever their Go tags say.
var requestRequired = map[string][]string{
	"Identify":            {"intents"},
	"CreateMessage":       {},
	"EditMessage":         {},
	"EditMe":              {},
	"PollCreate":          {"question", "options"},
	"InteractionCallback": {"type"},
	"Followup":            {},
	"OpenDM":              {"user_id"},
	"RoleCreate":          {"name"},
	"RoleEdit":            {},
	"RoomCreate":          {"name"},
	"RoomEdit":            {},
	"OverwriteSet":        {},
}

func TestContractSchema(t *testing.T) {
	g := &schemaGen{docs: contractDocs(t), defs: map[string]any{}}
	for _, v := range examples() {
		g.define(reflect.TypeOf(v))
	}
	schema := map[string]any{
		"$schema":     "https://json-schema.org/draft/2020-12/schema",
		"$id":         "https://orbital.local/bot-api/v1/schemas.json",
		"title":       "Orbital Bot API v1 types",
		"description": "Generated from backend/internal/botapi by TestContractSchema; do not edit. Objects may gain new optional fields: ignore unknown ones.",
		"$defs":       g.defs,
	}
	got, err := json.MarshalIndent(schema, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	got = append(got, '\n')
	path := filepath.Join(docsDir, "schemas.json")
	if *update {
		if err := os.WriteFile(path, got, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(got, want) {
		t.Fatalf("%s is out of date with the Go types (or doc comments): run go test ./internal/botapi/ -run TestContract -update", path)
	}
}

// ---- hand-written docs reference real things --------------------------------

var schemaRef = regexp.MustCompile(`schemas\.json#/\$defs/([A-Za-z]+)`)

func readDoc(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(docsDir, name))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestContractDocs(t *testing.T) {
	defs := contractDocs(t)
	openapi := readDoc(t, "openapi.yaml")
	gateway := readDoc(t, "gateway.schema.json")
	for _, doc := range []struct{ name, text string }{{"openapi.yaml", openapi}, {"gateway.schema.json", gateway}} {
		for _, m := range schemaRef.FindAllStringSubmatch(doc.text, -1) {
			if _, ok := defs[m[1]]; !ok {
				t.Errorf("%s references unknown type %s", doc.name, m[1])
			}
		}
	}

	// Every route is documented, with its method.
	r := mux.NewRouter()
	NewREST(RESTDeps{}).Register(r)
	_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		path, err := route.GetPathTemplate()
		methods, merr := route.GetMethods()
		if err != nil || merr != nil || !strings.HasPrefix(path, Base+"/") {
			return nil
		}
		// "{file:.+}" is documented as "{file}".
		path = routeVar.ReplaceAllString(strings.TrimPrefix(path, Base), "{$1}")
		block := openapiPath(openapi, path)
		if block == "" {
			t.Errorf("openapi.yaml: path %s is missing", path)
			return nil
		}
		for _, m := range methods {
			if !strings.Contains(block, "\n    "+strings.ToLower(m)+":") {
				t.Errorf("openapi.yaml: %s %s is missing", m, path)
			}
		}
		return nil
	})

	// Every event and op is in the gateway schema.
	for _, name := range []string{EventBotPermissionsUpdate, EventInteractionCreate, EventMessageCreate, EventMessageUpdate,
		EventMessageDelete, EventVoiceStateUpdate, EventMemberAdd, EventMemberUpdate, EventMemberRemove, EventRoomCreate,
		EventRoomUpdate, EventRoomDelete, OpHello, OpIdentify, OpReady, OpHeartbeat, OpHeartbeatAck, OpDispatch, OpReconnect} {
		if !strings.Contains(gateway, `"`+name+`"`) {
			t.Errorf("gateway.schema.json doesn't mention %q", name)
		}
	}
}

var routeVar = regexp.MustCompile(`\{(\w+):[^}]+\}`)

// openapiPath returns the block of a path in openapi.yaml ("  /path:" up
// to the next path).
func openapiPath(doc, path string) string {
	start := strings.Index(doc, "\n  "+path+":\n")
	if start < 0 {
		return ""
	}
	rest := doc[start+1:]
	next := regexp.MustCompile(`\n  /`).FindStringIndex(rest[1:])
	if next == nil {
		return rest
	}
	return rest[:next[0]+1]
}
