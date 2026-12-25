// The real Desmos graphing calculator, inside the test page.
import { el } from './common.js';

let loading;
let calculator;

// Loaded before the test starts, so a Desmos that is down shows up while there is still time.
// Once loaded it stays in memory: later trouble at Desmos does not take it away.
export function loadDesmos(url) {
  return (loading ??= new Promise((resolve, reject) => {
    const script = el('script', { src: url });
    const fail = () => { clearTimeout(limit); loading = undefined; script.remove(); reject(new Error('Desmos did not load')); };
    const limit = setTimeout(fail, 20_000);
    script.onload = () => { if (!window.Desmos?.GraphingCalculator) return fail(); clearTimeout(limit); resolve(window.Desmos); };
    script.onerror = fail;
    document.head.append(script);
  }));
}

export async function showDesmos(host, url) {
  const Desmos = await loadDesmos(url);
  const box = el('div', { class: 'desmos' });
  host.replaceChildren(box);
  calculator?.destroy(); // the one from the module before
  calculator = Desmos.GraphingCalculator(box, { border: false, images: false, folders: false, notes: false });
}
