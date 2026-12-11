// Run with `make test-ota` (node --test; Node strips the types itself).
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  customIdFromKdeAction,
  kdeActionIdForCustom,
  MAX_CUSTOM_HOTKEYS,
  normalizeCustomHotkeys,
} from "./customHotkeysPlan.ts"

// Soundboard sound ids look like user ids: padded base64.
const SOUND_ID = "qkUrdzLDoqslx8EEy2cM7Q=="
const STD_B64_SOUND_ID = "a+b/Cd3EfGh4IjKl5MnO7Q=="

const hotkey = (over: Record<string, unknown> = {}) => ({
  id: "k3j9x2",
  action: `soundboard:${SOUND_ID}`,
  label: "Airhorn",
  enabled: true,
  accelerator: "CommandOrControl+Shift+1",
  ...over,
})

test("keeps valid entries as-is", () => {
  assert.deepEqual(normalizeCustomHotkeys([hotkey()]), [hotkey()])
})

test("accepts standard base64 ids in the action", () => {
  const list = normalizeCustomHotkeys([hotkey({ action: `soundboard:${STD_B64_SOUND_ID}` })])
  assert.equal(list[0].action, `soundboard:${STD_B64_SOUND_ID}`)
})

test("accepts bare F-keys and numpad accelerators", () => {
  const list = normalizeCustomHotkeys([
    hotkey({ id: "a", accelerator: "F13" }),
    hotkey({ id: "b", accelerator: "num5" }),
  ])
  assert.deepEqual(list.map((h) => h.accelerator), ["F13", "num5"])
})

test("non-array input yields an empty list", () => {
  assert.deepEqual(normalizeCustomHotkeys(undefined), [])
  assert.deepEqual(normalizeCustomHotkeys({}), [])
  assert.deepEqual(normalizeCustomHotkeys("x"), [])
})

test("drops malformed entries", () => {
  const list = normalizeCustomHotkeys([
    null,
    "str",
    hotkey({ id: "" }),
    hotkey({ id: "has space" }),
    hotkey({ id: 5 }),
    hotkey({ action: "soundboard:" }),
    hotkey({ action: "no-prefix" }),
    hotkey({ action: "Soundboard:abc" }),
    hotkey({ action: "soundboard:abc def" }),
    hotkey({ accelerator: "x".repeat(65) }),
    hotkey({ id: "ok" }),
  ])
  assert.deepEqual(list.map((h) => h.id), ["ok"])
})

test("drops duplicate ids, keeping the first", () => {
  const list = normalizeCustomHotkeys([hotkey({ label: "first" }), hotkey({ label: "second" })])
  assert.equal(list.length, 1)
  assert.equal(list[0].label, "first")
})

test("defaults enabled, trims label and accelerator", () => {
  const [h] = normalizeCustomHotkeys([
    { id: "a", action: `soundboard:${SOUND_ID}`, label: "  " + "é".repeat(80), accelerator: " F5 " },
  ])
  assert.equal(h.enabled, true)
  assert.equal(h.accelerator, "F5")
  assert.equal(Array.from(h.label).length, 64)
})

test("missing label and accelerator become empty strings", () => {
  const [h] = normalizeCustomHotkeys([{ id: "a", action: `soundboard:${SOUND_ID}`, enabled: false }])
  assert.equal(h.label, "")
  assert.equal(h.accelerator, "")
  assert.equal(h.enabled, false)
})

test("caps the list length", () => {
  const many = Array.from({ length: MAX_CUSTOM_HOTKEYS + 20 }, (_, i) => hotkey({ id: `id${i}` }))
  assert.equal(normalizeCustomHotkeys(many).length, MAX_CUSTOM_HOTKEYS)
})

test("KDE action ids round-trip", () => {
  assert.equal(kdeActionIdForCustom("k3j9x2"), "custom-k3j9x2")
  assert.equal(customIdFromKdeAction("custom-k3j9x2"), "k3j9x2")
  assert.equal(customIdFromKdeAction("mute"), null)
})
