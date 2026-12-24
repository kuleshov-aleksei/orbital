/**
 * Audio processing types and interfaces for The Orbital
 */

export type NoiseSuppressionAlgorithm =
  "off" | "browser-native" | "deepfilternet" | "rnnoise" | "speex"

/** Algorithms that run as a LiveKit track processor on the microphone. */
export type WasmNoiseSuppressionAlgorithm = "deepfilternet" | "rnnoise" | "speex"

export interface NoiseSuppressionConfig {
  enabled: boolean
  algorithm: NoiseSuppressionAlgorithm
}

export interface AudioSettings {
  noiseSuppression: NoiseSuppressionConfig
  echoCancellation: boolean
  autoGainControl: boolean
  sampleRate: number
  channelCount: number
  inputDeviceId: string | null
  /** Speaker/headphones for voice and app sounds; null = system default. */
  outputDeviceId: string | null
  /** Master volume for everything you hear in calls, 0–100. */
  outputVolume: number
}

export interface AudioAlgorithmInfo {
  id: NoiseSuppressionAlgorithm
  name: string
  description: string
  isSupported: boolean
  isAvailable: boolean // Whether it's implemented
  sampleRate: number | null // Required sample rate (null if any)
  notSupportedReason?: string // Reason why algorithm is not supported (for UI display)
}

/**
 * Interface for audio processing algorithms
 * Implement this interface to add new noise suppression methods
 */
export interface AudioProcessor {
  /** Unique identifier for the algorithm */
  readonly id: NoiseSuppressionAlgorithm

  /** Display name for the UI */
  readonly name: string

  /** Description of the algorithm */
  readonly description: string

  /** Check if this algorithm is supported by the current browser */
  isSupported(): boolean

  /** Get MediaTrackConstraints for this algorithm */
  getConstraints(): MediaTrackConstraints
}

/**
 * Sound pack types for UI audio customization
 */
export interface SoundPackInfo {
  id: string
  name: string
  description: string
}

export interface SoundPackSprite {
  name: string
  start: number // milliseconds
  duration: number // milliseconds
}

export interface SoundPack {
  id: string
  name: string
  description: string
  sprites: Record<string, SoundPackSprite>
}

export interface UserSoundPackPreference {
  userId: string
  soundPack: string
}

export interface SoundPackOverride {
  userId: string
  useDefault: boolean // true = use default, false = use user's preference
}

/**
 * Available sound events that can be played
 */
export type SoundEvent =
  | "join_room"
  | "leave_room"
  | "mute"
  | "unmute"
  | "deafen"
  | "undeafen"
  | "camera_start"
  | "camera_stop"
  | "screenshare_start"
  | "screenshare_stop"
  | "message"
  | "viewer_joined"
  | "viewer_left"
  | "reconnecting"
  | "reconnected"

/** Default audio settings */
export const defaultAudioSettings: AudioSettings = {
  noiseSuppression: {
    enabled: true,
    algorithm: "rnnoise",
  },
  echoCancellation: true,
  autoGainControl: true,
  sampleRate: 48000,
  channelCount: 1,
  inputDeviceId: null,
  outputDeviceId: null,
  outputVolume: 100,
}

/** Local storage key for audio settings */
export const AUDIO_SETTINGS_STORAGE_KEY = "orbital_audio_settings"

/** Local storage key for user volume preferences */
export const USER_VOLUMES_STORAGE_KEY = "orbital_user_volumes"

/** Local storage key for sound pack preferences */
export const SOUND_PACK_STORAGE_KEY = "orbital_sound_pack"

/** Local storage key for sound pack overrides */
export const SOUND_PACK_OVERRIDES_KEY = "orbital_sound_pack_overrides"

/** Local storage key for global override of incoming audio packs */
export const OVERRIDE_INCOMING_WITH_DEFAULT_KEY = "orbital_override_incoming_with_default"

/** Local storage key for sound volume */
export const SOUND_VOLUME_KEY = "orbital_sound_volume"

/** List of available algorithms with metadata */
export const availableAlgorithms: AudioAlgorithmInfo[] = [
  {
    id: "deepfilternet",
    name: "DeepFilterNet3",
    description:
      "Strongest filter for typing, fans and other noise. Adds a little delay, uses more battery on phones, and downloads about 13 MB the first time.",
    isSupported: true,
    isAvailable: true,
    sampleRate: 48000,
  },
  {
    id: "browser-native",
    name: "Browser Native",
    description: "Built-in browser noise suppression (WebRTC Audio Processing)",
    isSupported: true,
    isAvailable: true,
    sampleRate: null,
  },
  {
    id: "rnnoise",
    name: "RNNoise",
    description: "Machine learning-based noise suppression (high quality, requires 48kHz)",
    isSupported: true,
    isAvailable: true,
    sampleRate: 48000,
  },
  {
    id: "speex",
    name: "Speex",
    description: "Fast CPU-efficient noise suppression",
    isSupported: true,
    isAvailable: true,
    sampleRate: null,
  },
  {
    id: "off",
    name: "Off",
    description: "Disable noise suppression",
    isSupported: true,
    isAvailable: true,
    sampleRate: null,
  },
]
