// What to do with a document that came from another live-editing session
// (community posts, docs/specs/CHAT_SYSTEM.md §7.19). Its Yjs history can't
// be merged into the new session's document (the text would show twice), so
// the client starts from the new document and, at most, re-applies its own
// unsaved text as one plain edit when that is provably safe.

export type RejoinPlan = "adopt" | "carry" | "conflict"

export interface RejoinInput {
  /** Our old document, encoded as stored content. */
  ourContent: string
  /** The stored content our old document was known to include. */
  knownStored: string
  /** The stored content now (from the server). */
  serverContent: string
  /** The new session's document, encoded. */
  freshContent: string
}

/**
 * - adopt: we had nothing unsaved; just use the new document.
 * - carry: nothing changed anywhere since we left, so our text can be
 *   applied on top of the new document and saved.
 * - conflict: someone changed the post meanwhile; never save our stale text
 *   (offer it to copy instead).
 */
export function planRejoin(input: RejoinInput): RejoinPlan {
  if (input.ourContent === input.knownStored) return "adopt"
  if (input.serverContent === input.knownStored && input.freshContent === input.serverContent) {
    return "carry"
  }
  return "conflict"
}
