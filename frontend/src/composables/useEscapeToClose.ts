import { onScopeDispose, watch } from "vue"

/**
 * Escape closes an open menu, and only the menu: the key is consumed in the
 * capture phase, so the text channel, settings or dialog behind it don't
 * close too (they skip events that are `defaultPrevented`). The listener
 * exists only while `isOpen()` is true.
 */
export function useEscapeToClose(
  isOpen: () => boolean,
  close: () => void,
  target: EventTarget = document,
): void {
  function onKeydown(event: Event) {
    const e = event as KeyboardEvent
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return
    e.preventDefault()
    e.stopPropagation()
    close()
  }

  let listening = false
  function listen(on: boolean) {
    if (on === listening) return
    listening = on
    if (on) target.addEventListener("keydown", onKeydown, true)
    else target.removeEventListener("keydown", onKeydown, true)
  }

  watch(isOpen, (open) => listen(open), { immediate: true })
  onScopeDispose(() => listen(false))
}
