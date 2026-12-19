import { beforeEach, describe, expect, it } from "vitest"
import { effectScope, nextTick } from "vue"
import { createPinia, setActivePinia } from "pinia"
import { shouldHoldMedia, useMediaHold } from "./useDataSaver"
import { useAppSettingsStore } from "@/stores/appSettings"

describe("shouldHoldMedia", () => {
  it("never holds when off", () => {
    expect(shouldHoldMedia("off", "cellular")).toBe(false)
    expect(shouldHoldMedia("off", undefined)).toBe(false)
  })

  it("always holds when always", () => {
    expect(shouldHoldMedia("always", "wifi")).toBe(true)
    expect(shouldHoldMedia("always", undefined)).toBe(true)
  })

  it("holds on mobile data only, and loads when the type is unknown", () => {
    expect(shouldHoldMedia("cellular", "cellular")).toBe(true)
    expect(shouldHoldMedia("cellular", "wifi")).toBe(false)
    expect(shouldHoldMedia("cellular", "ethernet")).toBe(false)
    expect(shouldHoldMedia("cellular", undefined)).toBe(false)
  })
})

describe("useMediaHold", () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  function setup() {
    const scope = effectScope()
    const hold = scope.run(() => useMediaHold())!
    return { ...hold, scope }
  }

  it("holds until released", () => {
    useAppSettingsStore().setDataSaver("always")
    const { held, release, scope } = setup()
    expect(held.value).toBe(true)
    release()
    expect(held.value).toBe(false)
    scope.stop()
  })

  it("keeps loaded media loaded when data saver turns on later", async () => {
    const settings = useAppSettingsStore()
    const { held, scope } = setup()
    expect(held.value).toBe(false)
    settings.setDataSaver("always")
    await nextTick()
    expect(held.value).toBe(false)
    scope.stop()
  })

  it("releases held media when data saver turns off", async () => {
    const settings = useAppSettingsStore()
    settings.setDataSaver("always")
    const { held, scope } = setup()
    expect(held.value).toBe(true)
    settings.setDataSaver("off")
    await nextTick()
    expect(held.value).toBe(false)
    settings.setDataSaver("always")
    await nextTick()
    expect(held.value).toBe(false)
    scope.stop()
  })
})
