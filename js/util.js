// Kleine hulpfuncties die overal gebruikt worden.
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
// A fixed id from a key (e.g. the id in the old app, or a name): two devices that make the same record give it the
// same id, so the shared folder keeps one record instead of two copies
function vasteHash(s) {
  let a = 0x811c9dc5, b = 0x01000193;
  for (const c of String(s)) { const x = c.codePointAt(0); a = Math.imul(a ^ x, 16777619) >>> 0; b = Math.imul(b ^ x, 2246822519) >>> 0; }
  return a.toString(36) + b.toString(36);
}
const vasteId = (soort, sleutelTekst) => `${soort}-${vasteHash(sleutelTekst)}`;
const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
const clone = o => JSON.parse(JSON.stringify(o));
const pad2 = n => String(n).padStart(2, '0');

const EUR = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' });
const NUM = new Intl.NumberFormat('nl-BE', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const fmtEur = n => EUR.format(n || 0);
const fmtNum = n => NUM.format(n || 0);

// Accepts "1.234,5", "1234.5", "12,5" and numbers
function parseNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  let s = String(v ?? '').trim().replace(/\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}
const numVal = n => (n === '' || n == null) ? '' : String(round2(parseNum(n))).replace('.', ',');

function today() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function nowTime() { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
function fmtDate(iso) { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return d ? `${d}-${m}-${y}` : ''; }
function fmtDateTime(iso) { if (!iso) return ''; const d = new Date(iso); if (isNaN(d)) return ''; return `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }

function getPath(obj, path) { return path.split('.').reduce((o, k) => o?.[k], obj); }
function setPath(obj, path, val) {
  const keys = path.split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]] ??= {};
  o[keys[keys.length - 1]] = val;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2800);
}

function download(filename, content, type = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Opens the file chooser; resolves with the chosen files (empty array if cancelled)
function pickFiles({ accept = '', multiple = false, directory = false, capture = '' } = {}) {
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file';
    if (accept) inp.accept = accept;
    if (multiple) inp.multiple = true;
    if (directory) inp.webkitdirectory = true;
    if (capture) inp.setAttribute('capture', capture);
    inp.style.display = 'none';
    inp.addEventListener('change', () => { resolve([...inp.files]); inp.remove(); });
    inp.addEventListener('cancel', () => { resolve([]); inp.remove(); });
    document.body.appendChild(inp);
    inp.click();
  });
}

// Text from a file: UTF-8, or Windows-1252 for older Excel exports
async function readText(file) {
  const buf = await file.arrayBuffer();
  let t;
  try { t = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { t = new TextDecoder('windows-1252').decode(buf); }
  return t.replace(/^﻿/, '');
}

/* ---------- CSV (puntkomma, zoals Excel in België) ---------- */
const csvCell = v => { const s = v == null ? '' : String(v); return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csvNum = n => String(round2(n || 0)).replace('.', ',');
const toCsv = rows => '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\r\n');

function parseCsv(text) {
  const sep = (text.split(/\r?\n/)[0].match(/;/g) || []).length >= (text.split(/\r?\n/)[0].match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cel = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cel += '"'; i++; } else q = false; } else cel += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cel); cel = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cel); rows.push(row); row = []; cel = ''; }
    else cel += c;
  }
  if (cel || row.length) { row.push(cel); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}

// Maps CSV columns onto fields using a list of accepted header names per field
function csvToObjects(text, fieldMap) {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map(h => norm(h).trim());
  const idx = {};
  for (const [field, names] of Object.entries(fieldMap)) {
    const i = header.findIndex(h => names.includes(h));
    if (i >= 0) idx[field] = i;
  }
  if (!Object.keys(idx).length) return [];
  return rows.slice(1).map(r => {
    const o = {};
    for (const [f, i] of Object.entries(idx)) o[f] = (r[i] ?? '').trim();
    return o;
  });
}

/* ---------- Afbeeldingen ---------- */
const FOTO_MAX = 1600;
// Shrinks a photo to max. 1600 px (JPEG), so the local storage does not fill up
async function verkleinFoto(file, max = FOTO_MAX) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
    if (blob) return blob;
  } catch { /* valt terug op het originele bestand */ }
  if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file;
  throw new Error('formaat');
}
const blobNaarDataUrl = blob => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
const dataUrlNaarBlob = async url => (await fetch(url)).blob();
