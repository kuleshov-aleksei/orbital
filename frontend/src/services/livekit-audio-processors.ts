import type { NoiseSuppressionAlgorithm } from "@/types/audio"

/**
 * Get the appropriate audio constraints for publishing to LiveKit
 *
 * @param algorithm - The selected noise suppression algorithm
 * @returns Boolean capture flags to use when creating the audio track
 */
// Narrower than MediaTrackConstraints: newer DOM typings allow strings for
// echoCancellation, but LiveKit's AudioCaptureOptions only accepts booleans
export interface LiveKitAudioConstraints {
  noiseSuppression?: boolean
  echoCancellation: boolean
  autoGainControl: boolean
}

export function getLiveKitAudioConstraints(
  algorithm: NoiseSuppressionAlgorithm,
): LiveKitAudioConstraints {
  switch (algorithm) {
    case "browser-native":
      // Use browser's WebRTC Audio Processing
      return {
        noiseSuppression: true,
        echoCancellation: true,
        autoGainControl: true,
      }

    case "off":
      // No noise suppression
      return {
        noiseSuppression: false,
        echoCancellation: true,
        autoGainControl: true,
      }

    default:
      return {
        echoCancellation: true,
        autoGainControl: true,
      }
  }
}
