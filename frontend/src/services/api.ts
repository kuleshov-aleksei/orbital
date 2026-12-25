import type {
  AvailableBotCommand,
  Bot,
  BotInput,
  BotProfile,
  BotReviewInput,
  BotWithToken,
} from "@/types/bots"
import {
  Room,
  User,
  CreateRoomData,
  UpdateRoomData,
  Category,
  CreateCategoryData,
  RenameCategoryData,
  DeleteCategoryData,
  PublicUser,
  DebugLog,
  AudioFile,
  SoundboardSound,
  CustomEmojiDto,
  CustomEmojiLookupDto,
  CustomEmojiPageDto,
  BadgeDto,
  BadgeAssignmentsDto,
  UserBadgeDto,
  StatsStatus,
  AnalyticsReport,
  SecuritySelfCheckReport,
} from "@/types"
import type {
  TextHistoryCursor,
  TextHistoryPage,
  TextContextPage,
  TextUnreadResponse,
  TextPinsResponse,
  TextSearchResponse,
  TextSearchSort,
  TextNotifyMode,
  TextMuteDuration,
  TextNotifySetting,
  AttachmentBulkAction,
  AttachmentBulkResponse,
  AttachmentUploadResponse,
  AttachmentUrlsResponse,
  AttachmentUsage,
  AttachmentVariant,
  MyAttachmentsPage,
  MyAttachmentsQuery,
  TextAttachment,
  DirectMessagesResponse,
  DirectMessageOpenResponse,
} from "@/types/textChat"
import type {
  MyPermissions,
  PermissionOverwrite,
  OverwriteTargetType,
  OverwriteSubjectType,
  Role,
  RolesResponse,
} from "@/types/permissions"
import { isElectron, openExternal, oauthAuthenticate } from "./electron"
import { isCapacitor } from "./platform"
import { CLIENT_HEADER, clientId, notifyClientOutdated } from "./appVersion"
import type { ThemeDefinition } from "./theme/types"

const API_BASE = typeof __BACKEND_URL__ !== "undefined" ? `${__BACKEND_URL__}/api` : "/api"

export const BACKEND_BASE = typeof __BACKEND_URL__ !== "undefined" ? __BACKEND_URL__ : ""

export function resolveUrl(relativePath: string): string {
  if (
    !relativePath ||
    relativePath.startsWith("http://") ||
    relativePath.startsWith("https://") ||
    relativePath.startsWith("data:")
  ) {
    return relativePath
  }
  if (relativePath.startsWith("//")) {
    return `https:${relativePath}`
  }
  if (relativePath.startsWith("/")) {
    return BACKEND_BASE ? `${BACKEND_BASE}${relativePath}` : relativePath
  }
  return relativePath
}

// Token storage
let currentToken: string | null = null

export function setAuthToken(token: string | null) {
  currentToken = token
  if (token) {
    localStorage.setItem("orbital_auth_token", token)
  } else {
    localStorage.removeItem("orbital_auth_token")
  }
}

export function getAuthToken(): string | null {
  if (!currentToken) {
    currentToken = localStorage.getItem("orbital_auth_token")
  }
  return currentToken
}

export function clearAuthToken() {
  currentToken = null
  localStorage.removeItem("orbital_auth_token")
  localStorage.removeItem("orbital_token_expires_at")
}

// Token expiry is persisted alongside the token so the app can proactively
// refresh before the JWT lapses instead of silently failing mid-session.
export function setTokenExpiry(expiresAt: string | null) {
  if (expiresAt) {
    localStorage.setItem("orbital_token_expires_at", expiresAt)
  } else {
    localStorage.removeItem("orbital_token_expires_at")
  }
}

export function getTokenExpiry(): number | null {
  const raw = localStorage.getItem("orbital_token_expires_at")
  if (!raw) return null
  const ms = Date.parse(raw)
  return Number.isNaN(ms) ? null : ms
}

// Treat the token as expired this long before its real expiry so a request
// never races the clock.
const EXPIRY_SKEW_MS = 60 * 1000

// Refresh once the token is within this window of expiring. With a 60-day TTL
// this fires on app start / tab focus for sessions older than ~53 days.
const REFRESH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

// Unknown expiry (legacy token) is treated as valid; the server's 401 is the
// source of truth in that case.
export function isTokenExpired(): boolean {
  const exp = getTokenExpiry()
  if (exp === null) return false
  return Date.now() >= exp - EXPIRY_SKEW_MS
}

export function tokenNeedsRefresh(): boolean {
  const exp = getTokenExpiry()
  if (exp === null) return false
  return Date.now() >= exp - REFRESH_WINDOW_MS
}

// Called when the session is definitively gone (401 with no refresh possible).
// The user store registers a handler to clear state and show the auth view.
type SessionExpiredHandler = () => void
let sessionExpiredHandler: SessionExpiredHandler | null = null

export function setOnSessionExpired(handler: SessionExpiredHandler | null) {
  sessionExpiredHandler = handler
}

// Reachability of the server, reported from every request: any HTTP response
// (even an error status) means "online", a network failure or timeout means
// "offline". The connection store registers the handler (stores/connection.ts).
type NetworkStatusHandler = (online: boolean) => void
let networkStatusHandler: NetworkStatusHandler | null = null

export function setOnNetworkStatus(handler: NetworkStatusHandler | null) {
  networkStatusHandler = handler
}

// Requests (except uploads) give up after this long, so a dead mobile link
// can't hold a spinner or a join flow forever.
const REQUEST_TIMEOUT_MS = 15_000

/**
 * The caller's signal plus a deadline. Hand-rolled instead of AbortSignal.any /
 * AbortSignal.timeout, which older Android WebViews lack.
 */
function withTimeout(callerSignal: AbortSignal | undefined, ms: number): AbortSignal {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Request timed out", "TimeoutError"))
  }, ms)
  const abortFromCaller = () => {
    clearTimeout(timer)
    controller.abort(callerSignal?.reason)
  }
  if (callerSignal?.aborted) abortFromCaller()
  else callerSignal?.addEventListener("abort", abortFromCaller, { once: true })
  // A deadline firing after the response is read aborts nothing.
  return controller.signal
}

/** True for a fetch that never got an HTTP response (offline, DNS, timeout). */
export function isNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if ((error as ApiError).status !== undefined) return false
  return error.name === "TypeError" || error.name === "TimeoutError"
}

export function notifySessionExpired() {
  setAuthToken(null)
  setTokenExpiry(null)
  sessionExpiredHandler?.()
}

/**
 * True when the stored token belongs to a per-device session ("sid" claim).
 * Tokens issued before sessions existed lack it; App.vue refreshes them once
 * so this device can be listed and signed out on its own.
 */
export function tokenHasSession(): boolean {
  const token = getAuthToken()
  if (!token) return false
  try {
    const payload = token.split(".")[1] ?? ""
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"))
    return typeof (JSON.parse(json) as { sid?: unknown }).sid === "string"
  } catch {
    return false
  }
}

// TURN server configuration types
/**
 * How a device wants its pushes (backend push.Format*): "messaging" shells
 * draw conversation notifications from data-only pushes, "notification" ones
 * get notifications Android draws itself, "webpush" is a browser push
 * subscription (platform "web").
 */
export type PushFormat = "notification" | "messaging" | "webpush"

/** Encryption keys of a browser push subscription (base64url). */
export interface WebPushKeys {
  p256dh: string
  auth: string
}

export interface ICEServer {
  urls: string[]
  username?: string
  credential?: string
}

export interface TURNConfigResponse {
  ice_servers: ICEServer[]
  ttl: number
}

// Auth response types
/** A signed-in device (GET /api/auth/sessions), snake_case from the backend. */
export interface AuthSessionInfo {
  id: string
  platform: "web" | "desktop" | "android"
  device_name: string
  ip: string
  created_at: string
  last_active_at: string
  expires_at: string
  current: boolean
}

export interface AuthResponse {
  token: string
  user: User
  expires_at: string
}

export interface AuthStatus {
  discord_enabled: boolean
  google_enabled: boolean
  password_enabled: boolean
  email_enabled?: boolean
}

// Login request/response types (snake_case for backend)
interface LoginRequest {
  login: string
  password: string
}

interface LoginResponse {
  token: string
  user: User
  expires_at: string
}

interface RegisterRequest {
  email: string
  nickname: string
  password: string
  accepted_terms: boolean
}

// QR device linking types (snake_case for backend)
export interface QRChallengeCreateRequest {
  public_key: string
  device_name: string
  device_info: string
}

export interface QRChallengeCreated {
  challenge_id: string
  expires_at: string
}

export interface QRChallengeView {
  challenge_id: string
  public_key: string
  device_name: string
  device_info: string
  status: string
  expires_at: string
}

export interface QRClaimResult {
  status: string
  sealed_payload?: string
  expires_at?: string
}

// Room configuration types
export interface RoomConfig {
  min_users: number
  max_users: number
  default_max_users: number
}

// General application configuration
export interface AppConfig {
  room: RoomConfig
  text_channels?: boolean
  /** Present when text channel attachments are enabled (S3 configured). */
  attachments?: AttachmentsConfig
  /** `klipy` or `giphy` when third-party GIF search is configured (§7.17). */
  gif_provider?: string
  /** True when the server can send email (verification, password reset). */
  email?: boolean
  /** VAPID public key for browser push subscriptions; absent when Web Push is off. */
  web_push_key?: string
  /** Outside hosts images and media may load from (services/csp.ts); absent on older servers. */
  csp?: { img: string[]; media: string[] }
  /** Theme gallery features; assets: theme images can be uploaded (S3). */
  themes?: { assets: boolean }
}

export interface AttachmentsConfig {
  max_image_bytes: number
  max_audio_bytes: number
  max_video_bytes: number
  quota_bytes: number
  max_per_message: number
  /** Images are read by OCR/CLIP for search (backend CHAT_ML_URL set). */
  content_search?: boolean
}

/** GET /api/chat/gif-config: the client key for third-party GIF search. */
export interface GIFSearchConfig {
  provider: "klipy" | "giphy"
  api_key: string
  rating: string
}

/** GET /api/admin/attachments/extraction: the image content queue. */
export interface ExtractionStatus {
  enabled: boolean
  models: string
  last_run_at: number
  /** Non-zero while Immich ML (or S3) is unreachable. */
  paused_since: number
  pause_error: string
  /** Attached images the worker has not queued yet. */
  unqueued: number
  /** Pending and ready to run now. */
  due: number
  /** Pending, retry scheduled after a failure. */
  waiting: number
  done: number
  failed: number
  outdated: number
  with_text: number
  with_vector: number
  last_done_at: number
  problems: ExtractionProblem[]
}

export interface ExtractionProblem {
  id: string
  filename: string
  room_id: string
  room_name: string
  message_id?: string
  status: "pending" | "failed"
  attempts: number
  next_attempt_at?: number
  last_error: string
  updated_at: number
}

/** GET /api/attachments/{id}/content: what search knows about a file. */
export interface AttachmentContent {
  enabled: boolean
  /** "" = not queued yet (the worker picks it up within a minute). */
  status: "" | "pending" | "done" | "failed"
  attempts: number
  next_attempt_at?: number
  last_error?: string
  /** Models of the stored result, e.g. "immich;ocr=...;clip=...". */
  models?: string
  /** The stored result comes from the models in use. */
  current: boolean
  text: string
  vector: { dims: number; values: number[] } | null
  updated_at?: number
  can_retry: boolean
  /** With ?q=: how the phrase scores against the image embedding. */
  match?: {
    query: string
    cosine: number
    score: number
    threshold: number
    matches: boolean
    error?: string
  }
}

/** Client-measured display metadata sent with an upload. */
export interface AttachmentUploadMeta {
  peaks?: number[]
  durationMs?: number
  width?: number
  height?: number
  /** Store an image uncompressed (full resolution, original format). */
  original?: boolean
}

/** A failed attachment upload; code is the backend error code. */
export class AttachmentUploadError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code)
    this.name = "AttachmentUploadError"
  }
}

function sendUpload(
  url: string,
  form: FormData,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("POST", url)
    const token = getAuthToken()
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => resolve({ status: xhr.status, body: xhr.responseText })
    xhr.onerror = () => reject(new AttachmentUploadError("network_error", 0))
    xhr.onabort = () => reject(new DOMException("Upload aborted", "AbortError"))
    signal?.addEventListener("abort", () => xhr.abort(), { once: true })
    xhr.send(form)
  })
}

/**
 * Upload one file to a text channel (XHR for progress). Resolves with the
 * pending upload; the message is sent later with its upload_id.
 */
export async function uploadTextAttachment(
  roomId: string,
  file: File,
  meta: AttachmentUploadMeta,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<AttachmentUploadResponse> {
  const form = new FormData()
  if (meta.peaks?.length) form.append("peaks", JSON.stringify(meta.peaks))
  if (meta.durationMs) form.append("duration_ms", String(Math.round(meta.durationMs)))
  if (meta.width) form.append("width", String(meta.width))
  if (meta.height) form.append("height", String(meta.height))
  if (meta.original) form.append("original", "1")
  form.append("file", file, file.name)
  const url = `${API_BASE}/rooms/${encodeURIComponent(roomId)}/attachments`
  let res = await sendUpload(url, form, onProgress, signal)
  if (res.status === 401 && !isTokenExpired() && (await refreshAuthToken())) {
    res = await sendUpload(url, form, onProgress, signal)
  }
  if (res.status === 401) notifySessionExpired()
  if (res.status < 200 || res.status >= 300) {
    let code = res.status === 429 ? "rate_limited" : "upload_failed"
    try {
      code = (JSON.parse(res.body) as { error?: string }).error ?? code
    } catch {
      if (res.status === 403) code = "forbidden"
      else if (res.status === 404) code = "not_found"
      else if (res.status === 413) code = "file_too_large"
    }
    throw new AttachmentUploadError(code, res.status)
  }
  return JSON.parse(res.body) as AttachmentUploadResponse
}

// Latest release, resolved by the backend from the update feed
// (latest.yml). Artifact URLs are absolute links to the update host.
export interface LatestRelease {
  version: string
  windows_url: string
  linux_url: string
  android_url: string
  /** Oldest Android app the backend accepts; "" = no minimum. */
  android_min_version: string
  /** Over-the-air frontend manifest for the Android app (services/ota.ts); missing on older backends. */
  android_ota_manifest_url?: string
}

// Minimum app versions (superadmin, Admin → App versions).
export interface ClientVersions {
  android_min_version: string
  /** Newest published release; "" when the update feed can't be reached. */
  latest_version: string
}

/** Proxy for the server's calls to the internet (admin Network tab). */
export interface OutboundProxy {
  /** "" = direct connections. The password is masked as "xxxxx". */
  proxy_url: string
}

/** One sent (or failed) account email; tokens are redacted by the server. */
export interface EmailLogEntry {
  id: number
  user_id?: string
  to: string
  purpose: "verify" | "reset" | "test"
  subject: string
  body: string
  status: "sent" | "failed"
  error?: string
  created_at: string
}

export interface EmailLogResponse {
  enabled: boolean
  entries: EmailLogEntry[]
}

export interface TestEmailResult {
  ok: boolean
  error?: string
}

/** One device's answer to a test push (POST /api/push/test, dev only). */
export interface WebPushTestResult {
  endpoint: string
  host: string
  error?: string
}

export interface EmailChangeResult {
  pending: boolean
  new_email: string
  /** The account email now (unchanged while pending). */
  email: string
  email_verified: boolean
}

export interface EmailConfirmResult {
  user_id: string
  email: string
  email_verified: boolean
}

export interface OutboundProxyTestResult {
  ok: boolean
  status?: number
  elapsed_ms: number
  error?: string
}

// LiveKit token response types
export interface LiveKitTokenResponse {
  token: string
  room_url: string
}

// API error carrying the HTTP status so callers can distinguish an expired
// session (401) from a transient failure (network / 5xx).
export interface ApiError extends Error {
  status?: number
}

function apiError(message: string, status: number): ApiError {
  const error = new Error(message) as ApiError
  error.status = status
  return error
}

// Endpoints whose 401 means "bad credentials" rather than "session expired" -
// they must never trigger a refresh attempt or the session-expired flow.
const AUTH_ENDPOINTS_NO_RETRY = [
  "/auth/login",
  "/auth/register",
  "/auth/guest",
  "/auth/refresh",
  "/auth/exchange",
  "/auth/password/",
  "/auth/verify-email",
  "/auth/email/",
]

function isCredentialEndpoint(endpoint: string): boolean {
  return AUTH_ENDPOINTS_NO_RETRY.some((path) => endpoint.startsWith(path))
}

// Single-flight refresh: concurrent 401s share one /auth/refresh call.
let refreshPromise: Promise<boolean> | null = null

export async function refreshAuthToken(): Promise<boolean> {
  if (refreshPromise) return refreshPromise

  refreshPromise = (async () => {
    try {
      const token = getAuthToken()
      const response = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      })
      if (!response.ok) return false

      const data = (await response.json()) as AuthResponse
      setAuthToken(data.token)
      setTokenExpiry(data.expires_at)
      return true
    } catch {
      return false
    } finally {
      refreshPromise = null
    }
  })()

  return refreshPromise
}

// Generic API wrapper with error handling
export async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {},
  allowRetry = true,
): Promise<T> {
  try {
    // Multipart uploads set their own Content-Type (with boundary).
    const isMultipart = typeof FormData !== "undefined" && options.body instanceof FormData
    const headers: Record<string, string> = {
      ...(isMultipart ? {} : { "Content-Type": "application/json" }),
      ...(options.headers as Record<string, string>),
    }

    // Add auth token if available
    const token = getAuthToken()
    if (token) {
      headers["Authorization"] = `Bearer ${token}`
    }
    // Packaged app build: lets the backend refuse versions below the minimum.
    const client = clientId()
    if (client) {
      headers[CLIENT_HEADER] = client
    }

    // Uploads may legitimately take minutes; everything else gets a deadline.
    const callerSignal = options.signal ?? undefined
    const signal = isMultipart ? callerSignal : withTimeout(callerSignal, REQUEST_TIMEOUT_MS)

    let response: Response
    try {
      // Merged headers go last: options.headers is already folded into them,
      // and spreading options after would drop auth/JSON/client headers.
      response = await fetch(`${API_BASE}${endpoint}`, {
        ...options,
        headers,
        signal,
      })
    } catch (error) {
      // A caller abort is not a network problem; a timeout or failed fetch is.
      if (!callerSignal?.aborted) networkStatusHandler?.(false)
      throw error
    }
    networkStatusHandler?.(true)

    // This app version is below the minimum: show the "update required" screen.
    if (response.status === 426) {
      const body = (await response
        .clone()
        .json()
        .catch(() => null)) as {
        error?: string
        min_version?: string
      } | null
      if (body?.error === "client_outdated") {
        notifyClientOutdated(body.min_version || null)
        throw apiError("This version of Orbital is no longer supported.", 426)
      }
    }

    // Expired/invalid session: try one silent refresh, then retry the request.
    if (response.status === 401 && allowRetry && !isCredentialEndpoint(endpoint)) {
      const refreshed = !isTokenExpired() && (await refreshAuthToken())
      if (refreshed) {
        return apiRequest<T>(endpoint, options, false)
      }
    }

    if (!response.ok) {
      // Any unrecovered 401 on a protected endpoint means the session is gone.
      if (response.status === 401 && !isCredentialEndpoint(endpoint)) {
        notifySessionExpired()
        throw apiError("Session expired", 401)
      }
      if (response.status === 413) {
        // Limits differ per endpoint (e.g. soundboard 1MB); the client checks them first.
        throw apiError("File too large.", 413)
      }
      const errorText = await response.text()
      throw apiError(errorText || `Upload failed (${response.status})`, response.status)
    }

    if (response.status === 204) return undefined as T
    return (await response.json()) as T
  } catch (error) {
    console.error(`API request failed to ${endpoint}:`, error)
    throw error
  }
}

// Room management API calls
export const apiService = {
  // Get all available rooms
  async getRooms(includePreview = false): Promise<Room[]> {
    const endpoint = includePreview ? "/rooms?preview=true" : "/rooms"
    return apiRequest<Room[]>(endpoint)
  },

  // Get specific room details
  async getRoom(roomId: string): Promise<Room> {
    return apiRequest<Room>(`/rooms/${roomId}`)
  },

  // Create a new room
  async createRoom(data: CreateRoomData): Promise<Room> {
    return apiRequest<Room>("/rooms", {
      method: "POST",
      body: JSON.stringify(data),
    })
  },

  // Update a room
  async updateRoom(roomId: string, data: UpdateRoomData): Promise<Room> {
    return apiRequest<Room>(`/rooms/${roomId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    })
  },

  // Delete a room
  async deleteRoom(roomId: string): Promise<{ status: string }> {
    return apiRequest<{ status: string }>(`/rooms/${roomId}`, {
      method: "DELETE",
    })
  },

  // Join a room
  async joinRoom(roomId: string, userData: { user_id?: string; nickname?: string }): Promise<User> {
    return apiRequest<User>(`/rooms/${roomId}/join`, {
      method: "POST",
      body: JSON.stringify(userData),
    })
  },

  // Leave a room. keepalive: the request survives the page closing.
  async leaveRoom(
    roomId: string,
    userId: string,
    options: { keepalive?: boolean } = {},
  ): Promise<{ status: string }> {
    return apiRequest<{ status: string }>(`/rooms/${roomId}/leave`, {
      ...options,
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    })
  },

  // Kick a user from a room
  async kickUser(roomId: string, userId: string): Promise<{ status: string }> {
    return apiRequest<{ status: string }>(`/rooms/${roomId}/kick/${userId}`, {
      method: "POST",
    })
  },

  // Get users in a room
  async getRoomUsers(roomId: string): Promise<User[]> {
    return apiRequest<User[]>(`/rooms/${roomId}/users`)
  },

  // Update room order for drag-and-drop
  async updateRoomOrder(orders: Record<string, number>): Promise<{ status: string }> {
    return apiRequest<{ status: string }>("/rooms/order", {
      method: "PUT",
      body: JSON.stringify({ orders }),
    })
  },

  // Health check
  async healthCheck(): Promise<{
    status: string
    service: string
    version: string
  }> {
    return apiRequest<{ status: string; service: string; version: string }>("/health")
  },

  // Get general application configuration
  async getConfig(): Promise<AppConfig> {
    return apiRequest<AppConfig>("/config")
  },

  // Third-party GIF search (the search itself runs in this client: the
  // providers forbid proxying their API). 404 when the server has no key.
  async getGifConfig(): Promise<GIFSearchConfig> {
    return apiRequest<GIFSearchConfig>("/chat/gif-config")
  },

  // Text channels (history over REST; writes go over the global WebSocket)
  async getTextMessages(roomId: string, cursor: TextHistoryCursor = {}): Promise<TextHistoryPage> {
    const params = new URLSearchParams()
    if (cursor.beforeSeq) params.set("before_seq", String(cursor.beforeSeq))
    if (cursor.afterSeq) params.set("after_seq", String(cursor.afterSeq))
    if (cursor.aroundSeq) params.set("around_seq", String(cursor.aroundSeq))
    if (cursor.limit) params.set("limit", String(cursor.limit))
    const query = params.toString()
    return apiRequest<TextHistoryPage>(
      `/rooms/${encodeURIComponent(roomId)}/messages${query ? `?${query}` : ""}`,
    )
  },

  async getTextMessageContext(messageId: string, n = 25): Promise<TextContextPage> {
    return apiRequest<TextContextPage>(`/messages/${encodeURIComponent(messageId)}/context?n=${n}`)
  },

  async getTextUnread(): Promise<TextUnreadResponse> {
    return apiRequest<TextUnreadResponse>("/chat/unread")
  },

  // Direct messages: rooms of type "dm" only their two members can see.
  async getDirectMessages(): Promise<DirectMessagesResponse> {
    const res = await apiRequest<DirectMessagesResponse>("/dms")
    return { dms: res.dms ?? [], blocked: res.blocked ?? [] }
  },

  /** Returns the DM with a user, creating it on first use. */
  async openDirectMessage(userId: string): Promise<DirectMessageOpenResponse> {
    return apiRequest<DirectMessageOpenResponse>("/dms", {
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    })
  },

  /** Blocks (or unblocks) direct messages with a user. Returns who the caller blocks. */
  async setUserBlocked(userId: string, blocked: boolean): Promise<{ blocked: string[] }> {
    const res = await apiRequest<{ blocked: string[] | null }>(
      `/users/${encodeURIComponent(userId)}/block`,
      { method: blocked ? "PUT" : "DELETE" },
    )
    return { blocked: res.blocked ?? [] }
  },

  async getTextPins(roomId: string): Promise<TextPinsResponse> {
    return apiRequest<TextPinsResponse>(`/rooms/${encodeURIComponent(roomId)}/pins`)
  },

  async searchTextMessages(
    q: string,
    opts: { sort?: TextSearchSort; offset?: number; limit?: number; signal?: AbortSignal } = {},
  ): Promise<TextSearchResponse> {
    const params = new URLSearchParams({ q, tz: Intl.DateTimeFormat().resolvedOptions().timeZone })
    if (opts.sort) params.set("sort", opts.sort)
    if (opts.offset) params.set("offset", String(opts.offset))
    if (opts.limit) params.set("limit", String(opts.limit))
    return apiRequest<TextSearchResponse>(`/chat/search?${params}`, { signal: opts.signal })
  },

  async setTextNotify(
    roomId: string,
    mode: TextNotifyMode,
    muteDuration?: TextMuteDuration,
  ): Promise<TextNotifySetting> {
    return apiRequest<TextNotifySetting>(`/rooms/${encodeURIComponent(roomId)}/notify`, {
      method: "PUT",
      body: JSON.stringify(mode === "muted" ? { mode, mute_duration: muteDuration } : { mode }),
    })
  },

  // --- Text channel attachments (docs/specs/CHAT_SYSTEM.md §7.12) ---

  /** Presigned URLs for files (img/video cannot send the auth header). */
  async getAttachmentUrls(
    items: { id: string; variant: AttachmentVariant }[],
  ): Promise<AttachmentUrlsResponse> {
    return apiRequest<AttachmentUrlsResponse>("/attachments/urls", {
      method: "POST",
      body: JSON.stringify({ items }),
    })
  },

  /**
   * The original file's bytes, read same-origin. Copying an image to the
   * clipboard needs the bytes in JavaScript, and the presigned URL is
   * cross-origin without CORS headers, so the backend serves them here.
   */
  async getAttachmentFile(id: string): Promise<Blob> {
    const load = () => {
      const token = getAuthToken()
      const client = clientId()
      return fetch(`${API_BASE}/attachments/${encodeURIComponent(id)}/file`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(client ? { [CLIENT_HEADER]: client } : {}),
        },
        signal: withTimeout(undefined, REQUEST_TIMEOUT_MS),
      })
    }
    let response = await load()
    if (response.status === 401 && !isTokenExpired() && (await refreshAuthToken())) {
      response = await load()
    }
    if (response.status === 401) notifySessionExpired()
    if (!response.ok) {
      const errorText = await response.text()
      throw apiError(errorText || `Download failed (${response.status})`, response.status)
    }
    return await response.blob()
  },

  async setAttachmentProtected(id: string, isProtected: boolean): Promise<TextAttachment> {
    const res = await apiRequest<{ attachment: TextAttachment }>(
      `/attachments/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify({ protected: isProtected }) },
    )
    return res.attachment
  },

  async getAttachmentContent(id: string, query?: string): Promise<AttachmentContent> {
    const qs = query ? `?q=${encodeURIComponent(query)}` : ""
    return apiRequest<AttachmentContent>(`/attachments/${encodeURIComponent(id)}/content${qs}`)
  },

  async retryAttachmentContent(id: string): Promise<void> {
    await apiRequest<void>(`/attachments/${encodeURIComponent(id)}/content/retry`, {
      method: "POST",
    })
  },

  async deleteAttachment(id: string): Promise<void> {
    await apiRequest<void>(`/attachments/${encodeURIComponent(id)}`, { method: "DELETE" })
  },

  async listMyAttachments(query: MyAttachmentsQuery = {}): Promise<MyAttachmentsPage> {
    const params = new URLSearchParams()
    if (query.kind) params.set("kind", query.kind)
    if (query.roomId) params.set("room_id", query.roomId)
    if (query.sort) params.set("sort", query.sort)
    if (query.q) params.set("q", query.q)
    if (query.protectedOnly) params.set("protected", "1")
    if (query.cursor) params.set("cursor", query.cursor)
    if (query.limit) params.set("limit", String(query.limit))
    const qs = params.toString()
    return apiRequest<MyAttachmentsPage>(`/me/attachments${qs ? `?${qs}` : ""}`)
  },

  async getMyAttachmentUsage(): Promise<AttachmentUsage> {
    return apiRequest<AttachmentUsage>("/me/attachments/usage")
  },

  async bulkMyAttachments(
    ids: string[],
    action: AttachmentBulkAction,
  ): Promise<AttachmentBulkResponse> {
    return apiRequest<AttachmentBulkResponse>("/me/attachments/bulk", {
      method: "POST",
      body: JSON.stringify({ ids, action }),
    })
  },

  // Get the latest desktop release (version + artifact URLs), resolved by
  // the backend from the update feed. Throws when unavailable; callers
  // should fall back to the bundled app version.
  async getLatestRelease(): Promise<LatestRelease> {
    return apiRequest<LatestRelease>("/releases/latest")
  },

  // Minimum app versions (super_admin only).
  async getClientVersions(): Promise<ClientVersions> {
    return apiRequest<ClientVersions>("/admin/client-versions")
  },

  async updateClientVersions(androidMinVersion: string): Promise<ClientVersions> {
    return apiRequest<ClientVersions>("/admin/client-versions", {
      method: "PUT",
      body: JSON.stringify({ android_min_version: androidMinVersion }),
    })
  },

  async getOutboundProxy(): Promise<OutboundProxy> {
    return apiRequest<OutboundProxy>("/admin/outbound-proxy")
  },

  async updateOutboundProxy(proxyUrl: string): Promise<OutboundProxy> {
    return apiRequest<OutboundProxy>("/admin/outbound-proxy", {
      method: "PUT",
      body: JSON.stringify({ proxy_url: proxyUrl }),
    })
  },

  /** Fetches url through proxyUrl (unsaved; "" = direct) on the server. */
  async testOutboundProxy(proxyUrl: string, url: string): Promise<OutboundProxyTestResult> {
    return apiRequest<OutboundProxyTestResult>("/admin/outbound-proxy/test", {
      method: "POST",
      body: JSON.stringify({ proxy_url: proxyUrl, url }),
    })
  },

  /** The server owner's text on the last slide of Orbital Wrapped (super_admin only). */
  async getWrappedMessage(): Promise<{ message: string }> {
    return apiRequest<{ message: string }>("/admin/wrapped-message")
  },

  /** An empty message removes it. */
  async updateWrappedMessage(message: string): Promise<{ message: string }> {
    return apiRequest<{ message: string }>("/admin/wrapped-message", {
      method: "PUT",
      body: JSON.stringify({ message }),
    })
  },

  /** Sent-mail log, newest first (super_admin only). */
  async getEmailLog(before?: number): Promise<EmailLogResponse> {
    const query = before ? `?before=${before}` : ""
    return apiRequest<EmailLogResponse>(`/admin/emails${query}`)
  },

  /** Sends a test email synchronously and reports the SMTP error. */
  async sendTestEmail(to: string): Promise<TestEmailResult> {
    return apiRequest<TestEmailResult>("/admin/emails/test", {
      method: "POST",
      body: JSON.stringify({ to }),
    })
  },

  /** Dev only: a test push to each of my browsers, with each push service's reply. */
  async testWebPush(): Promise<WebPushTestResult[]> {
    const res = await apiRequest<{ results: WebPushTestResult[] }>("/push/test", {
      method: "POST",
    })
    return res.results
  },

  // Category management
  async getCategories(): Promise<Category[]> {
    return apiRequest<Category[]>("/categories")
  },

  async createCategory(data: CreateCategoryData): Promise<Category> {
    return apiRequest<Category>("/categories", {
      method: "POST",
      body: JSON.stringify(data),
    })
  },

  async renameCategory(categoryId: string, data: RenameCategoryData): Promise<Category> {
    return apiRequest<Category>(`/categories/${categoryId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    })
  },

  async deleteCategory(categoryId: string, data: DeleteCategoryData): Promise<{ status: string }> {
    return apiRequest<{ status: string }>(`/categories/${categoryId}`, {
      method: "DELETE",
      body: JSON.stringify(data),
    })
  },

  // Update category order for drag-and-drop
  async updateCategoryOrder(orders: Record<string, number>): Promise<{ status: string }> {
    return apiRequest<{ status: string }>("/categories/reorder", {
      method: "PUT",
      body: JSON.stringify({ orders }),
    })
  },

  // Get TURN server configuration for WebRTC
  async getTurnConfig(userId?: string): Promise<TURNConfigResponse> {
    const endpoint = userId ? `/turn-config?user_id=${userId}` : "/turn-config"
    return apiRequest<TURNConfigResponse>(endpoint)
  },

  // Auth API calls
  /**
   * OAuth URL for flows that finish outside the page: the desktop app
   * (loopback redirect) and the Android app (deep link + one-time code, which
   * needs the app's S256 `codeChallenge`).
   */
  async getOAuthUrl(
    provider: "discord" | "google",
    client: "electron" | "android" | "android-dev",
    codeChallenge?: string,
  ): Promise<{ url: string; state: string }> {
    const params = new URLSearchParams({ client })
    if (codeChallenge) params.set("code_challenge", codeChallenge)
    return apiRequest<{ url: string; state: string }>(`/auth/${provider}/url?${params}`)
  },

  /** Redeems the one-time code from the Android OAuth deep link for a session. */
  async exchangeAppLoginCode(
    code: string,
    state: string,
    codeVerifier: string,
  ): Promise<AuthResponse> {
    return apiRequest<AuthResponse>("/auth/exchange", {
      method: "POST",
      headers: { "Cache-Control": "no-store" },
      body: JSON.stringify({ code, state, code_verifier: codeVerifier }),
    })
  },

  async initiateOAuthLogin(provider: "discord" | "google"): Promise<void> {
    if (isElectron()) {
      const { url, state } = await this.getOAuthUrl(provider, "electron")
      await oauthAuthenticate(state)
      await openExternal(url)
    } else if (isCapacitor()) {
      // Dynamic import: oauthApp imports this module.
      const { startAppOAuth } = await import("./oauthApp")
      await startAppOAuth(provider)
    } else {
      window.location.href = `${API_BASE}/auth/${provider}/login`
    }
  },

  initiateDiscordLogin(): void {
    void this.initiateOAuthLogin("discord")
  },

  initiateGoogleLogin(): void {
    void this.initiateOAuthLogin("google")
  },

  async guestLogin(acceptedTerms: boolean): Promise<AuthResponse> {
    const response = await apiRequest<AuthResponse>("/auth/guest", {
      method: "POST",
      body: JSON.stringify({ accepted_terms: acceptedTerms }),
    })
    // Store token
    setAuthToken(response.token)
    setTokenExpiry(response.expires_at)
    return response
  },

  async register(
    email: string,
    nickname: string,
    password: string,
    acceptedTerms: boolean,
  ): Promise<AuthResponse> {
    // Backend expects snake_case (per AGENTS.md convention)
    const request: RegisterRequest = {
      email,
      nickname,
      password,
      accepted_terms: acceptedTerms,
    }
    const response = await apiRequest<LoginResponse>("/auth/register", {
      method: "POST",
      body: JSON.stringify(request),
    })
    // Store token
    setAuthToken(response.token)
    setTokenExpiry(response.expires_at)
    return response
  },

  async loginPassword(login: string, password: string): Promise<AuthResponse> {
    // Backend expects snake_case (per AGENTS.md convention)
    const request: LoginRequest = {
      login,
      password,
    }
    const response = await apiRequest<LoginResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify(request),
    })
    // Store token
    setAuthToken(response.token)
    setTokenExpiry(response.expires_at)
    return response
  },

  // Slide the current session forward with a fresh token (see RefreshToken
  // backend handler). Callers should ensure the current token is not expired.
  async refreshToken(): Promise<AuthResponse> {
    const response = await apiRequest<AuthResponse>("/auth/refresh", {
      method: "POST",
    })
    setAuthToken(response.token)
    setTokenExpiry(response.expires_at)
    return response
  },

  /**
   * Registers this device for text channel pushes: an FCM token (Android app)
   * or a browser push subscription (token = endpoint, with its keys).
   */
  async registerPushDevice(
    token: string,
    platform: "android" | "web",
    format: PushFormat,
    keys?: WebPushKeys,
  ): Promise<void> {
    await apiRequest<void>("/push/devices", {
      method: "POST",
      body: JSON.stringify({ token, platform, format, ...(keys ? { keys } : {}) }),
    })
  },

  async unregisterPushDevice(token: string): Promise<void> {
    await apiRequest<void>("/push/devices", {
      method: "DELETE",
      body: JSON.stringify({ token }),
    })
  },

  /** The signed-in devices of the current user (Settings → Security). */
  async listSessions(): Promise<AuthSessionInfo[]> {
    return apiRequest<AuthSessionInfo[]>("/auth/sessions")
  },

  /** Signs out one of the user's other devices. */
  async revokeSession(id: string): Promise<void> {
    await apiRequest<void>(`/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" })
  },

  /** Signs out every device of the user except this one. */
  async revokeOtherSessions(): Promise<{ revoked: number }> {
    return apiRequest<{ revoked: number }>("/auth/sessions/revoke-others", { method: "POST" })
  },

  /**
   * Deletes the caller's account. Password accounts confirm with the
   * password, every other kind with the current nickname (403 on mismatch).
   */
  async deleteAccount(confirm: { password?: string; nickname?: string }): Promise<void> {
    await apiRequest<void>("/auth/account", {
      method: "DELETE",
      body: JSON.stringify({ password: confirm.password ?? "", nickname: confirm.nickname ?? "" }),
    })
  },

  async logout(): Promise<{ status: string; message: string }> {
    const response = await apiRequest<{ status: string; message: string }>("/auth/logout", {
      method: "POST",
    })
    // Clear token
    clearAuthToken()
    return response
  },

  // QR device linking. The new device has no session yet, so challenge
  // creation and claiming bypass the authenticated apiRequest wrapper: no
  // Authorization header, no refresh attempts, no session-expired flow.
  async createQRChallenge(req: QRChallengeCreateRequest): Promise<QRChallengeCreated> {
    const response = await fetch(`${API_BASE}/auth/qr/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      body: JSON.stringify(req),
    })
    if (!response.ok) {
      throw apiError((await response.text()) || "Could not start device linking", response.status)
    }
    return (await response.json()) as QRChallengeCreated
  },

  // Polls a challenge: 202 means "not approved yet", 200 carries the sealed
  // payload exactly once, 404/410 end the wait.
  async claimQRChallenge(challengeId: string): Promise<QRClaimResult> {
    const response = await fetch(`${API_BASE}/auth/qr/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      body: JSON.stringify({ challenge_id: challengeId }),
    })
    if (response.status === 202) {
      return { status: "pending" }
    }
    if (!response.ok) {
      throw apiError((await response.text()) || "Device linking failed", response.status)
    }
    return (await response.json()) as QRClaimResult
  },

  async getQRChallenge(challengeId: string): Promise<QRChallengeView> {
    return apiRequest<QRChallengeView>(`/auth/qr/challenge/${encodeURIComponent(challengeId)}`)
  },

  async approveQRChallenge(challengeId: string, publicKey: string): Promise<{ status: string }> {
    // Backend expects snake_case (per AGENTS.md convention)
    return apiRequest<{ status: string }>("/auth/qr/approve", {
      method: "POST",
      body: JSON.stringify({ challenge_id: challengeId, public_key: publicKey }),
    })
  },

  async getCurrentUser(): Promise<User> {
    return apiRequest<User>("/auth/me")
  },

  // Records that the signed-in user accepted the Terms of Service and
  // Privacy Policy; returns the updated user.
  async acceptTerms(): Promise<User> {
    return apiRequest<User>("/auth/accept-terms", { method: "POST" })
  },

  /** Redeems a verification link (no sign-in needed). */
  async verifyEmail(token: string): Promise<void> {
    await apiRequest<{ verified: boolean }>("/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token }),
    })
  },

  /** Mails a new verification link to the signed-in user. */
  async resendVerificationEmail(): Promise<void> {
    await apiRequest<void>("/auth/verify-email/resend", { method: "POST" })
  },

  /** Always resolves the same way, whether or not the email has an account. */
  async requestPasswordReset(email: string): Promise<void> {
    await apiRequest<{ ok: boolean }>("/auth/password/forgot", {
      method: "POST",
      body: JSON.stringify({ email }),
    })
  },

  /** Sets a new password from a reset link and signs in on this device. */
  async resetPassword(token: string, password: string): Promise<AuthResponse> {
    const response = await apiRequest<LoginResponse>("/auth/password/reset", {
      method: "POST",
      body: JSON.stringify({ token, password }),
    })
    setAuthToken(response.token)
    setTokenExpiry(response.expires_at)
    return response
  },

  /** Changes the password; every other device is signed out. */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await apiRequest<void>("/auth/password/change", {
      method: "POST",
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    })
  },

  /**
   * Starts an email change. pending: a confirm link went to the new address and
   * nothing changed yet; otherwise (email off) the address changed at once.
   */
  async requestEmailChange(newEmail: string, password: string): Promise<EmailChangeResult> {
    return apiRequest<EmailChangeResult>("/auth/email/change", {
      method: "POST",
      body: JSON.stringify({ new_email: newEmail, password }),
    })
  },

  /** Redeems the confirm link sent to the new address (no sign-in needed). */
  async confirmEmailChange(token: string): Promise<EmailConfirmResult> {
    return apiRequest<EmailConfirmResult>("/auth/email/confirm", {
      method: "POST",
      body: JSON.stringify({ token }),
    })
  },

  /**
   * Redeems the "this wasn't me" link sent to the old address: restores it, sets
   * a new password, signs out everywhere and signs in on this device.
   */
  async restoreEmail(token: string, password: string): Promise<AuthResponse> {
    const response = await apiRequest<LoginResponse>("/auth/email/restore", {
      method: "POST",
      body: JSON.stringify({ token, password }),
    })
    setAuthToken(response.token)
    setTokenExpiry(response.expires_at)
    return response
  },

  async getAuthStatus(): Promise<AuthStatus> {
    return apiRequest<AuthStatus>("/auth/status")
  },

  // Admin API calls
  async getUsers(): Promise<User[]> {
    return apiRequest<User[]>("/admin/users")
  },

  async getUserRole(userId: string): Promise<{ role: string }> {
    return apiRequest<{ role: string }>(`/admin/users/${userId}/role`)
  },

  // RBAC: permissions, roles, assignments and overwrites
  /** IDs of the users who can see a room (404 unless the caller can see it). */
  async getRoomViewers(roomId: string): Promise<{ user_ids: string[] }> {
    return apiRequest<{ user_ids: string[] }>(`/rooms/${encodeURIComponent(roomId)}/viewers`)
  },

  async getMyPermissions(): Promise<MyPermissions> {
    return apiRequest<MyPermissions>("/me/permissions")
  },

  async getRoles(): Promise<RolesResponse> {
    return apiRequest<RolesResponse>("/roles")
  },

  /** Picks which of my roles colors my nickname; null = automatic (highest). */
  async setMyColorRole(roleId: string | null): Promise<{ role_id: string }> {
    return apiRequest<{ role_id: string }>("/me/color-role", {
      method: "PUT",
      body: JSON.stringify({ role_id: roleId ?? "" }),
    })
  },

  async createRole(data: { name: string; color?: string; permissions?: number }): Promise<Role> {
    return apiRequest<Role>("/roles", { method: "POST", body: JSON.stringify(data) })
  },

  async updateRole(
    roleId: string,
    data: { name?: string; color?: string; permissions?: number; denyPermissions?: number },
  ): Promise<Role> {
    const body: Record<string, unknown> = {}
    if (data.name !== undefined) body.name = data.name
    if (data.color !== undefined) body.color = data.color
    if (data.permissions !== undefined) body.permissions = data.permissions
    if (data.denyPermissions !== undefined) body.deny_permissions = data.denyPermissions
    return apiRequest<Role>(`/roles/${roleId}`, { method: "PUT", body: JSON.stringify(body) })
  },

  async deleteRole(roleId: string): Promise<{ status: string }> {
    return apiRequest<{ status: string }>(`/roles/${roleId}`, { method: "DELETE" })
  },

  async reorderRoles(positions: Record<string, number>): Promise<{ status: string }> {
    return apiRequest<{ status: string }>("/roles/order", {
      method: "PUT",
      body: JSON.stringify({ positions }),
    })
  },

  async setUserRoles(
    userId: string,
    roleIds: string[],
  ): Promise<{ user_id: string; role_ids: string[] }> {
    return apiRequest<{ user_id: string; role_ids: string[] }>(`/users/${userId}/roles`, {
      method: "PUT",
      body: JSON.stringify({ role_ids: roleIds }),
    })
  },

  async getOverwrites(
    targetType: OverwriteTargetType,
    targetId: string,
  ): Promise<PermissionOverwrite[]> {
    const prefix = targetType === "room" ? "rooms" : "categories"
    return apiRequest<PermissionOverwrite[]>(`/${prefix}/${targetId}/overwrites`)
  },

  async setOverwrite(
    targetType: OverwriteTargetType,
    targetId: string,
    subjectType: OverwriteSubjectType,
    subjectId: string,
    allow: number,
    deny: number,
  ): Promise<PermissionOverwrite> {
    const prefix = targetType === "room" ? "rooms" : "categories"
    return apiRequest<PermissionOverwrite>(
      `/${prefix}/${targetId}/overwrites/${subjectType}/${subjectId}`,
      { method: "PUT", body: JSON.stringify({ allow, deny }) },
    )
  },

  async deleteOverwrite(
    targetType: OverwriteTargetType,
    targetId: string,
    subjectType: OverwriteSubjectType,
    subjectId: string,
  ): Promise<{ status: string }> {
    const prefix = targetType === "room" ? "rooms" : "categories"
    return apiRequest<{ status: string }>(
      `/${prefix}/${targetId}/overwrites/${subjectType}/${subjectId}`,
      { method: "DELETE" },
    )
  },

  async setRoomPermissionsSynced(
    roomId: string,
    permissionsSynced: boolean,
  ): Promise<{ status: string }> {
    return apiRequest<{ status: string }>(`/rooms/${roomId}/permissions_synced`, {
      method: "PUT",
      body: JSON.stringify({ permissions_synced: permissionsSynced }),
    })
  },

  async deleteUser(userId: string): Promise<{ status: string; message: string }> {
    return apiRequest<{ status: string; message: string }>(`/admin/users/${userId}`, {
      method: "DELETE",
    })
  },

  async deleteAllGuests(): Promise<{ status: string; message: string; deleted_count: number }> {
    return apiRequest<{ status: string; message: string; deleted_count: number }>(
      `/admin/users/guests`,
      {
        method: "DELETE",
      },
    )
  },

  // Get all users (public information only)
  async getAllUsers(): Promise<PublicUser[]> {
    return apiRequest<PublicUser[]>("/users")
  },

  // Avatar upload
  async uploadAvatar(file: File): Promise<{ avatar_url: string }> {
    const formData = new FormData()
    formData.append("avatar", file)

    const token = getAuthToken()
    const response = await fetch(`${API_BASE}/users/me/avatar`, {
      method: "POST",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    })

    if (!response.ok) {
      if (response.status === 401) notifySessionExpired()
      const errorText = await response.text()
      throw new Error(`API Error: ${response.status} - ${errorText}`)
    }

    return response.json()
  },

  // Update sound pack preference
  async updateSoundPack(soundPack: string): Promise<{ sound_pack: string }> {
    const token = getAuthToken()
    const response = await fetch(`${API_BASE}/users/me/sound-pack`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ sound_pack: soundPack }),
    })

    if (!response.ok) {
      if (response.status === 401) notifySessionExpired()
      const errorText = await response.text()
      throw new Error(`API Error: ${response.status} - ${errorText}`)
    }

    return response.json()
  },

  // Update custom status text + emoji ref (empty strings clear them)
  async updateCustomStatus(
    customStatus: string,
    customStatusEmoji: string,
  ): Promise<{ custom_status: string; custom_status_emoji: string }> {
    const token = getAuthToken()
    const response = await fetch(`${API_BASE}/users/me/custom-status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        custom_status: customStatus,
        custom_status_emoji: customStatusEmoji,
      }),
    })

    if (!response.ok) {
      if (response.status === 401) notifySessionExpired()
      const errorText = await response.text()
      throw new Error(`API Error: ${response.status} - ${errorText}`)
    }

    return response.json()
  },

  /** Replaces the current user's typing indicator phrases (empty list clears them). */
  async updateTypingPhrases(phrases: string[]): Promise<{ typing_phrases: string[] }> {
    return apiRequest<{ typing_phrases: string[] }>("/users/me/typing-phrases", {
      method: "PATCH",
      body: JSON.stringify({ typing_phrases: phrases }),
    })
  },

  // Private names for other users (only the caller sees them)
  async getUserAliases(): Promise<Record<string, string>> {
    const res = await apiRequest<{ aliases: Record<string, string> | null }>("/users/aliases")
    return res.aliases ?? {}
  },

  /** Saves a private name; an empty name removes it. Returns the stored name. */
  async setUserAlias(userId: string, name: string): Promise<{ user_id: string; name: string }> {
    return apiRequest<{ user_id: string; name: string }>(
      `/users/${encodeURIComponent(userId)}/alias`,
      { method: "PUT", body: JSON.stringify({ name }) },
    )
  },

  // LiveKit token generation
  async getLiveKitToken(roomId: string): Promise<LiveKitTokenResponse> {
    return apiRequest<LiveKitTokenResponse>("/livekit/token", {
      method: "POST",
      body: JSON.stringify({ room_id: roomId }),
    })
  },

  // Debug log API calls
  async sendLogs(
    userId: string,
    username: string,
    version: string,
    logs: string,
    systemInfo?: string,
  ): Promise<{ status: string; message: string; log_id: number }> {
    return apiRequest<{ status: string; message: string; log_id: number }>("/logs", {
      method: "POST",
      body: JSON.stringify({
        user_id: userId,
        username: username,
        version: version,
        logs: logs,
        system_info: systemInfo ?? "",
      }),
    })
  },

  async getLogs(): Promise<DebugLog[]> {
    return apiRequest<DebugLog[]>("/admin/logs")
  },

  async getLog(logId: number): Promise<{ log: DebugLog; content: string }> {
    return apiRequest<{ log: DebugLog; content: string }>(`/admin/logs/${logId}`)
  },

  async deleteLog(logId: number): Promise<{ status: string; message: string }> {
    return apiRequest<{ status: string; message: string }>(`/admin/logs/${logId}`, {
      method: "DELETE",
    })
  },

  // Audio file API calls
  async getAudioFiles(): Promise<AudioFile[]> {
    return apiRequest<AudioFile[]>("/audio")
  },

  async uploadAudio(
    file: File,
    displayName: string,
  ): Promise<{ id: string; display_name: string; audio_url: string }> {
    const formData = new FormData()
    formData.append("audio", file)
    formData.append("display_name", displayName)

    const token = getAuthToken()
    const response = await fetch(`${API_BASE}/audio/upload`, {
      method: "POST",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    })

    if (!response.ok) {
      if (response.status === 413) {
        throw new Error("File too large. Maximum size is 30MB.")
      }
      if (response.status === 401) notifySessionExpired()
      const errorText = await response.text()
      throw new Error(errorText || `Upload failed (${response.status})`)
    }

    return response.json()
  },

  async deleteAudio(id: string): Promise<void> {
    await apiRequest<void>(`/admin/audio/${id}`, {
      method: "DELETE",
    })
  },

  async renameAudio(id: string, displayName: string): Promise<void> {
    await apiRequest<void>(`/admin/audio/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ display_name: displayName }),
    })
  },

  getAudioUrl(id: string): string {
    return `${API_BASE}/audio/${id}`
  },

  // Soundboard API calls
  async getSoundboardSounds(): Promise<SoundboardSound[]> {
    return apiRequest<SoundboardSound[]>("/soundboard")
  },

  async uploadSoundboardSound(input: {
    file: File
    name: string
    emoji: string
    aliases: string[]
  }): Promise<SoundboardSound> {
    const form = new FormData()
    form.append("audio", input.file)
    form.append("name", input.name)
    form.append("emoji", input.emoji)
    form.append("aliases", JSON.stringify(input.aliases))
    return apiRequest<SoundboardSound>("/soundboard", { method: "POST", body: form })
  },

  async updateSoundboardSound(
    id: string,
    patch: { name?: string; emoji?: string; aliases?: string[] },
  ): Promise<SoundboardSound> {
    return apiRequest<SoundboardSound>(`/admin/soundboard/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    })
  },

  // Custom emoji API calls
  /** One page of the library in upload order, or of a search when `q` is set. */
  async getCustomEmojiPage(opts: {
    limit: number
    cursor?: string
    q?: string
  }): Promise<CustomEmojiPageDto> {
    const params = new URLSearchParams({ limit: String(opts.limit) })
    if (opts.cursor) params.set("cursor", opts.cursor)
    if (opts.q) params.set("q", opts.q)
    return apiRequest<CustomEmojiPageDto>(`/emojis?${params}`)
  },

  /** Batch lookup by id (at most 100); unknown ids are left out. */
  async getCustomEmojisByIds(ids: string[]): Promise<CustomEmojiLookupDto> {
    return apiRequest<CustomEmojiLookupDto>(
      `/emojis?${new URLSearchParams({ ids: ids.join(",") })}`,
    )
  },

  /** Batch lookup by :shortcode: (at most 100); unmatched ones are left out. */
  async getCustomEmojisByShortcodes(codes: string[]): Promise<CustomEmojiLookupDto> {
    return apiRequest<CustomEmojiLookupDto>(
      `/emojis?${new URLSearchParams({ shortcodes: codes.join(",") })}`,
    )
  },

  async uploadCustomEmoji(input: {
    file: File
    name: string
    aliases: string[]
  }): Promise<CustomEmojiDto> {
    const form = new FormData()
    form.append("image", input.file)
    form.append("name", input.name)
    form.append("aliases", JSON.stringify(input.aliases))
    return apiRequest<CustomEmojiDto>("/emojis", { method: "POST", body: form })
  },

  async updateCustomEmoji(
    id: string,
    patch: { name?: string; aliases?: string[] },
  ): Promise<CustomEmojiDto> {
    return apiRequest<CustomEmojiDto>(`/admin/emojis/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    })
  },

  async deleteCustomEmoji(id: string): Promise<void> {
    await apiRequest<{ status: string }>(`/admin/emojis/${id}`, { method: "DELETE" })
  },

  getCustomEmojiImageUrl(emoji: CustomEmojiDto): string {
    if (emoji.image_url.startsWith("/api/")) {
      return `${API_BASE}${emoji.image_url.slice("/api".length)}`
    }
    return resolveUrl(emoji.image_url)
  },

  // Badge API calls (the library and assignments are readable by every
  // signed-in user; mutations require the super admin)
  async getBadges(): Promise<BadgeDto[]> {
    return apiRequest<BadgeDto[]>("/badges")
  },

  async getBadgeAssignments(): Promise<BadgeAssignmentsDto> {
    return apiRequest<BadgeAssignmentsDto>("/badges/assignments")
  },

  async uploadBadge(input: { file: File; name: string; description: string }): Promise<BadgeDto> {
    const form = new FormData()
    form.append("image", input.file)
    form.append("name", input.name)
    form.append("description", input.description)
    return apiRequest<BadgeDto>("/admin/badges", { method: "POST", body: form })
  },

  async updateBadge(id: string, patch: { name?: string; description?: string }): Promise<BadgeDto> {
    return apiRequest<BadgeDto>(`/admin/badges/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    })
  },

  async replaceBadgeImage(id: string, file: File): Promise<BadgeDto> {
    const form = new FormData()
    form.append("image", file)
    return apiRequest<BadgeDto>(`/admin/badges/${id}/image`, { method: "PUT", body: form })
  },

  async deleteBadge(id: string): Promise<void> {
    await apiRequest<{ status: string }>(`/admin/badges/${id}`, { method: "DELETE" })
  },

  /** Replaces one user's whole badge set (super admin only). */
  async setUserBadges(
    userId: string,
    badgeIds: string[],
  ): Promise<{ user_id: string; badges: UserBadgeDto[] }> {
    return apiRequest<{ user_id: string; badges: UserBadgeDto[] }>(
      `/admin/users/${userId}/badges`,
      {
        method: "PUT",
        body: JSON.stringify({ badge_ids: badgeIds }),
      },
    )
  },

  getBadgeImageUrl(badge: BadgeDto): string {
    if (badge.image_url.startsWith("/api/")) {
      return `${API_BASE}${badge.image_url.slice("/api".length)}`
    }
    return resolveUrl(badge.image_url)
  },

  /** Pins one of the caller's badges next to their nickname ("" = newest award). */
  async setDisplayedBadge(
    badgeId: string | null,
  ): Promise<{ user_id: string; badges: UserBadgeDto[] }> {
    return apiRequest<{ user_id: string; badges: UserBadgeDto[] }>("/users/me/displayed-badge", {
      method: "PUT",
      body: JSON.stringify({ badge_id: badgeId ?? "" }),
    })
  },

  async deleteSoundboardSound(id: string): Promise<void> {
    await apiRequest<{ status: string }>(`/admin/soundboard/${id}`, { method: "DELETE" })
  },

  async replaceSoundboardAudio(id: string, file: File): Promise<SoundboardSound> {
    const form = new FormData()
    form.append("audio", file)
    return apiRequest<SoundboardSound>(`/admin/soundboard/${id}/audio`, {
      method: "PUT",
      body: form,
    })
  },

  // audio_url from the backend is "/api/...?v=<version>": resolve it against
  // API_BASE so it also works in Electron and with a non-default backend
  // origin. The version changes when the audio is replaced (it is cached as
  // immutable).
  getSoundboardAudioUrl(sound: SoundboardSound): string {
    if (sound.audio_url?.startsWith("/api/")) {
      return `${API_BASE}${sound.audio_url.slice("/api".length)}`
    }
    return `${API_BASE}/soundboard/${sound.id}/audio`
  },

  // ===== Remote Stats Collection API (super_admin only) =====
  async enableRoomStats(roomId: string): Promise<{ status: string; message: string }> {
    return apiRequest<{ status: string; message: string }>(`/admin/stats/rooms/${roomId}/enable`, {
      method: "POST",
    })
  },

  async disableRoomStats(roomId: string): Promise<{ status: string; message: string }> {
    return apiRequest<{ status: string; message: string }>(`/admin/stats/rooms/${roomId}/disable`, {
      method: "POST",
    })
  },

  async subscribeRoomStats(roomId: string): Promise<{ status: string; message: string }> {
    return apiRequest<{ status: string; message: string }>(
      `/admin/stats/rooms/${roomId}/subscribe`,
      {
        method: "POST",
      },
    )
  },

  async unsubscribeRoomStats(roomId: string): Promise<{ status: string; message: string }> {
    return apiRequest<{ status: string; message: string }>(
      `/admin/stats/rooms/${roomId}/unsubscribe`,
      {
        method: "POST",
      },
    )
  },

  async getStatsStatus(): Promise<StatsStatus[]> {
    return apiRequest<StatsStatus[]>("/admin/stats/status")
  },

  // ===== Usage Analytics API (super_admin only) =====
  async getAnalyticsReport(): Promise<AnalyticsReport> {
    return apiRequest<AnalyticsReport>("/admin/analytics/report")
  },

  // ===== Search indexing of attachments (super_admin only) =====
  async getExtractionStatus(): Promise<ExtractionStatus> {
    return apiRequest<ExtractionStatus>("/admin/attachments/extraction")
  },

  async retryFailedExtractions(): Promise<{ requeued: number }> {
    return apiRequest<{ requeued: number }>("/admin/attachments/extraction/retry-failed", {
      method: "POST",
    })
  },

  // ===== Security self-check API (super_admin only) =====
  async getSecuritySelfCheck(): Promise<SecuritySelfCheckReport> {
    return apiRequest<SecuritySelfCheckReport>("/admin/self-check")
  },

  // ===== Themes (docs/specs/THEMES.md "Sharing") =====
  async getThemeGallery(
    params: { q?: string; sort?: "popular" | "new"; offset?: number } = {},
  ): Promise<ServerTheme[]> {
    const qs = new URLSearchParams()
    if (params.q) qs.set("q", params.q)
    if (params.sort) qs.set("sort", params.sort)
    if (params.offset) qs.set("offset", String(params.offset))
    const res = await apiRequest<{ themes: ServerTheme[] }>(`/themes?${qs.toString()}`)
    return res.themes
  },

  async getTheme(id: string): Promise<ServerTheme> {
    return apiRequest<ServerTheme>(`/themes/${encodeURIComponent(id)}`)
  },

  async getMyThemes(): Promise<ServerTheme[]> {
    return (await apiRequest<{ themes: ServerTheme[] }>("/themes/mine")).themes
  },

  /** New theme (no id) or a new version of yours; both wait for review. */
  async submitTheme(definition: ThemeDefinition, id?: string): Promise<ServerTheme> {
    return apiRequest<ServerTheme>(id ? `/themes/${encodeURIComponent(id)}` : "/themes", {
      method: id ? "PUT" : "POST",
      body: JSON.stringify({ definition }),
    })
  },

  async deleteTheme(id: string): Promise<void> {
    await apiRequest<void>(`/themes/${encodeURIComponent(id)}`, { method: "DELETE" })
  },

  async installTheme(id: string): Promise<void> {
    await apiRequest<void>(`/themes/${encodeURIComponent(id)}/install`, { method: "POST" })
  },

  async uploadThemeImage(file: File): Promise<ThemeAssetDto> {
    const form = new FormData()
    form.append("image", file)
    return apiRequest<ThemeAssetDto>("/themes/assets", { method: "POST", body: form })
  },

  /** Copies an image from an https URL into your theme images. */
  async importThemeImage(url: string): Promise<ThemeAssetDto> {
    return apiRequest<ThemeAssetDto>("/themes/assets/import", {
      method: "POST",
      body: JSON.stringify({ url }),
    })
  },

  // Review (super_admin only)
  async getPendingThemes(): Promise<ServerTheme[]> {
    return (await apiRequest<{ themes: ServerTheme[] }>("/admin/themes")).themes
  },

  async reviewTheme(
    id: string,
    action: "approve" | "deny" | "takedown",
    note = "",
  ): Promise<ServerTheme> {
    return apiRequest<ServerTheme>(`/admin/themes/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      body: JSON.stringify({ note }),
    })
  },

  // Bots: developer portal
  async listMyBots(): Promise<{ bots: Bot[]; transfers: Bot[] }> {
    return apiRequest<{ bots: Bot[]; transfers: Bot[] }>("/developers/bots")
  },

  /** The token in the result is shown once and never again. */
  async createBot(input: BotInput): Promise<BotWithToken> {
    return apiRequest<BotWithToken>("/developers/bots", {
      method: "POST",
      body: JSON.stringify(botInputBody(input)),
    })
  },

  async updateBot(id: string, input: BotInput): Promise<Bot> {
    return apiRequest<Bot>(`/developers/bots/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(botInputBody(input)),
    })
  },

  async deleteBot(id: string): Promise<void> {
    await apiRequest<void>(`/developers/bots/${encodeURIComponent(id)}`, { method: "DELETE" })
  },

  async regenerateBotToken(id: string): Promise<BotWithToken> {
    return apiRequest<BotWithToken>(`/developers/bots/${encodeURIComponent(id)}/token`, {
      method: "POST",
    })
  },

  async uploadBotAvatar(id: string, file: Blob): Promise<Bot> {
    const form = new FormData()
    form.append("avatar", file, "avatar.jpg")
    return apiRequest<Bot>(`/developers/bots/${encodeURIComponent(id)}/avatar`, {
      method: "POST",
      body: form,
    })
  },

  async offerBotTransfer(id: string, userId: string): Promise<Bot> {
    return apiRequest<Bot>(`/developers/bots/${encodeURIComponent(id)}/transfer`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    })
  },

  async cancelBotTransfer(id: string): Promise<Bot> {
    return apiRequest<Bot>(`/developers/bots/${encodeURIComponent(id)}/transfer`, {
      method: "DELETE",
    })
  },

  /** Accept (the bot becomes yours) or decline a transfer offered to you. */
  async answerBotTransfer(id: string, accept: boolean): Promise<Bot | undefined> {
    return apiRequest<Bot | undefined>(
      `/developers/transfers/${encodeURIComponent(id)}/${accept ? "accept" : "decline"}`,
      { method: "POST" },
    )
  },

  /** Bot slash commands the user may run in a channel (composer "/" list). */
  async getRoomBotCommands(roomId: string): Promise<AvailableBotCommand[]> {
    return (
      (await apiRequest<AvailableBotCommand[] | null>(
        `/rooms/${encodeURIComponent(roomId)}/bot-commands`,
      )) ?? []
    )
  },

  /** A listed bot's description and links, for its profile popover. */
  async getBotProfile(id: string): Promise<BotProfile> {
    return apiRequest<BotProfile>(`/bots/${encodeURIComponent(id)}/profile`)
  },

  // Bots: review (super_admin only)
  async listAllBots(): Promise<Bot[]> {
    return (await apiRequest<{ bots: Bot[] | null }>("/admin/bots")).bots ?? []
  },

  async reviewBot(
    id: string,
    action: "approve" | "reject" | "suspend" | "unsuspend" | "official" | "unofficial",
    review: BotReviewInput = {},
  ): Promise<Bot> {
    return apiRequest<Bot>(`/admin/bots/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      body: JSON.stringify(review),
    })
  },

  /** Sets an approved bot's permissions and intents directly. */
  async setBotAccess(id: string, review: BotReviewInput): Promise<Bot> {
    return apiRequest<Bot>(`/admin/bots/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(review),
    })
  },

  async adminDeleteBot(id: string): Promise<void> {
    await apiRequest<void>(`/admin/bots/${encodeURIComponent(id)}`, { method: "DELETE" })
  },
}

/** BotInput (camelCase) to the backend's snake_case body; unset fields stay out. */
export function botInputBody(input: BotInput): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  if (input.name !== undefined) body.name = input.name
  if (input.description !== undefined) body.description = input.description
  if (input.privacyUrl !== undefined) body.privacy_url = input.privacyUrl
  if (input.tosUrl !== undefined) body.tos_url = input.tosUrl
  if (input.permissions !== undefined) body.permissions = input.permissions
  if (input.intents !== undefined) body.intents = input.intents
  return body
}

/** A theme from the server (snake_case, as sent by service/themeservice.go). */
export interface ServerTheme {
  id: string
  owner_id: string
  name: string
  description: string
  version: number
  has_css: boolean
  base: "dark" | "light"
  /** "" | "pending" | "denied" */
  review: string
  review_note: string
  reviewed_at?: number
  installs: number
  created_at: number
  updated_at: number
  submitted_at: number
  /** The published version (gallery lists leave out its CSS). */
  definition?: ThemeDefinition
  /** The version waiting for review (owner and super admin only). */
  pending_definition?: ThemeDefinition
  /** Asset id → the external URL it was copied from (review only). */
  sources?: Record<string, string>
}

export interface ThemeAssetDto {
  id: string
  width: number
  height: number
  bytes: number
  source_url?: string
}

// Utility functions
export const generateUserId = (): string => {
  return Math.random().toString(36).substr(2, 12) + Date.now().toString(36)
}

export const generateNickname = (userId?: string): string => {
  if (userId) {
    return `User-${userId.substr(0, 6)}`
  }
  return `User-${Math.random().toString(36).substr(2, 6)}`
}
