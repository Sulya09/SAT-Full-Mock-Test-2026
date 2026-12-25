// Keeps the student in the test as far as a browser allows, and records every time they leave.
// A web page cannot block the operating system. Safe Exam Browser does that part.

export const inSeb = /\bSEB\b/.test(navigator.userAgent) || 'SafeExamBrowser' in window;
const canFullscreen = !inSeb && !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

let onLeave = null;
let onReturn = null;
let away = null;

const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

export async function enter() {
  if (!canFullscreen) return;
  const root = document.documentElement;
  try { await (root.requestFullscreen ? root.requestFullscreen({ navigationUI: 'hide' }) : root.webkitRequestFullscreen()); } catch { /* the overlay asks again */ }
  // Chrome and Edge can also hold back Esc, Alt+Tab and the Windows key while full screen.
  try { await navigator.keyboard?.lock?.(); } catch { /* not supported here */ }
}

export function start(handlers) {
  onLeave = handlers.leave;
  onReturn = handlers.back;
  // A module can run out while the student is away. They are still away in the next one, and that counts there too.
  const before = away;
  away = null;
  if (before && !before.silent) leave(before.why);
  else if (canFullscreen && !isFullscreen()) askForFullscreen();
}

export function stop() {
  onLeave = null;
  away = null;
  navigator.keyboard?.unlock?.();
  const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
  if (isFullscreen()) Promise.resolve(exit.call(document)).catch(() => {});
}

export const active = () => onLeave !== null;

// Not the student's doing, such as after a refresh, so it is not recorded.
function askForFullscreen() {
  if (!onLeave || away) return;
  away = { silent: true };
  onLeave(null);
}

function leave(why) {
  if (!onLeave || (away && !away.silent)) return;
  away = { id: newId(), at: Date.now(), why };
  onLeave({ ...away, ms: 0 });
}

// Called from the "Return to the test" button.
export async function comeBack() {
  await enter();
  if (!away || (canFullscreen && !isFullscreen()) || document.hidden) return false;
  const entry = away.silent ? null : { ...away, ms: Date.now() - away.at };
  away = null;
  onReturn?.(entry);
  return true;
}

for (const name of ['fullscreenchange', 'webkitfullscreenchange']) {
  document.addEventListener(name, () => { if (canFullscreen && !isFullscreen()) leave('Left full screen'); });
}
document.addEventListener('visibilitychange', () => { if (document.hidden) leave('Switched tab or app'); });
window.addEventListener('blur', () => setTimeout(() => {
  if (!document.hasFocus() && document.activeElement?.tagName !== 'IFRAME') leave('Clicked outside the test');
}, 150));
window.addEventListener('beforeunload', (e) => { if (active()) e.preventDefault(); });
window.addEventListener('pagehide', () => leave('Closed or reloaded the test page'));

const typing = (t) => t instanceof Element && !!t.closest('input, textarea, .calculator');
for (const name of ['contextmenu', 'dragstart']) document.addEventListener(name, (e) => { if (active()) e.preventDefault(); });
for (const name of ['copy', 'cut', 'paste']) document.addEventListener(name, (e) => { if (active() && !typing(e.target)) e.preventDefault(); });
// Desmos shows links to its own site. During a test they would lead out of it.
for (const name of ['click', 'auxclick']) { // auxclick is the middle button
  document.addEventListener(name, (e) => { if (active() && e.target instanceof Element && e.target.closest('a[href]')) e.preventDefault(); }, true);
}
document.addEventListener('keydown', (e) => {
  if (!active()) return;
  const key = e.key.toLowerCase();
  const command = e.ctrlKey || e.metaKey;
  // Zoom (+, -, 0) stays available, as on the real test.
  const blocked = /^f([1-9]|1[0-2])$/.test(key) || (command && 'psufgrntwoljhkd'.includes(key) && key.length === 1)
    || (command && e.shiftKey && 'ijc'.includes(key) && key.length === 1) || (e.altKey && (key === 'arrowleft' || key === 'arrowright'));
  if (blocked) e.preventDefault();
}, true);
