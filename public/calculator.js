// The real Desmos calculator, in one of two ways.
// With an API key it sits inside the test page. Without one, the official College Board version
// opens from desmos.com in its own window: Desmos's terms let teachers use it with their
// students for free, but do not let other sites frame it.
import { el } from './common.js';

const API = 'https://www.desmos.com/api/v1.12/calculator.js';
const OFFICIAL = 'https://www.desmos.com/testing/collegeboard/graphing';
let loading;

function loadApi(key) {
  return (loading ??= new Promise((resolve, reject) => {
    const script = el('script', { src: `${API}?apiKey=${encodeURIComponent(key)}` });
    const fail = (message) => { loading = undefined; script.remove(); reject(new Error(message)); };
    script.onload = () => (window.Desmos ? resolve(window.Desmos) : fail('Desmos did not start'));
    script.onerror = () => fail('Desmos did not load');
    document.head.append(script);
  }));
}

export async function embedDesmos(host, key) {
  const Desmos = await loadApi(key);
  const box = el('div', { class: 'desmos' });
  host.replaceChildren(box);
  Desmos.GraphingCalculator(box, { border: false, links: false, images: false, folders: false, notes: false });
}

// Call straight from a click, or the browser blocks the window.
export function openDesmos() {
  const { availWidth, availHeight, availLeft = 0, availTop = 0 } = screen;
  const width = Math.round(availWidth / 2);
  return window.open(OFFICIAL, 'high-score-desmos', `popup,width=${width},height=${availHeight - 60},left=${availLeft + availWidth - width},top=${availTop}`);
}
