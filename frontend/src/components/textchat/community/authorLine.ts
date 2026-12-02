/** One piece of the author line: a name (with its user) or glue text. */
export interface AuthorPart {
  text: string
  userId?: string
}

/** Names shown before "and N others". */
const MAX_NAMED = 3

/** "alice", "alice and bob", "alice, bob and carol",
 * "alice, bob and 3 others" (like GitHub's co-authored commits). */
export function authorLine(ids: string[], name: (id: string) => string): AuthorPart[] {
  const user = (id: string): AuthorPart => ({ text: name(id), userId: id })
  if (ids.length <= 1) return ids.map(user)
  if (ids.length <= MAX_NAMED) {
    const head = ids.slice(0, -1)
    const out: AuthorPart[] = []
    head.forEach((id, i) => {
      if (i > 0) out.push({ text: ", " })
      out.push(user(id))
    })
    out.push({ text: " and " }, user(ids[ids.length - 1]))
    return out
  }
  const rest = ids.length - (MAX_NAMED - 1)
  return [user(ids[0]), { text: ", " }, user(ids[1]), { text: ` and ${rest} others` }]
}
