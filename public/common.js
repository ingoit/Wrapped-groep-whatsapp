// Gedeelde helpers. Alles loopt via textContent/createElement: chatinhoud
// (namen, woorden) komt nooit als HTML in de pagina.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') {
      for (const [sk, sv] of Object.entries(v)) {
        if (sk.startsWith('--')) el.style.setProperty(sk, sv);
        else el.style[sk] = sv;
      }
    } else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const nf = new Intl.NumberFormat('nl-NL');

const dayFmt = new Intl.DateTimeFormat('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const shortFmt = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('nl-NL', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export const fmtDay = (iso) => dayFmt.format(new Date(iso + 'T00:00:00Z'));
export const fmtShort = (ms) => shortFmt.format(new Date(ms));
export const fmtMonth = (ms) => monthFmt.format(new Date(ms));

export function fmtDuration(ms) {
  if (ms < 90e3) return `${Math.max(1, Math.round(ms / 1000))} seconden`;
  if (ms < 90 * 60e3) return `${Math.round(ms / 60e3)} minuten`;
  if (ms < 36 * 3600e3) return `${(ms / 3600e3).toFixed(1).replace('.', ',')} uur`;
  return `${Math.round(ms / 86400e3)} dagen`;
}

export async function getJSON(url) {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Er ging iets mis.');
  return body;
}

export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
