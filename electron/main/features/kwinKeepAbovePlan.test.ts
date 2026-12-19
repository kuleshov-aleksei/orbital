// Run with `make test-ota` (node --test; Node strips the types itself).
import { test } from "node:test"
import assert from "node:assert/strict"
import { canUseKwinScript, keepAboveScript, parseScriptId } from "./kwinKeepAbovePlan.ts"

test("canUseKwinScript needs KDE on Wayland", () => {
  assert.equal(canUseKwinScript(true, "KDE"), true)
  assert.equal(canUseKwinScript(true, "ubuntu:KDE"), true)
  assert.equal(canUseKwinScript(false, "KDE"), false)
  assert.equal(canUseKwinScript(true, "GNOME"), false)
  assert.equal(canUseKwinScript(true, "ubuntu:GNOME"), false)
  assert.equal(canUseKwinScript(true, undefined), false)
})

test("keepAboveScript embeds the pid and an escaped caption", () => {
  const script = keepAboveScript(4242, 'Orbital "PiP"')
  assert.match(script, /const PID = 4242;/)
  assert.match(script, /const CAPTION = "Orbital \\"PiP\\"";/)
  assert.match(script, /keepAbove = true/)
})

test("keepAboveScript writes non-ASCII titles as escapes", () => {
  const script = keepAboveScript(4242, "Orbital \u2014 PiP")
  assert.match(script, /const CAPTION = "Orbital \\u2014 PiP";/)
  assert.equal(/[^\x00-\x7f]/.test(script), false)
})

test("keepAboveScript is valid JavaScript", () => {
  assert.doesNotThrow(() => new Function("workspace", "console", keepAboveScript(1, "x")))
})

test("keepAboveScript rejects a bad pid", () => {
  assert.throws(() => keepAboveScript(0, "x"))
  assert.throws(() => keepAboveScript(1.5, "x"))
})

test("parseScriptId reads the loadScript reply", () => {
  const reply =
    "method return time=1.0 sender=:1.12 -> destination=:1.99 serial=7 reply_serial=2\n   int32 3\n"
  assert.equal(parseScriptId(reply), 3)
  assert.equal(parseScriptId("   int32 -1\n"), null)
  assert.equal(parseScriptId("Error org.freedesktop.DBus.Error.ServiceUnknown"), null)
})
