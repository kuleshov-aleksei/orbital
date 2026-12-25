// Client for /api/superadmin: everything that runs the instance. It is opened by
// the superadmin key, not by a signed-in user, so it doesn't go through
// apiRequest: a refused key must never refresh or end the user's session.
import type { Bot, BotReviewInput } from "@/types/bots"
import type {
  AnalyticsReport,
  BadgeAssignmentsDto,
  BadgeDto,
  DebugLog,
  RoomStatsMessage,
  SecuritySelfCheckReport,
  StatsStatus,
  User,
  UserBadgeDto,
} from "@/types"
import type { Role, RolesResponse } from "@/types/permissions"
import {
  API_BASE,
  REQUEST_TIMEOUT_MS,
  apiError,
  roleUpdateBody,
  withTimeout,
  type ClientVersions,
  type EmailLogResponse,
  type ExtractionStatus,
  type OutboundProxy,
  type OutboundProxyTestResult,
  type RoleUpdate,
  type TestEmailResult,
} from "./api"

/** An account as the superadmin sees it. */
export type InstanceUser = User & { is_bot?: boolean }

/** A voice room the stats page can collect from. */
export interface StatsRoom {
  id: string
  name: string
  user_count: number
}

// Kept for this browser tab only.
const KEY_STORAGE = "orbital_superadmin_key"

let onRefused: (() => void) | null = null

export const getSuperadminKey = (): string => sessionStorage.getItem(KEY_STORAGE) ?? ""

export function setSuperadminKey(key: string | null) {
  if (key) sessionStorage.setItem(KEY_STORAGE, key)
  else sessionStorage.removeItem(KEY_STORAGE)
}

/** Called when the server refuses the key (wrong, or replaced meanwhile). */
export function setOnSuperadminRefused(fn: (() => void) | null) {
  onRefused = fn
}

export async function superadminRequest<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const isMultipart = options.body instanceof FormData
  const response = await fetch(`${API_BASE}/superadmin${endpoint}`, {
    ...options,
    headers: {
      ...(isMultipart ? {} : { "Content-Type": "application/json" }),
      Authorization: `Superadmin ${getSuperadminKey()}`,
    },
    signal: isMultipart ? undefined : withTimeout(undefined, REQUEST_TIMEOUT_MS),
  })
  if (response.status === 401) {
    onRefused?.()
    throw apiError("The superadmin key was refused.", 401)
  }
  if (!response.ok) {
    const text = (await response.text()).trim()
    throw apiError(text || `Request failed (${response.status})`, response.status)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export const superadminApi = {
  /** Resolves when the stored key is right. */
  async checkKey(): Promise<void> {
    await superadminRequest<{ ok: boolean }>("/session")
  },

  async getRoles(): Promise<RolesResponse> {
    return superadminRequest<RolesResponse>("/roles")
  },

  async createRole(data: { name: string }): Promise<Role> {
    return superadminRequest<Role>("/roles", { method: "POST", body: JSON.stringify(data) })
  },

  async updateRole(roleId: string, data: RoleUpdate): Promise<Role> {
    return superadminRequest<Role>(`/roles/${encodeURIComponent(roleId)}`, {
      method: "PUT",
      body: JSON.stringify(roleUpdateBody(data)),
    })
  },

  async deleteRole(roleId: string): Promise<void> {
    await superadminRequest(`/roles/${encodeURIComponent(roleId)}`, { method: "DELETE" })
  },

  async reorderRoles(positions: Record<string, number>): Promise<void> {
    await superadminRequest("/roles/order", { method: "PUT", body: JSON.stringify({ positions }) })
  },

  async setUserRoles(userId: string, roleIds: string[]): Promise<void> {
    await superadminRequest(`/users/${encodeURIComponent(userId)}/roles`, {
      method: "PUT",
      body: JSON.stringify({ role_ids: roleIds }),
    })
  },

  async getBadges(): Promise<BadgeDto[]> {
    return superadminRequest<BadgeDto[]>("/badges")
  },

  async getBadgeAssignments(): Promise<BadgeAssignmentsDto> {
    return superadminRequest<BadgeAssignmentsDto>("/badges/assignments")
  },

  async getStatsRooms(): Promise<StatsRoom[]> {
    return superadminRequest<StatsRoom[]>("/stats/rooms")
  },

  /** Latest connection stats of a room's participants. */
  async getRoomStats(roomId: string): Promise<RoomStatsMessage> {
    return superadminRequest<RoomStatsMessage>(`/stats/rooms/${roomId}`)
  },

  async getClientVersions(): Promise<ClientVersions> {
    return superadminRequest<ClientVersions>("/client-versions")
  },

  async updateClientVersions(androidMinVersion: string): Promise<ClientVersions> {
    return superadminRequest<ClientVersions>("/client-versions", {
      method: "PUT",
      body: JSON.stringify({ android_min_version: androidMinVersion }),
    })
  },

  async getOutboundProxy(): Promise<OutboundProxy> {
    return superadminRequest<OutboundProxy>("/outbound-proxy")
  },

  async updateOutboundProxy(proxyUrl: string): Promise<OutboundProxy> {
    return superadminRequest<OutboundProxy>("/outbound-proxy", {
      method: "PUT",
      body: JSON.stringify({ proxy_url: proxyUrl }),
    })
  },

  /** Fetches url through proxyUrl (unsaved; "" = direct) on the server. */
  async testOutboundProxy(proxyUrl: string, url: string): Promise<OutboundProxyTestResult> {
    return superadminRequest<OutboundProxyTestResult>("/outbound-proxy/test", {
      method: "POST",
      body: JSON.stringify({ proxy_url: proxyUrl, url }),
    })
  },

  /** The text on the last slide of Orbital Wrapped. */
  async getWrappedMessage(): Promise<{ message: string }> {
    return superadminRequest<{ message: string }>("/wrapped-message")
  },

  /** An empty message removes it. */
  async updateWrappedMessage(message: string): Promise<{ message: string }> {
    return superadminRequest<{ message: string }>("/wrapped-message", {
      method: "PUT",
      body: JSON.stringify({ message }),
    })
  },

  /** Sent-mail log, newest first. */
  async getEmailLog(before?: number): Promise<EmailLogResponse> {
    const query = before ? `?before=${before}` : ""
    return superadminRequest<EmailLogResponse>(`/emails${query}`)
  },

  /** Sends a test email synchronously and reports the SMTP error. */
  async sendTestEmail(to: string): Promise<TestEmailResult> {
    return superadminRequest<TestEmailResult>("/emails/test", {
      method: "POST",
      body: JSON.stringify({ to }),
    })
  },

  async getUsers(): Promise<InstanceUser[]> {
    return superadminRequest<InstanceUser[]>("/users")
  },

  async deleteUser(userId: string): Promise<{ status: string; message: string }> {
    return superadminRequest<{ status: string; message: string }>(
      `/users/${encodeURIComponent(userId)}`,
      {
        method: "DELETE",
      },
    )
  },

  async deleteAllGuests(): Promise<{ status: string; message: string; deleted_count: number }> {
    return superadminRequest<{ status: string; message: string; deleted_count: number }>(
      `/users/guests`,
      {
        method: "DELETE",
      },
    )
  },

  async getLogs(): Promise<DebugLog[]> {
    return superadminRequest<DebugLog[]>("/logs")
  },

  async getLog(logId: number): Promise<{ log: DebugLog; content: string }> {
    return superadminRequest<{ log: DebugLog; content: string }>(`/logs/${logId}`)
  },

  async deleteLog(logId: number): Promise<{ status: string; message: string }> {
    return superadminRequest<{ status: string; message: string }>(`/logs/${logId}`, {
      method: "DELETE",
    })
  },

  async uploadBadge(input: { file: File; name: string; description: string }): Promise<BadgeDto> {
    const form = new FormData()
    form.append("image", input.file)
    form.append("name", input.name)
    form.append("description", input.description)
    return superadminRequest<BadgeDto>("/badges", { method: "POST", body: form })
  },

  async updateBadge(id: string, patch: { name?: string; description?: string }): Promise<BadgeDto> {
    return superadminRequest<BadgeDto>(`/badges/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    })
  },

  async replaceBadgeImage(id: string, file: File): Promise<BadgeDto> {
    const form = new FormData()
    form.append("image", file)
    return superadminRequest<BadgeDto>(`/badges/${id}/image`, { method: "PUT", body: form })
  },

  async deleteBadge(id: string): Promise<void> {
    await superadminRequest<{ status: string }>(`/badges/${id}`, { method: "DELETE" })
  },

  /** Replaces one user's whole badge set. */
  async setUserBadges(
    userId: string,
    badgeIds: string[],
  ): Promise<{ user_id: string; badges: UserBadgeDto[] }> {
    return superadminRequest<{ user_id: string; badges: UserBadgeDto[] }>(
      `/users/${encodeURIComponent(userId)}/badges`,
      {
        method: "PUT",
        body: JSON.stringify({ badge_ids: badgeIds }),
      },
    )
  },

  async enableRoomStats(roomId: string): Promise<{ status: string; message: string }> {
    return superadminRequest<{ status: string; message: string }>(`/stats/rooms/${roomId}/enable`, {
      method: "POST",
    })
  },

  async disableRoomStats(roomId: string): Promise<{ status: string; message: string }> {
    return superadminRequest<{ status: string; message: string }>(
      `/stats/rooms/${roomId}/disable`,
      {
        method: "POST",
      },
    )
  },

  async getStatsStatus(): Promise<StatsStatus[]> {
    return superadminRequest<StatsStatus[]>("/stats/status")
  },

  async getAnalyticsReport(): Promise<AnalyticsReport> {
    return superadminRequest<AnalyticsReport>("/analytics/report")
  },

  async getExtractionStatus(): Promise<ExtractionStatus> {
    return superadminRequest<ExtractionStatus>("/attachments/extraction")
  },

  async retryFailedExtractions(): Promise<{ requeued: number }> {
    return superadminRequest<{ requeued: number }>("/attachments/extraction/retry-failed", {
      method: "POST",
    })
  },

  async getSecuritySelfCheck(): Promise<SecuritySelfCheckReport> {
    return superadminRequest<SecuritySelfCheckReport>("/self-check")
  },

  async listAllBots(): Promise<Bot[]> {
    return (await superadminRequest<{ bots: Bot[] | null }>("/bots")).bots ?? []
  },

  async reviewBot(
    id: string,
    action: "approve" | "reject" | "suspend" | "unsuspend" | "official" | "unofficial",
    review: BotReviewInput = {},
  ): Promise<Bot> {
    return superadminRequest<Bot>(`/bots/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      body: JSON.stringify(review),
    })
  },

  /** Sets an approved bot's permissions and intents directly. */
  async setBotAccess(id: string, review: BotReviewInput): Promise<Bot> {
    return superadminRequest<Bot>(`/bots/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(review),
    })
  },

  async adminDeleteBot(id: string): Promise<void> {
    await superadminRequest<void>(`/bots/${encodeURIComponent(id)}`, { method: "DELETE" })
  },
}
