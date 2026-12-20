// Stable class hooks for theme CSS (docs/specs/THEMES.md "Hooks"). This is a
// public API: published themes select these, so never rename or remove one;
// add new ones instead. hooks.test.ts checks each is used by a component.
//
// Tailwind utility classes are NOT stable and must not be targeted by themes.

export interface HookInfo {
  name: string
  description: string
  /** Data attributes set on the element, for state selectors. */
  attributes?: string[]
}

export const HOOKS: readonly HookInfo[] = [
  { name: "orb-app", description: "The app root. Gradient slot `app`." },
  { name: "orb-layout", description: "The main layout: sidebars plus content." },
  {
    name: "orb-room-list",
    description: "Left sidebar with rooms and channels. Gradient slot `sidebar`.",
  },
  { name: "orb-category", description: "A category heading in the room list." },
  {
    name: "orb-room-item",
    description: "A room or channel row.",
    attributes: ["data-selected", "data-unread", "data-locked"],
  },
  { name: "orb-dm-list", description: "The direct message list." },
  { name: "orb-dm-item", description: "A direct message row.", attributes: ["data-selected"] },
  {
    name: "orb-user-panel",
    description: "Your name, status and call controls under the room list.",
  },
  {
    name: "orb-header",
    description: "Top bar of a voice room or text channel. Gradient slot `header`.",
  },
  {
    name: "orb-pane-header",
    description:
      "Top bar of a pane other than the room's own (`orb-header`): the room list (server/DM tabs or the brand), the member list, the in-call chat, the search and pinned-message panels, settings on phones. No gradient by default; theme CSS can paint `var(--orb-gradient-header)`.",
  },
  { name: "orb-member-list", description: "Right sidebar with members. Gradient slot `sidebar`." },
  { name: "orb-member", description: "A member row." },
  { name: "orb-chat", description: "The scrolling message list of a text channel or DM." },
  { name: "orb-message", description: "One message.", attributes: ["data-mention"] },
  { name: "orb-reaction", description: "A reaction chip under a message." },
  { name: "orb-bot-components", description: "A bot message's buttons, panels and galleries." },
  {
    name: "orb-bot-container",
    description: "A panel inside a bot message (the bot may colour its left edge).",
  },
  {
    name: "orb-bot-button",
    description: "A button on a bot message (also has orb-button and a style hook).",
    attributes: ["data-style"],
  },
  { name: "orb-composer", description: "The message input bar." },
  {
    name: "orb-typing",
    description:
      'The "… is typing" line, floating just above the composer row; empty while nobody types.',
  },
  { name: "orb-voice-grid", description: "The grid of participants in a voice room." },
  {
    name: "orb-voice-tile",
    description: "A participant tile.",
    attributes: ["data-speaking", "data-muted", "data-soundboard"],
  },
  { name: "orb-control-bar", description: "Call controls (mute, deafen, camera, share, leave)." },
  {
    name: "orb-control-group",
    description:
      "A group of buttons in the desktop `orb-control-bar`: mute + audio settings + deafen, camera + screen share, soundboard. Leave and stop-watching sit directly in the bar.",
  },
  {
    name: "orb-settings",
    description: "The user settings window (full screen on phones, where it is a list of pages).",
  },
  {
    name: "orb-menu",
    description: "A context menu, dropdown menu, action sheet or suggestion list.",
  },
  {
    name: "orb-menu-item",
    description:
      "A row inside `orb-menu`. Style `:hover` and `[data-active]` (the keyboard-highlighted suggestion) for the highlight; `[data-checked]` is the current choice, `[data-danger]` a destructive action.",
    attributes: ["data-active", "data-checked", "data-danger"],
  },
  {
    name: "orb-popover",
    description:
      "A floating panel: the profile card, emoji and GIF pickers, audio and soundboard panels, the date picker, the text formatting bar.",
  },
  {
    name: "orb-tooltip",
    description:
      "A hover card that can't be clicked: emoji preview, participant stats, password rules.",
  },
  {
    name: "orb-toast",
    description:
      "A floating notice card: install the app, update ready, keep this theme, verify your email.",
  },
  {
    name: "orb-cover",
    description:
      "A screen that covers the whole app until it is dealt with: accept the terms, app outdated.",
  },
  {
    name: "orb-modal-backdrop",
    description:
      "Dimmed backdrop of a dialog; the dialog is its child (`.orb-modal-backdrop > *`).",
  },
  {
    name: "orb-button",
    description: "Any button with a filled style; combine with a variant below.",
  },
  { name: "orb-button-primary", description: "Accent button. Gradient slot `accent`." },
  { name: "orb-button-secondary", description: "Neutral button." },
  { name: "orb-button-danger", description: "Destructive button." },
  { name: "orb-button-warning", description: "Warning-coloured button (stop watching a stream)." },
  { name: "orb-button-danger-outline", description: "Outlined destructive button (settings)." },
  { name: "orb-button-ghost", description: "Borderless button (settings)." },
  {
    name: "orb-input",
    description:
      "Text fields, text areas and selects. For a field with chips or icons, the visible frame around them.",
  },
  { name: "orb-switch", description: "On/off switch.", attributes: ["data-checked"] },
]

export const HOOK_NAMES: readonly string[] = HOOKS.map((h) => h.name)
