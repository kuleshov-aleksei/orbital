// Room interface
/** "dm" rooms are direct messages: never listed with channels (stores/directMessages.ts). */
export type RoomType = "voice" | "spatial_audio" | "text" | "dm"

export interface Room {
  id: string
  name: string
  user_count: number
  max_users: number
  type: RoomType
  category: string // Category ID
  category_name?: string // Category name for display
  sort_order: number // Order within category for drag-and-drop
  world: string // World ID for spatial_audio rooms
  users?: RoomPreviewUser[]
  permissions_synced?: boolean // Inherits the category's permission overrides
}

// Room preview user interface
export interface RoomPreviewUser {
  id: string
  nickname: string
  role: string
  is_muted: boolean
  is_deafened: boolean
  is_speaking: boolean
  is_screen_sharing?: boolean
  is_camera_enabled?: boolean
  sound_pack?: string
}

// PublicUser interface - limited user data for global user list
// Account kind from users.role. Everything beyond "is the owner" comes from
// RBAC roles/permissions (see types/permissions.ts).
export type UserRole = "guest" | "user" | "super_admin"

export interface PublicUser {
  id: string
  nickname: string
  avatar_url?: string
  role: UserRole
  is_online: boolean
  sound_pack?: string
  custom_status?: string // User-set status text, omitted when empty
  custom_status_emoji?: string // EmojiRef (see services/emoji/types.ts), omitted when empty
  // Typing indicator templates ("{name} is smashing the keyboard"), omitted when none
  typing_phrases?: string[]
  created_at?: string // ISO timestamp of registration
  // "away": online but no session in use (hidden or idle 10 min everywhere)
  status?: "away"
  // true: online, and every session is the mobile app
  mobile?: boolean
  // A bot account: shown with a BOT badge
  is_bot?: boolean
  // An official bot (super admin's mark): a checkmark in the BOT badge
  is_official_bot?: boolean
}

// Screen sharing quality options
// fullhd60: Raw browser capture at 60fps (bypasses LiveKit SDK 30fps limitation)
// adaptive: LiveKit SDK decides best quality automatically
// text: 5fps high quality for documents/code
export type ScreenShareQuality = "fullhd60" | "adaptive" | "text"

// Camera video stream data
export interface CameraData {
  user_id: string
  user_nickname: string
}

// User interface - uses snake_case to match Go backend JSON
export interface User {
  id: string
  nickname: string
  original_nickname?: string
  is_speaking?: boolean
  is_muted?: boolean
  is_deafened?: boolean
  is_screen_sharing?: boolean
  is_camera_enabled?: boolean
  screen_share_quality?: ScreenShareQuality
  status: "online" | "away" | "dnd"
  auth_provider: "guest" | "discord" | "google" | "password"
  is_guest: boolean
  email?: string
  avatar_url?: string
  created_at?: string
  last_seen?: string
  role: UserRole
  sound_pack?: string
  // When the Terms/Privacy Policy were accepted; null = not yet accepted.
  // Only sent for the signed-in user's own record.
  accepted_terms_at?: string | null
  // Password accounts only: whether the email was confirmed by a link.
  email_verified?: boolean
}

// WebSocket message types
// Note: screen sharing signaling is handled entirely by LiveKit, not WebSocket
export type WebSocketMessageType =
  | "join_room"
  | "leave_room"
  | "send_message"
  | "ice_candidate"
  | "sdp_offer"
  | "sdp_answer"
  | "nickname_change"
  | "category_created"
  | "category_renamed"
  | "category_deleted"
  | "room_updated"
  | "room_deleted"
  | "ping"
  | "pong"
  | "user_media_state"
  | "media_states"
  | "update_media_state"
  | "enable_stats_collection"
  | "disable_stats_collection"
  | "client_stats"
  | "client_stats_batch"
  | "request_stats_state"
  | "room_stats"
  | "request_logs"
  | "play_sound"
  | "text_message_send"
  | "text_message_edit"
  | "text_message_delete"
  | "text_message_suppress_embeds"
  | "text_channel_read"
  | "text_reaction_toggle"
  | "text_poll_vote"
  | "text_poll_close"
  | "text_reminder_update"
  | "text_pin"
  | "text_community_set"
  | "text_community_editors"
  | "text_collab_join"
  | "text_collab_update"
  | "text_collab_commit"
  | "text_collab_leave"
  | "text_typing"
  | "text_interaction_invoke"
  | "text_interaction_component"
  | "text_interaction_modal"
  | "client_state"

export interface WebSocketMessage {
  type: WebSocketMessageType
  data: unknown
}

// Full presence snapshot of a room member (backend room member is the source of truth)
export interface UserMediaState {
  user_id: string
  room_id: string
  is_muted: boolean
  is_deafened: boolean
  is_screen_sharing: boolean
  is_camera_enabled: boolean
}

export interface MediaStatesMessage {
  states: UserMediaState[]
}

// API response types
export interface ApiResponse<T> {
  success: boolean
  data?: T
  error?: string
}

// Room creation data
export interface CreateRoomData {
  name: string
  category: string
  max_users: number
  type: RoomType
  world?: string
}

// Room update data
export interface UpdateRoomData {
  name?: string
  category?: string
  max_users?: number
  type?: "voice" | "spatial_audio"
  world?: string
}

// Join room data
export interface JoinRoomRequest {
  user_id?: string
  nickname?: string
}

// Nickname change data
export interface NicknameChangeRequest {
  user_id: string
  nickname: string
}

// Category interface
export interface Category {
  id: string
  name: string
  created_at: string
  sort_order: number
}

// Create category data
export interface CreateCategoryData {
  name: string
}

// Rename category data
export interface RenameCategoryData {
  name: string
}

// Delete category data
export interface DeleteCategoryData {
  delete_rooms: boolean
  target_category_id?: string
}

// Health check response
export interface HealthResponse {
  status: string
  service: string
  version: string
}

// WebRTC related types
export interface IceCandidateData {
  user_id: string
  candidate: RTCIceCandidateInit
}

export interface SDPData {
  user_id: string
  sdp: RTCSessionDescriptionInit
}

export interface PeerConnectionInfo {
  userId: string
  connection: RTCPeerConnection
  audioElement?: HTMLAudioElement
  isConnected: boolean
}

export interface AudioStreamState {
  userId: string
  stream: MediaStream | null
  volume: number
  isMuted: boolean
  audioLevel: number
  connectionState: string
}

export interface WebRTCStats {
  packetsLost: number
  jitter: number
  roundTripTime: number
  bandwidth: {
    upload: number
    download: number
  }
  audioLevel: number
  connectionState: string
  timestamp: Date
}

export interface BandwidthStats {
  upload: number
  download: number
}

// LiveKit Connection Statistics types
export interface TrackStats {
  jitter: number
  packetLoss: number
  bitrate: number // bits per second
  bytesReceived: number
  timestamp: number
  // Video-specific stats
  resolution?: string // e.g., "1920x1080"
  frameWidth?: number
  frameHeight?: number
  fps?: number
  framesDecoded?: number
  framesDropped?: number
  framesReceived?: number
  codec?: string // e.g., "VP8", "H264"
  pliCount?: number // Picture Loss Indication
  firCount?: number // Full Intra Request
  nackCount?: number // Negative ACK count
  qualityLimitationReason?: string // e.g., "none", "cpu", "bandwidth"
  decoderImplementation?: string // e.g., "libvpx", "FFmpeg"
}

export interface ConnectionStats {
  ping: number
  audio?: TrackStats
  video?: TrackStats
  screenShare?: TrackStats // Screen sharing video stats
  screenShareAudio?: TrackStats // Screen sharing audio stats
  localVideo?: TrackStats // Local camera video stats (outbound)
  timestamp?: Date
}

export interface StatsHistory {
  peerId: string
  stats: ConnectionStats[]
  maxHistorySize: number
}

export interface ConnectionQuality {
  quality: "sub-wave" | "excellent" | "good" | "fair" | "poor"
  score: number
  issues: string[]
}

// System info types
// Electron system info as returned by the Electron main process IPC (camelCase)
export interface ElectronSystemInfoData {
  platform: string
  electronVersion: string
  chromiumVersion: string
  nodeVersion: string
  osType: string
  osRelease: string
  osVersion: string
  osArch: string
  desktopEnvironment: string
  wayland: boolean
  appVersion: string
}

// Combined system info report, serialized to snake_case for the backend
export interface SystemInfo {
  app_version: string
  browser: { name: string; version: string }
  viewport: { width: number; height: number; dpr: number }
  screen: { width: number; height: number; color_depth: number }
  language: string
  platform: string
  user_agent: string
  is_electron: boolean
  is_mobile: boolean
  electron: {
    app_version: string
    electron_version: string
    chromium_version: string
    node_version: string
    os_type: string
    os_release: string
    os_version: string
    os_arch: string
    desktop_environment: string
    wayland: boolean
    platform: string
  } | null
}

// Server -> client command to request debug logs from this user
export interface RequestLogsCommand {
  request_id: string
}

// Analytics types (backend reports snake_case)
export interface AnalyticsNode {
  id: string
  name: string
}

export interface AnalyticsLink {
  source: string
  target: string
  value: number
}

export interface SankeyDistribution {
  nodes: AnalyticsNode[]
  links: AnalyticsLink[]
}

export interface DailyTimeEntry {
  date: string // "2024-01-15"
  seconds: number
}

export interface DailyTimeDistribution {
  entries: DailyTimeEntry[]
}

export interface PlatformStat {
  platform: string
  system_name: string
  users: number
  sessions: number
  duration_seconds: number
  first_seen: string
  last_seen: string
}

export interface VersionStat {
  version: string
  user_count: number
  last_used: string
  users: string[]
}

export interface AnalyticsReport {
  generated_at: string
  total_users: number
  total_sessions: number
  total_duration_seconds: number
  both_platforms_users: number
  users_sankey: SankeyDistribution
  time_sankey: SankeyDistribution
  daily_time_sankey: DailyTimeDistribution
  platforms: PlatformStat[]
  electron_versions: VersionStat[]
}

// Debugging and monitoring types
export interface DebugInfo {
  peerId: string
  iceState: string
  connectionState: string
  signalingState: string
  iceGatheringState: string
  localCandidates: RTCIceCandidateInit[]
  remoteCandidates: RTCIceCandidateInit[]
  localDescription: RTCSessionDescriptionInit | null
  remoteDescription: RTCSessionDescriptionInit | null
}

export interface AudioLevelData {
  user_id: string
  level: number // 0-127
  is_speaking: boolean
  timestamp: Date
}

export interface NetworkPathInfo {
  localCandidate?: RTCIceCandidate
  remoteCandidate?: RTCIceCandidate
  connectionType: string
  transport: string
  localAddress?: string
  remoteAddress?: string
}

// Debug Dashboard Types
export interface ConnectionLog {
  id: string | number
  timestamp: Date
  level: "info" | "warning" | "error"
  message: string
  userId?: string
}

export interface DebugSession {
  sessionId: string
  startTime: Date
  duration: number
  peerConnections: number
  totalConnections: number
  averageQuality: number
}

export interface ConnectionDiagnostic {
  userId: string
  timestamp: Date
  iceConnectionState: RTCIceConnectionState
  peerConnectionState: RTCPeerConnectionState
  signalingState: RTCSignalingState
  localCandidates: RTCIceCandidateInit[]
  remoteCandidates: RTCIceCandidateInit[]
  dataChannels: RTCDataChannel[]
  selectedCandidatePair?: RTCIceCandidatePair
  certificate?: RTCCertificate
}

export interface ICEConnectionType {
  type: "host" | "srflx" | "relay" | "unknown"
  usingTURN: boolean
  relayProtocol?: "udp" | "tcp" | "tls"
  localType: string
  remoteType: string
}

export interface DebugLog {
  id: number
  user_id: string
  username: string
  version: string
  system_info: string
  created_at: string
  log_filename: string
}

export type SecurityCheckStatus = "pass" | "warn" | "fail" | "info"
export type SecurityCheckSeverity = "critical" | "high" | "medium" | "low" | "info"

export interface SecurityCheck {
  id: string
  title: string
  status: SecurityCheckStatus
  severity: SecurityCheckSeverity
  message: string
  recommendation: string
}

export interface SecuritySelfCheckReport {
  generated_at: string
  overall_status: Exclude<SecurityCheckStatus, "info">
  checks: SecurityCheck[]
}

// Electron Desktop App Types
export interface DesktopSource {
  id: string
  name: string
  thumbnail: string
  display_id: string
}

export interface UpdateInfo {
  version: string
  releaseDate: string
  sha512?: string
}

export interface UpdateProgressInfo {
  percent: number
  bytesPerSecond: number
  total: number
  transferred: number
}

export interface UpdateErrorInfo {
  message: string
}

export interface VenmicNode {
  [key: string]: string | number | boolean | undefined
}

export interface VenmicSource {
  "application.process.id"?: string
  "application.name"?: string
}

export interface VenmicApp {
  pid?: string
  name: string
  hasAudio: boolean
}

/** An app with an audio session, reported by the Windows audio helper over Electron IPC. */
export interface WinAudioApp {
  pid: number
  name: string
  exe: string
  active: boolean
}

/** What to capture on Windows: one app's process tree, or everything except Orbital. */
export type WinAudioTarget = { mode: "include"; pid: number } | { mode: "exclude-self" }

export interface WinAudioStartResult {
  ok: boolean
  sessionId?: number
  /** Helper missing or process loopback unavailable: fall back to system loopback. */
  unsupported?: boolean
  error?: string
}

export interface License {
  name: string
  version: string
  license: string
  url: string
  description: string
  custom: string | null
}

export interface HotkeySetting {
  enabled: boolean
  accelerator: string
}

export interface HotkeysConfig {
  mute: HotkeySetting
  deafen: HotkeySetting
  ptt: HotkeySetting
}

/**
 * User-defined desktop hotkey (electron/main/features/customHotkeysPlan.ts).
 * The shell sends `action` verbatim on `hotkey-triggered`; the app gives it
 * meaning (`soundboard:<soundId>` plays a soundboard clip).
 */
export interface CustomHotkey {
  id: string
  action: string
  label: string
  enabled: boolean
  accelerator: string
}

export interface ElectronAPI {
  getDesktopSources: () => Promise<DesktopSource[]>
  startScreenshare: (
    sourceId: string,
    audioEnabled: boolean,
  ) => Promise<{ success: boolean; error?: string }>
  startElectronScreenShare: (
    sourceId: string,
    audioEnabled: boolean,
  ) => Promise<{ success: boolean; error?: string }>
  getLicenses: () => Promise<License[]>
  checkForUpdates: () => Promise<unknown>
  onUpdateChecking: (callback: () => void) => void
  onUpdateAvailable: (callback: (info: UpdateInfo) => void) => void
  onUpdateProgress: (callback: (info: UpdateProgressInfo) => void) => void
  onUpdateDownloaded: (callback: (info: UpdateInfo) => void) => void
  onUpdateError: (callback: (info: UpdateErrorInfo) => void) => void
  onUpdateNotAvailable: (callback: () => void) => void
  installUpdate: () => void
  /** Over-the-air frontend updates (electron/main/features/ota.ts); missing in older builds. */
  otaStatus?: () => Promise<{
    shellApi: number
    builtinVersion: string
    activeVersion: string | null
    pendingVersion: string | null
  }>
  onOtaReady?: (callback: (info: { version: string }) => void) => void
  applyOta?: () => Promise<boolean>
  confirmOtaBoot?: () => Promise<void>
  getPlatform: () => Promise<NodeJS.Platform>
  getSystemInfo: () => Promise<ElectronSystemInfoData>
  minimizeWindow: () => void
  flashWindow?: () => void
  /** Turns background throttling off while a PiP video plays; missing in older builds. */
  setPictureInPictureActive?: (active: boolean) => Promise<void>
  /** Orbital's own PiP window (services/pipWindow.ts); missing in older builds. */
  setPipAspectRatio?: (ratio: number) => Promise<void>
  /** Corner handles of the PiP window (services/pipWindow.ts); missing in older builds. */
  pipResizeStart?: (corner: string) => void
  pipResizeMove?: (dx: number, dy: number) => void
  pipResizeEnd?: () => void
  /** Chat media cache (electron/main/features/mediaCache.ts); missing in older builds. */
  mediaCacheList?: () => Promise<string[]>
  mediaCacheEvict?: (id: string) => Promise<void>
  mediaCacheClear?: () => Promise<void>
  maximizeWindow: () => void
  closeWindow: () => void
  onDeepLink: (callback: (url: string) => void) => void
  openExternal: (url: string) => Promise<boolean>
  oauthAuthenticate: (state: string) => Promise<void>
  onOAuthToken: (callback: (data: { token: string; expires: string }) => void) => void
  getCloseToTray: () => Promise<boolean | null>
  setCloseToTray: (value: boolean) => Promise<void>
  hasSelectedCloseBehavior: () => Promise<boolean>
  setHasSelectedCloseBehavior: (value: boolean) => Promise<void>
  showCloseDialog: () => Promise<boolean>
  /** Page zoom for touch handhelds (electron/main/features/uiScale.ts); missing in older builds. */
  getUiScale?: () => Promise<ElectronUiScaleInfo>
  setUiScale?: (value: "auto" | number) => Promise<ElectronUiScaleInfo>
  getHotkeys: () => Promise<HotkeysConfig>
  setHotkeys: (hotkeys: HotkeysConfig) => Promise<{ requiresRestart: boolean }>
  resetHotkeys: () => Promise<{ requiresRestart: boolean }>
  onHotkeyTriggered: (callback: (action: string) => void) => void
  pauseHotkeys: () => Promise<{ requiresRestart: boolean }>
  resumeHotkeys: () => Promise<{ requiresRestart: boolean }>
  getHotkeyBackend: () => Promise<string>
  /** User-defined hotkeys; missing in shells older than electron shell API 7. */
  getCustomHotkeys?: () => Promise<CustomHotkey[]>
  setCustomHotkeys?: (hotkeys: CustomHotkey[]) => Promise<{ requiresRestart: boolean }>
  getIsWayland: () => Promise<boolean>
  setThumbarButtons: (state: { isMuted: boolean; isDeafened: boolean } | null) => Promise<boolean>
  onThumbarButtonClick: (callback: (action: string) => void) => void
  onMainProcessLog: (callback: (level: string, message: string) => void) => void
  venmicHasVenmic?: () => Promise<boolean>
  venmicHasPipeWire?: () => Promise<boolean>
  venmicListSources?: () => Promise<VenmicNode[]>
  venmicListApps?: (includeAll?: boolean) => Promise<VenmicApp[]>
  venmicGetSavedSources?: () => Promise<VenmicSource[]>
  venmicSaveSources?: (sources: VenmicSource[]) => Promise<void>
  venmicStart?: (include: VenmicSource[]) => Promise<boolean>
  venmicStop?: () => Promise<boolean>
  winAudioProbe?: () => Promise<{ supported: boolean; build?: number }>
  winAudioList?: () => Promise<WinAudioApp[]>
  winAudioPidOfSource?: (sourceId: string) => Promise<number | null>
  winAudioStart?: (target: WinAudioTarget) => Promise<WinAudioStartResult>
  winAudioStop?: () => Promise<boolean>
  /** PCM receiver for the active capture (shell API 6+). */
  setWinAudioSink?: (
    sink: {
      pcm: (sessionId: number, data: Uint8Array) => void
      ended: (sessionId: number, code: number | null) => void
    } | null,
  ) => void
}

export interface ElectronUiScaleInfo {
  /** "auto" or a fixed factor (1–2). */
  setting: "auto" | number
  /** The factor "auto" resolves to on this device (1 unless it is a handheld). */
  auto: number
  effective: number
  handheld: boolean
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI
  }
}

// Chat message interface (uses snake_case from backend)
export interface ChatMessage {
  id: string
  sender_id: string
  content: string
  sent_at: string // ISO date string
}

// Chat history response
export interface ChatHistoryMessage {
  room_id: string
  messages: ChatMessage[]
}

// New message broadcast
export interface NewMessageData {
  room_id: string
  message: ChatMessage
}

// Audio file for boombox
export interface AudioFile {
  id: string
  filename: string
  display_name: string
  uploaded_by?: string
  file_size: number
  duration?: number
  is_system: boolean
  created_at: string
}

// Soundboard clip (shared library)
export interface SoundboardSound {
  id: string
  name: string
  emoji: string
  aliases: string[]
  format: "mp3" | "ogg"
  file_size: number
  // Clip length; null until the server has measured it (older uploads)
  duration_ms?: number | null
  uploaded_by?: string
  created_at: string
  audio_url: string
}

// Custom emoji (shared library), referenced as "custom:<id>"
export interface CustomEmojiDto {
  id: string
  name: string
  aliases: string[]
  file_size: number
  uploaded_by?: string
  created_at: string
  image_url: string
  // GIF; image_url + "&still=1" serves its first frame
  animated?: boolean
}

// One page of GET /api/emojis?limit=… (browse or search)
export interface CustomEmojiPageDto {
  emojis: CustomEmojiDto[]
  // "" on the last page
  next_cursor: string
  // Library size and its configured cap (EMOJI_MAX_CUSTOM)
  total: number
  max: number
}

// GET /api/emojis?ids=… or ?shortcodes=…
export interface CustomEmojiLookupDto {
  emojis: CustomEmojiDto[]
  // Matched shortcode -> emoji id (shortcode lookups only)
  shortcodes?: Record<string, string>
}

// Profile badge (shared achievement definition), super-admin managed
export interface BadgeDto {
  id: string
  name: string
  description: string
  file_size: number
  created_by?: string
  created_at: string
  image_url: string
}

// One user's hold on a badge
export interface UserBadgeDto {
  badge_id: string
  assigned_at: string
  // true for the one badge the user pinned next to their nickname
  displayed?: boolean
}

// GET /api/badges/assignments: every user's badges, keyed by user id
export interface BadgeAssignmentsDto {
  assignments: Record<string, UserBadgeDto[]>
}

// Payload of the "sound_played" WebSocket event
export interface SoundPlayedData {
  room_id: string
  sound_id: string
  user_id: string
}

// Why the soundboard is blocked: the regular wait after a play, or the
// escalated one after too many plays in a row.
export type SoundboardCooldownReason = "clip" | "spam"

// Payload of the "soundboard_cooldown" WebSocket event (sent to the player)
export interface SoundboardCooldownData {
  retry_after_ms: number
  reason: SoundboardCooldownReason
}

// ==================== Remote Stats Collection Types ====================

export interface PerPairObservation {
  track_type: "mic" | "webcam" | "screen_share" | "screen_share_audio"
  jitter: number
  packet_loss: number
  bitrate: number
  codec?: string
  resolution?: string
  fps?: number
  dropped_frames?: number
  timestamp: number
}

export interface ClientStatsBatch {
  room_id: string
  reporter_id: string
  timestamp: number
  rtt: number
  observations: Record<string, PerPairObservation[]>
}

export interface RoomStatsMessage {
  room_id: string
  reports: Record<string, ClientStatsBatch>
}

export interface StatsStatus {
  room_id: string
  enabled: boolean
}
