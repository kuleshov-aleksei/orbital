// Pure parts of the KWin keep-above helper (features/kwinKeepAbove.ts).
// No Electron imports so `node --test` can run them.

/** Whether this session can use the KWin script (KDE Plasma on Wayland). */
export function canUseKwinScript(isWayland: boolean, currentDesktop: string | undefined): boolean {
  if (!isWayland || !currentDesktop) return false
  return currentDesktop.split(":").some((name) => name.trim().toUpperCase() === "KDE")
}

/** JSON string literal with non-ASCII escaped, so the script file is plain ASCII. */
function asciiLiteral(value: string): string {
  return JSON.stringify(value).replace(
    /[\u0080-\uffff]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )
}

/**
 * A KWin script that keeps the window whose title contains `caption` above others
 * while the script is loaded. It watches windows as they appear and as their title
 * changes, so it doesn't matter when the window maps. Works with Plasma 6
 * (windowAdded/windowList) and Plasma 5 (clientAdded/clientList).
 *
 * Matched by title only: the process KWin sees for a window isn't always Electron's
 * main process. `pid` is just logged. Output goes to KWin's log (journalctl), tagged
 * "orbital-pip".
 */
export function keepAboveScript(pid: number, caption: string): string {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error(`invalid pid: ${pid}`)
  return `const PID = ${pid};
const CAPTION = ${asciiLiteral(caption)};
function watch(w) {
  const apply = () => {
    const title = String(w.caption || "");
    if (title.indexOf(CAPTION) === -1) return;
    w.keepAbove = true;
    console.info("orbital-pip: keepAbove on '" + title + "' pid " + w.pid + " (Orbital pid " + PID + "), now " + w.keepAbove);
  };
  apply();
  w.captionChanged.connect(apply);
}
const ws = workspace;
const list = ws.windowList ? ws.windowList() : ws.clientList();
console.info("orbital-pip: script started, " + list.length + " windows, looking for '" + CAPTION + "'");
(ws.windowAdded || ws.clientAdded).connect(watch);
list.forEach(watch);
`
}

/** The script id from `dbus-send --print-reply` of loadScript ("int32 3"), or null. */
export function parseScriptId(reply: string): number | null {
  const match = /\bint32 (-?\d+)/.exec(reply)
  if (!match) return null
  const id = Number(match[1])
  return id >= 0 ? id : null
}
