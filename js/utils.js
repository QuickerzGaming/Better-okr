// Kleine hulpfuncties: DOM bouwen (veilig, zonder innerHTML), tijd, avatars, toasts.

export const $ = (sel, root = document) => root.querySelector(sel);

/** Mini-hyperscript: h('div', {class:'x', onClick:fn}, 'tekst', child, ...) */
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
}

export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ── Tijd ────────────────────────────────────────────────────────────────────
export const tsMs = t => (t && typeof t.toMillis === 'function') ? t.toMillis() : 0;
export const fmtTime = ms => new Date(ms).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
export function fmtDay(ms) {
  const now = Date.now();
  if (sameDay(ms, now)) return 'Vandaag';
  if (sameDay(ms, now - 86400000)) return 'Gisteren';
  return new Date(ms).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
}
export const isSameDay = sameDay;
export function fmtShort(ms) {
  if (!ms) return '';
  if (sameDay(ms, Date.now())) return fmtTime(ms);
  if (sameDay(ms, Date.now() - 86400000)) return 'gisteren';
  return new Date(ms).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
}

// ── Bestanden ───────────────────────────────────────────────────────────────
export function fmtSize(b) {
  if (b < 1024) return b + ' B';
  if (b < 1048576) return Math.round(b / 1024) + ' KB';
  return (b / 1048576).toFixed(1) + ' MB';
}
export function fileEmoji(type = '', name = '') {
  const ext = name.split('.').pop().toLowerCase();
  if (type.startsWith('image/')) return '🖼️';
  if (type.startsWith('video/')) return '🎞️';
  if (type.startsWith('audio/')) return '🎵';
  if (type === 'application/pdf' || ext === 'pdf') return '📕';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return '🗜️';
  if (['doc', 'docx', 'txt', 'rtf', 'odt', 'md'].includes(ext)) return '📄';
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return '📊';
  if (['ppt', 'pptx', 'key'].includes(ext)) return '📽️';
  if (['js', 'html', 'css', 'json', 'py', 'java', 'cs', 'cpp', 'ts'].includes(ext)) return '🧩';
  return '📎';
}
/** Alleen https-links worden ooit als href/src gebruikt. */
export const safeUrl = u => (typeof u === 'string' && /^https:\/\//i.test(u)) ? u : '';

// ── Tekst met klikbare links ────────────────────────────────────────────────
export function linkify(text) {
  const out = [];
  const re = /https?:\/\/[^\s<>"']+/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    let url = m[0];
    const trail = url.match(/[.,;:!?)\]]+$/);
    if (trail) url = url.slice(0, -trail[0].length);
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url));
    last = m.index + url.length;
    re.lastIndex = last;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// ── Avatars ─────────────────────────────────────────────────────────────────
const COLORS = ['#0f766e', '#b45309', '#be123c', '#4338ca', '#7e22ce', '#0369a1', '#4d7c0f', '#a21caf'];
export function colorFor(name = '') {
  let s = 0; for (const ch of name) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[s % COLORS.length];
}
export function paintAvatar(el, name) {
  el.textContent = (name && name !== '…' ? name[0] : '?').toUpperCase();
  el.style.background = colorFor(name);
}
export function avatar(name, cls = '') {
  const el = h('div', { class: 'av ' + cls, 'aria-hidden': 'true' });
  paintAvatar(el, name);
  return el;
}
export function groupAvatar(name, cls = '') {
  const el = h('div', { class: 'av group ' + cls, 'aria-hidden': 'true' }, '👥');
  el.style.background = colorFor(name || 'groep');
  return el;
}

// ── Toasts ──────────────────────────────────────────────────────────────────
export function toast(msg, { title = '', kind = 'info', onClick = null, ms = 5000 } = {}) {
  const t = h('div', { class: 'toast ' + kind, role: kind === 'error' ? 'alert' : 'status' },
    h('div', { class: 'toast-ic' }, kind === 'error' ? '⚠️' : kind === 'ok' ? '✅' : '💬'),
    h('div', { class: 'toast-body' }, title ? h('div', { class: 'toast-title' }, title) : null, h('div', { class: 'toast-msg' }, msg))
  );
  const close = () => { t.classList.add('out'); setTimeout(() => t.remove(), 250); };
  t.addEventListener('click', () => { if (onClick) onClick(); close(); });
  document.getElementById('toasts').append(t);
  setTimeout(close, kind === 'error' ? Math.max(ms, 8000) : ms);
}
export const toastErr = (msg) => toast(msg, { kind: 'error', title: 'Oeps' });
