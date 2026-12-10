// Excel (.xlsx) lezen en precies de gewijzigde cellen terugschrijven, zonder bibliotheek.
// Een .xlsx is een zip met XML. Bij het bewaren blijven alle andere onderdelen byte voor byte gelijk
// (opmaak, andere werkbladen, draaitabellen, grafieken, opmerkingen); in het werkblad zelf worden enkel
// de gewijzigde <c>-elementen vervangen. Gebruikt Compression Streams (Edge/Chrome).
const Xlsx = (() => {
  const td = new TextDecoder(), te = new TextEncoder();

  /* ---------- zip ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const stroom = async (bytes, s) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(s)).arrayBuffer());
  const inflate = b => stroom(b, new DecompressionStream('deflate-raw'));
  const deflate = b => stroom(b, new CompressionStream('deflate-raw'));

  function unzip(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Dit is geen geldig .xlsx-bestand.');
    const n = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const entries = [];
    for (let i = 0; i < n; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Het .xlsx-bestand is beschadigd.');
      const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), comLen = dv.getUint16(p + 32, true);
      const ent = {
        made: dv.getUint16(p + 4, true), flags: dv.getUint16(p + 8, true), method: dv.getUint16(p + 10, true),
        time: dv.getUint16(p + 12, true), date: dv.getUint16(p + 14, true), crc: dv.getUint32(p + 16, true),
        csize: dv.getUint32(p + 20, true), usize: dv.getUint32(p + 24, true), intAttr: dv.getUint16(p + 36, true), extAttr: dv.getUint32(p + 38, true),
        offset: dv.getUint32(p + 42, true), nameBytes: u8.slice(p + 46, p + 46 + nameLen),
      };
      ent.name = td.decode(ent.nameBytes);
      const lo = ent.offset, lnl = dv.getUint16(lo + 26, true), lel = dv.getUint16(lo + 28, true);
      ent.data = u8.subarray(lo + 30 + lnl + lel, lo + 30 + lnl + lel + ent.csize);
      entries.push(ent);
      p += 46 + nameLen + extraLen + comLen;
    }
    return entries;
  }
  async function inhoud(ent) { return ent.method === 0 ? ent.data : inflate(ent.data); }

  // New zip: the same entries in the same order; only the ones in "nieuw" (name -> bytes) are replaced
  async function zip(entries, nieuw) {
    const delen = [], centraal = [];
    let off = 0;
    for (const ent of entries) {
      let { data, crc, csize, usize, method } = ent;
      if (nieuw.has(ent.name)) { const raw = nieuw.get(ent.name); data = await deflate(raw); crc = crc32(raw); csize = data.length; usize = raw.length; method = 8; }
      const flags = ent.flags & ~0x0008; // sizes are in the header, no data descriptor
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, flags, true); lh.setUint16(8, method, true);
      lh.setUint16(10, ent.time, true); lh.setUint16(12, ent.date, true); lh.setUint32(14, crc, true); lh.setUint32(18, csize, true); lh.setUint32(22, usize, true);
      lh.setUint16(26, ent.nameBytes.length, true); lh.setUint16(28, 0, true);
      delen.push(new Uint8Array(lh.buffer), ent.nameBytes, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, ent.made, true); ch.setUint16(6, 20, true); ch.setUint16(8, flags, true); ch.setUint16(10, method, true);
      ch.setUint16(12, ent.time, true); ch.setUint16(14, ent.date, true); ch.setUint32(16, crc, true); ch.setUint32(20, csize, true); ch.setUint32(24, usize, true);
      ch.setUint16(28, ent.nameBytes.length, true); ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true);
      ch.setUint16(36, ent.intAttr, true); ch.setUint32(38, ent.extAttr, true); ch.setUint32(42, off, true);
      centraal.push(new Uint8Array(ch.buffer), ent.nameBytes);
      off += 30 + ent.nameBytes.length + data.length;
    }
    const cdSize = centraal.reduce((s, b) => s + b.length, 0);
    const eo = new DataView(new ArrayBuffer(22));
    eo.setUint32(0, 0x06054b50, true); eo.setUint16(8, entries.length, true); eo.setUint16(10, entries.length, true);
    eo.setUint32(12, cdSize, true); eo.setUint32(16, off, true);
    return new Blob([...delen, ...centraal, new Uint8Array(eo.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  /* ---------- werkboek lezen ---------- */
  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const kids = (el, naam) => [...el.children].filter(c => c.localName === naam);
  const tekstVan = el => [...el.getElementsByTagNameNS('*', 't')].filter(t => t.parentElement.localName !== 'rPh').map(t => t.textContent).join('');
  const kolomNr = ref => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n; };
  const kolomLetter = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const pad2 = n => String(n).padStart(2, '0');
  // Excel serial (1900 system) <-> d-m-yyyy
  const datumUitSerial = v => { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v * 864e5)); return `${d.getUTCDate()}-${d.getUTCMonth() + 1}-${d.getUTCFullYear()}`; };
  function serialUitDatum(s) {
    const m = String(s).trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (!m) return null;
    const t = Date.UTC(+m[3], +m[2] - 1, +m[1]);
    const d = new Date(t);
    if (d.getUTCDate() !== +m[1] || d.getUTCMonth() !== +m[2] - 1) return null;
    return Math.round((t - Date.UTC(1899, 11, 30)) / 864e5);
  }

  // Opens a workbook and reads one sheet: { cellen: Map(ref -> {waarde, s, t, formule, datum}), rijen, ... }
  async function open(buf, bladNaam) {
    const entries = unzip(buf);
    const per = new Map(entries.map(e => [e.name, e]));
    const lees = async n => per.has(n) ? td.decode(await inhoud(per.get(n))) : null;
    const wb = xml(await lees('xl/workbook.xml'));
    const bladen = [...wb.getElementsByTagNameNS('*', 'sheet')].map(s => ({ naam: s.getAttribute('name'), rid: s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || s.getAttribute('r:id') }));
    const blad = bladen.find(b => b.naam.trim().toLowerCase() === String(bladNaam).trim().toLowerCase()) || bladen[0];
    const rels = xml(await lees('xl/_rels/workbook.xml.rels'));
    const rel = [...rels.getElementsByTagNameNS('*', 'Relationship')].find(r => r.getAttribute('Id') === blad.rid);
    let pad = rel.getAttribute('Target').replace(/^\//, '');
    if (!pad.startsWith('xl/')) pad = 'xl/' + pad;
    const shared = [];
    const ss = await lees('xl/sharedStrings.xml');
    if (ss) for (const si of xml(ss).getElementsByTagNameNS('*', 'si')) shared.push(tekstVan(si));
    // Which cell styles are dates
    const datumStijl = new Set();
    const st = await lees('xl/styles.xml');
    if (st) {
      const doc = xml(st), eigen = new Map();
      for (const nf of doc.getElementsByTagNameNS('*', 'numFmt')) eigen.set(+nf.getAttribute('numFmtId'), nf.getAttribute('formatCode') || '');
      const isDatum = id => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (eigen.has(id) && /[dmy]/i.test(eigen.get(id).replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')));
      const xfs = doc.getElementsByTagNameNS('*', 'cellXfs')[0];
      if (xfs) kids(xfs, 'xf').forEach((xf, i) => { if (isDatum(+(xf.getAttribute('numFmtId') || 0))) datumStijl.add(String(i)); });
    }
    const bladXml = await lees(pad);
    const cellen = new Map();
    let maxRij = 0;
    for (const c of xml(bladXml).getElementsByTagNameNS('*', 'c')) {
      const ref = c.getAttribute('r'); if (!ref) continue;
      const t = c.getAttribute('t') || 'n', s = c.getAttribute('s') || '';
      const v = kids(c, 'v')[0]?.textContent ?? '', f = kids(c, 'f')[0];
      let waarde = '', datum = false;
      if (t === 's') waarde = shared[+v] ?? '';
      else if (t === 'inlineStr') waarde = kids(c, 'is')[0] ? tekstVan(kids(c, 'is')[0]) : '';
      else if (t === 'b') waarde = v === '1' ? 'WAAR' : v === '0' ? 'ONWAAR' : '';
      else if (t === 'n' && v !== '' && datumStijl.has(s)) { waarde = datumUitSerial(+v); datum = true; }
      else waarde = v;
      cellen.set(ref, { waarde, s, t, formule: !!f, datum });
      maxRij = Math.max(maxRij, +ref.replace(/^[A-Z]+/, ''));
    }
    return { entries, pad, bladXml, cellen, maxRij, datumStijl, bladNaam: blad.naam, bladen: bladen.map(b => b.naam) };
  }

  /* ---------- cellen terugschrijven ---------- */
  const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // wijzigingen: [{ ref: 'H15', waarde, alsDatum, stijl }]
  function nieuweCel(ref, oud, w) {
    const s = oud?.s || w.stijl || '';
    const sAttr = s ? ` s="${s}"` : '';
    const v = String(w.waarde ?? '').trim();
    if (v === '') return `<c r="${ref}"${sAttr}/>`;
    const serial = w.alsDatum ? serialUitDatum(v) : null;
    if (serial != null) return `<c r="${ref}"${sAttr}><v>${serial}</v></c>`;
    if ((!oud || oud.t === 'n') && !oud?.datum && /^-?\d+([.,]\d+)?$/.test(v) && !/^0\d/.test(v)) return `<c r="${ref}"${sAttr}><v>${v.replace(',', '.')}</v></c>`;
    return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  }
  function pasToe(bladXml, wijzigingen, cellen) {
    let x = bladXml;
    for (const w of wijzigingen) {
      const rij = w.ref.replace(/^[A-Z]+/, ''), kol = kolomNr(w.ref);
      const celStr = nieuweCel(w.ref, cellen.get(w.ref), w);
      const rijRe = new RegExp(`<row\\b[^>]*\\br="${rij}"[^>]*?(\\/>|>)`);
      const rm = rijRe.exec(x);
      if (!rm) throw new Error(`Rij ${rij} niet gevonden in het werkblad.`);
      if (rm[1] === '/>') { // empty row: give it content
        const open = rm[0].slice(0, -2) + '>';
        x = x.slice(0, rm.index) + open + celStr + '</row>' + x.slice(rm.index + rm[0].length);
        continue;
      }
      const start = rm.index + rm[0].length, eind = x.indexOf('</row>', start);
      let inh = x.slice(start, eind);
      const celRe = new RegExp(`<c\\b[^>]*\\br="${w.ref}"[^>]*?(?:\\/>|>[\\s\\S]*?<\\/c>)`);
      const cm = celRe.exec(inh);
      if (cm) inh = inh.slice(0, cm.index) + celStr + inh.slice(cm.index + cm[0].length);
      else {
        // insert before the first cell with a higher column, keeping the column order Excel expects
        const alle = [...inh.matchAll(/<c\b[^>]*\br="([A-Z]+)\d+"/g)];
        const na = alle.find(m => kolomNr(m[1]) > kol);
        inh = na ? inh.slice(0, na.index) + celStr + inh.slice(na.index) : inh + celStr;
      }
      x = x.slice(0, start) + inh + x.slice(eind);
    }
    return x;
  }
  async function bewaar(wbk, wijzigingen) {
    const bladXml = pasToe(wbk.bladXml, wijzigingen, wbk.cellen);
    return zip(wbk.entries, new Map([[wbk.pad, te.encode(bladXml)]]));
  }

  return { open, bewaar, kolomLetter, kolomNr, serialUitDatum, unzip, inhoud };
})();
