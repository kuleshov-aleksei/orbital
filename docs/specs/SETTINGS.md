# User settings

User settings are a full-window overlay on desktop (`settings/shell/UserSettingsOverlay.vue`) and a list you tap into on phones (`settings/shell/MobileSettings.vue`). `ModalManager.vue` picks one by `appStore.isMobile`. Server settings are a separate page (`/admin`, `views/AdminPanel.vue`) and are not covered here.

## How it fits together

| Piece | File | Role |
|---|---|---|
| Registry | `components/settings/settingsIndex.ts` | Pages (id, label, group, platform), their sections, and the searchable items. Plain data, unit tested. |
| Page map | `components/settings/pages.ts` | Page id → component and icon. Also kept test ids (`settings-tab-webapp`). |
| Navigation | `components/settings/shell/useSettingsNav.ts` | Current page, search, sidebar sub-items, scroll-spy, deep links, jump-and-flash. Shared by both shells. |
| Building blocks | `components/settings/ui/` | `SettingsSection`, `SettingRow`, `ToggleSwitch`, `SettingSelect`, `SettingSlider`, `RadioCardGroup`, `SettingsCard`, `SettingsCallout`, `SettingsButton`. |

Opening:

- `modalStore.openUserSettingsModal()` opens the last page used this session (desktop) or the list (phone).
- `modalStore.openUserSettingsModal("voice", "processing")` deep links to a page and section, including while settings are already open.

Closing: Escape, the X, or Android/browser back (`pushBackHandler`). On phones, back from a page returns to the list first.

Unsaved work: a page that holds edits (the theme editor on phones; on desktop it floats over the app, outside settings, see docs/specs/THEMES.md) registers `setSettingsLeaveGuard` (`shell/useSettingsNav.ts`). Closing settings, switching page and the phone's back-to-list wait for it and stay put when it answers false (the editor asks Save / Close without saving / Keep editing). On desktop, search hides the current page instead of unmounting it, so typing in search never throws edits away. Code that calls `modalStore.closeModal()` directly bypasses the guard.

## Adding a setting

1. Put the control on its page inside a `<SettingsSection id="…" title="…">`, as a `<SettingRow label description>` with a building block as the control. Don't copy switch/select/slider markup.
2. A new section: add `{ id, label }` to the page's `sections` in `settingsIndex.ts`. The sidebar reads the sections that actually rendered, so a section hidden for this user (admin-only, password accounts…) just doesn't appear.
3. Make it searchable: add an entry to `SETTINGS_ITEMS` with the **same label as on the page** (search flashes the row whose label matches) and a few `keywords` people would type.
4. A new page: add it to `SETTINGS_PAGES` (with `platform: "electron"` / `"web"` if it only works there), then to `PAGE_COMPONENTS` and `PAGE_ICONS` in `pages.ts`.

## Escape inside settings

The overlay closes on a `keydown` Escape on `window` that nobody called `preventDefault()` on. Anything inside that uses Escape itself (pickers, hotkey capture, inline editors, nested dialogs) must `preventDefault()` it, from an element or `document` listener so it runs first (see `QRScanModal`, `AvatarCropModal`, `HotkeyInput`).

## Constraints from the e2e tests

- `qr-login*.spec.ts` click `getByText("Security", { exact: true })`: no other visible text in settings may be exactly "Security". They also expect the QR dialog's `Link a new device` to be the only heading with that name.
- `avatar-crop-mobile.spec.ts` clicks `getByRole("button", { name: "Profile" })` on the phone list, so no other button there may have "profile" in its accessible name.
- `settings.spec.ts` covers open/close, search, the last page and the phone list.

## Output device and volume

Voice & Video → Output device/volume are stored in `orbital_audio_settings` (`outputDeviceId`, `outputVolume`). `AudioManager.vue` and `useSpatialAudio.ts` apply them to call audio; `services/sounds.ts` moves UI sounds and the soundboard's shared Howler context via `selectedOutputDeviceId` (`services/audioOutput.ts`). The picker only shows where `HTMLMediaElement.setSinkId` exists and not on Android.

## Data usage

Data usage → Data saver (`appSettings.dataSaver`) holds chat images, GIFs, link preview images and videos back until tapped. How the chat components honour it: docs/specs/CHAT_DEV_NOTES.md "Data saver".
