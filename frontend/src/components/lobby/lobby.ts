import type { PublicUser, Room } from "@/types"

export interface LobbyRooms {
  /** Rooms with at least one participant, busiest first. */
  active: Room[]
  /** Empty rooms, by id (creation order). */
  idle: Room[]
}

function occupancy(room: Room): number {
  return room.users?.length ?? room.user_count ?? 0
}

// Room ids start with a creation timestamp (`20261110145113MiTbtB`), so a plain
// code-unit comparison is creation order. The server list order isn't stable
// across reloads, so never rely on it.
function byId(a: Room, b: Room): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function partitionRooms(rooms: readonly Room[]): LobbyRooms {
  const active: Room[] = []
  const idle: Room[] = []
  for (const room of rooms) {
    if (occupancy(room) > 0) active.push(room)
    else idle.push(room)
  }
  active.sort((a, b) => occupancy(b) - occupancy(a) || byId(a, b))
  idle.sort(byId)
  return { active, idle }
}

/** IDs of everyone currently connected to any room. */
export function inVoiceUserIds(rooms: readonly Room[]): Set<string> {
  const ids = new Set<string>()
  for (const room of rooms) {
    for (const user of room.users ?? []) ids.add(user.id)
  }
  return ids
}

/** Online users that are not in any room, excluding the current user and bots. */
export function onlineIdleUsers(
  users: readonly PublicUser[],
  inVoice: ReadonlySet<string>,
  selfId: string,
): PublicUser[] {
  return users.filter((u) => u.is_online && !u.is_bot && u.id !== selfId && !inVoice.has(u.id))
}
