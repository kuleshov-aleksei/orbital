import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { usePresenceStore } from "./presence"
import { useRoomStore } from "./room"
import { useUserStore } from "./user"

const LOCAL_ID = "qkUrdzLDoqslx8EEy2cM7Q=="
const REMOTE_ID = "Zm9vYmFyYmF6cXV4MTIzNA=="

function presence(userId: string, isSpeaking: boolean) {
  return {
    userId,
    nickname: userId,
    isSpeaking,
    isMuted: false,
    isDeafened: false,
    isScreenSharing: false,
    isCameraEnabled: false,
    audioLevel: 0,
  }
}

describe("presence store isUserSpeaking", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const userStore = useUserStore()
    userStore.currentUser = { id: LOCAL_ID, nickname: "Me" } as typeof userStore.currentUser
  })

  it("reports remote participants from LiveKit speaking state", () => {
    const store = usePresenceStore()
    expect(store.isUserSpeaking(REMOTE_ID)).toBe(false)
    store.participants.set(REMOTE_ID, presence(REMOTE_ID, true))
    expect(store.isUserSpeaking(REMOTE_ID)).toBe(true)
  })

  it("uses the local mic level for the current user", () => {
    const store = usePresenceStore()
    const roomStore = useRoomStore()
    expect(store.isUserSpeaking(LOCAL_ID)).toBe(false)
    roomStore.setLocalAudioLevel(0.05)
    expect(store.isUserSpeaking(LOCAL_ID)).toBe(true)
    // The local level applies only to the current user.
    expect(store.isUserSpeaking(REMOTE_ID)).toBe(false)
  })

  it("falls back to LiveKit state for the current user (spatial rooms)", () => {
    const store = usePresenceStore()
    store.participants.set(LOCAL_ID, presence(LOCAL_ID, true))
    expect(store.isUserSpeaking(LOCAL_ID)).toBe(true)
  })

  it("forgets everyone after leaving the call", () => {
    const store = usePresenceStore()
    store.participants.set(REMOTE_ID, presence(REMOTE_ID, true))
    store.cleanup()
    expect(store.isUserSpeaking(REMOTE_ID)).toBe(false)
  })
})
