package permissions

import "testing"

func TestCompute(t *testing.T) {
	ow := func(allow, deny Permission) *Overwrite { return &Overwrite{Allow: allow, Deny: deny} }

	tests := []struct {
		name    string
		in      Input
		want    Permission // bits that must be set
		wantNot Permission // bits that must be clear
	}{
		{
			name: "owner gets everything even with denies",
			in:   Input{IsOwner: true, EveryoneOverwrite: ow(0, ViewRoom)},
			want: All,
		},
		{
			name:    "everyone defaults",
			in:      Input{Everyone: DefaultEveryone},
			want:    DefaultEveryone,
			wantNot: ManageRooms,
		},
		{
			name: "administrator ignores overwrites",
			in: Input{Everyone: DefaultEveryone, Roles: []RoleGrant{{Allow: Administrator}},
				EveryoneOverwrite: ow(0, ViewRoom)},
			want: All,
		},
		{
			name:    "guest base deny",
			in:      Input{Everyone: DefaultEveryone, Roles: []RoleGrant{{Deny: DefaultGuestDeny}}},
			want:    Speak | Connect,
			wantNot: Video | Screenshare,
		},
		{
			name: "room overwrite re-allows guest screenshare",
			in: Input{Everyone: DefaultEveryone, Roles: []RoleGrant{{Deny: DefaultGuestDeny}},
				EveryoneOverwrite: ow(Screenshare, 0)},
			want: Screenshare,
		},
		{
			name: "everyone deny hides room and clears room perms",
			in: Input{Everyone: DefaultEveryone, Roles: []RoleGrant{{Allow: ManageRooms}},
				EveryoneOverwrite: ow(0, ViewRoom)},
			wantNot: ViewRoom | Connect | Speak | ManageRooms,
		},
		{
			name: "role allow beats everyone deny",
			in: Input{Everyone: DefaultEveryone,
				EveryoneOverwrite: ow(0, ViewRoom),
				RoleOverwrites:    []Overwrite{{Allow: ViewRoom}}},
			want: ViewRoom | Connect,
		},
		{
			name: "role allow wins over another role deny",
			in: Input{Everyone: DefaultEveryone,
				RoleOverwrites: []Overwrite{{Deny: Speak}, {Allow: Speak}}},
			want: Speak,
		},
		{
			name: "member deny beats role allow",
			in: Input{Everyone: DefaultEveryone,
				RoleOverwrites:  []Overwrite{{Allow: Screenshare}},
				MemberOverwrite: ow(0, Screenshare)},
			wantNot: Screenshare,
		},
		{
			name:    "no connect clears voice perms",
			in:      Input{Everyone: DefaultEveryone, EveryoneOverwrite: ow(0, Connect)},
			want:    ViewRoom | SendMessages | AddReactions,
			wantNot: Speak | Video | Screenshare | UseBoombox | UseSoundboard,
		},
		{
			name: "overwrites cannot grant role-only bits",
			in: Input{Everyone: DefaultEveryone,
				MemberOverwrite: ow(Administrator|ManageRoles|UploadSounds|ManageSoundboard, 0)},
			wantNot: Administrator | ManageRoles | ManageSoundboard,
		},
		{
			name:    "higher role deny beats lower role allow",
			in:      Input{Everyone: DefaultEveryone, Roles: []RoleGrant{{Allow: ManageRooms}, {Deny: ManageRooms | Video}}},
			want:    Speak,
			wantNot: ManageRooms | Video,
		},
		{
			name: "higher role allow beats lower role deny",
			in:   Input{Everyone: DefaultEveryone, Roles: []RoleGrant{{Deny: Screenshare}, {Allow: Screenshare}}},
			want: Screenshare,
		},
		{
			name: "overwrite can grant manage rooms in one room",
			in:   Input{Everyone: DefaultEveryone, RoleOverwrites: []Overwrite{{Allow: ManageRooms}}},
			want: ManageRooms,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := Compute(tt.in)
			if !got.Has(tt.want) {
				t.Errorf("missing bits: got %b want %b", got, tt.want)
			}
			if got&tt.wantNot != 0 {
				t.Errorf("unexpected bits: got %b, must not have %b", got, tt.wantNot)
			}
		})
	}
}

func TestNamesCoverAll(t *testing.T) {
	var union Permission
	for _, p := range Names {
		union |= p
	}
	if union != All {
		t.Fatalf("Names does not cover All: %b vs %b", union, All)
	}
	if All >= 1<<31 {
		t.Fatalf("permission bits must stay below 2^31")
	}
}

func TestBotVoiceMask(t *testing.T) {
	ow := func(allow, deny Permission) *Overwrite { return &Overwrite{Allow: allow, Deny: deny} }
	everyone := DefaultEveryone | ListenVoice

	tests := []struct {
		name    string
		in      Input
		want    Permission
		wantNot Permission
	}{
		{
			name:    "people keep voice from @everyone",
			in:      Input{Everyone: everyone},
			want:    Connect | Speak | Screenshare | ListenVoice,
			wantNot: 0,
		},
		{
			name:    "a bot gets no voice from @everyone",
			in:      Input{IsBot: true, Everyone: everyone},
			want:    ViewRoom | SendMessages,
			wantNot: BotVoiceMask,
		},
		{
			name:    "an @everyone overwrite allow does not reach a bot",
			in:      Input{IsBot: true, Everyone: everyone, EveryoneOverwrite: ow(Connect|Speak, 0)},
			wantNot: BotVoiceMask,
		},
		{
			name:    "the bot's role grants voice",
			in:      Input{IsBot: true, Everyone: everyone, Roles: []RoleGrant{{Allow: Connect | Speak | ListenVoice}}},
			want:    Connect | Speak | ListenVoice,
			wantNot: Screenshare | Video,
		},
		{
			name: "an @everyone overwrite deny still applies to a bot",
			in: Input{IsBot: true, Everyone: everyone, Roles: []RoleGrant{{Allow: Connect | Speak}},
				EveryoneOverwrite: ow(0, Speak)},
			want:    Connect,
			wantNot: Speak,
		},
		{
			name: "a member overwrite grants a bot voice in one room",
			in: Input{IsBot: true, Everyone: everyone,
				MemberOverwrite: ow(Connect|ListenVoice, 0)},
			want: Connect | ListenVoice,
		},
		{
			name: "a role overwrite denies listening in one room",
			in: Input{IsBot: true, Everyone: everyone, Roles: []RoleGrant{{Allow: Connect | ListenVoice}},
				RoleOverwrites: []Overwrite{{Deny: ListenVoice}}},
			want:    Connect,
			wantNot: ListenVoice,
		},
		{
			name:    "listening needs connect",
			in:      Input{IsBot: true, Roles: []RoleGrant{{Allow: ViewRoom | ListenVoice}}},
			wantNot: ListenVoice,
		},
		{
			name: "an administrator bot has everything",
			in:   Input{IsBot: true, Everyone: everyone, Roles: []RoleGrant{{Allow: Administrator}}},
			want: All,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := Compute(tt.in)
			if !got.Has(tt.want) {
				t.Errorf("missing bits: got %b want %b", got, tt.want)
			}
			if got&tt.wantNot != 0 {
				t.Errorf("unexpected bits: got %b, must not have %b", got, tt.wantNot)
			}
		})
	}
}
