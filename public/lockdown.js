// Keeps the student in the test as far as a browser allows, and records every time they leave.
// A web page cannot block the operating system. Safe Exam Browser does that part.

export const inSeb = /\bSEB\b/.test(navigator.userAgent) || 'SafeExamBrowser' in window;
const canFullscreen = !inSeb && !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

let onLeave = null;
let onReturn = null;
let away = null;
let helper = null; // the calculator window, while it is open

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
  if (canFullscreen && !isFullscreen()) askForFullscreen();
}

export function stop() {
  closeHelper();
  onLeave = null;
  away = null;
  navigator.keyboard?.unlock?.();
  const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
  if (isFullscreen()) Promise.resolve(exit.call(document)).catch(() => {});
}

export const active = () => onLeave !== null;

// Not the student's doing, such as after the calculator window closes, so it is not recorded.
function askForFullscreen() {
  if (!onLeave || away) return;
  away = { silent: true };
  onLeave(null);
}

function leave(why) {
  if (!onLeave || helper || (away && !away.silent)) return;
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

// ---------- the calculator window ----------
// While it is open the student has to move between two windows, so moving is not flagged.
// The browser cannot tell what they look at meanwhile, so the total time away is reported instead.

export function allowWindow(win, report) {
  closeHelper();
  const entry = { id: newId(), at: Date.now(), ms: 0, why: 'Used the Desmos window', calc: true };
  let last = Date.now();
  let sent = -1;
  const check = () => {
    const now = Date.now();
    const elsewhere = document.hidden || !document.hasFocus();
    if (elsewhere) entry.ms += now - last;
    last = now;
    if (!elsewhere && sent !== entry.ms) { sent = entry.ms; report({ ...entry }); }
    if (win?.closed) { closeHelper(); if (canFullscreen && !isFullscreen()) askForFullscreen(); }
  };
  helper = { win, check, timer: setInterval(check, 400), done() { report({ ...entry }); } };
}

export const helperOpen = () => helper !== null;
export const showHelper = () => helper?.win?.focus();

export function closeHelper() {
  if (!helper) return;
  const { win, timer, done } = helper;
  helper = null;
  clearInterval(timer);
  if (win && !win.closed) win.close();
  done();
}

window.addEventListener('pagehide', () => helper?.win?.close());

for (const name of ['fullscreenchange', 'webkitfullscreenchange']) {
  document.addEventListener(name, () => { if (canFullscreen && !isFullscreen()) leave('Left full screen'); });
}
document.addEventListener('visibilitychange', () => { if (document.hidden) leave('Switched tab or app'); });
window.addEventListener('blur', () => setTimeout(() => {
  if (!document.hasFocus() && document.activeElement?.tagName !== 'IFRAME') leave('Clicked outside the test');
}, 150));
window.addEventListener('beforeunload', (e) => { if (active()) e.preventDefault(); });

const typing = (t) => t instanceof Element && !!t.closest('input, textarea, .calculator');
for (const name of ['contextmenu', 'dragstart']) document.addEventListener(name, (e) => { if (active()) e.preventDefault(); });
for (const name of ['copy', 'cut', 'paste']) document.addEventListener(name, (e) => { if (active() && !typing(e.target)) e.preventDefault(); });
document.addEventListener('keydown', (e) => {
  if (!active()) return;
  const key = e.key.toLowerCase();
  const command = e.ctrlKey || e.metaKey;
  // Zoom (+, -, 0) stays available, as on the real test.
  const blocked = /^f([1-9]|1[0-2])$/.test(key) || (command && 'psufgrntwoljhkd'.includes(key) && key.length === 1)
    || (command && e.shiftKey && 'ijc'.includes(key) && key.length === 1) || (e.altKey && (key === 'arrowleft' || key === 'arrowright'));
  if (blocked) e.preventDefault();
}, true);
