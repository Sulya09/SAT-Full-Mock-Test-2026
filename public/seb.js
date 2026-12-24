// Builds a Safe Exam Browser file: gzip("plnd" + gzip(settings as an XML property list)).

const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const gzip = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());

export async function sebFile(origin, quitPassword) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(quitPassword));
  const settings = {
    sebConfigPurpose: 0, // start an exam; do not change the student's own settings
    startURL: `${origin}/`,
    quitURL: `${origin}/quit`,
    quitURLConfirm: false,
    allowQuit: true, // only with the password below
    hashedQuitPassword: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''),
    browserViewMode: 1,
    showTaskBar: true,
    browserWindowAllowReload: true,
    newBrowserWindowByLinkPolicy: 2, // the Desmos window; its page has no links that lead elsewhere
    newBrowserWindowByScriptPolicy: 2,
    newBrowserWindowByLinkWidth: '50%',
    newBrowserWindowByLinkPositioning: 2,
    allowSwitchToApplications: false,
    allowSpellCheck: false,
    allowDictionaryLookup: false,
    allowDictation: false,
    allowScreenSharing: false,
    allowVirtualMachine: false,
    allowDownUploads: false,
    enablePrintScreen: false,
    enableRightMouse: false,
    examSessionClearCookiesOnStart: true,
    examSessionClearCookiesOnEnd: true,
  };
  const value = (v) => (typeof v === 'boolean' ? `<${v}/>` : typeof v === 'number' ? `<integer>${v}</integer>` : `<string>${escape(v)}</string>`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${
    Object.entries(settings).map(([k, v]) => `<key>${k}</key>${value(v)}`).join('')}</dict></plist>`;
  const inner = await gzip(new TextEncoder().encode(xml));
  const body = new Uint8Array(4 + inner.length);
  body.set(new TextEncoder().encode('plnd'));
  body.set(inner, 4);
  return new Blob([await gzip(body)], { type: 'application/seb' });
}
