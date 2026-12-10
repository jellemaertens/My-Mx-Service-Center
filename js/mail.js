// Mail bij een incident: een knop opent Outlook (het standaard mailprogramma) met een mail aan de klant, met een vaste
// referentie in het onderwerp. Na het verzenden sleep je de mail uit Outlook op het incident (of kies je het bestand):
// BOSS bewaart ze als bijlage bij het incident (opslag "fotos", ouderType 'incident', gedeeld via de machinemap).
// Een browser kan Outlook niet uitlezen: of de mail echt verzonden werd, weet BOSS pas als je ze koppelt.
const Mail = (() => {
  // Fixed reference per incident, derived from its date and id (no counter, so two devices never clash)
  const ref = i => `INC-${String(i.datum || '').slice(2, 10).replace(/-/g, '')}-${String(i.id).replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`;

  /* ---------- Mail starten ---------- */
  // Who can get the mail: the customer, or one of the fixed addresses in the settings (e.g. Eskens Service)
  const extra = () => (App.settings.mailOntvangers || []).filter(o => o?.email);
  function ontvangers(i) {
    const k = klantById(i.klantId);
    return [{ soort: 'klant', naam: k?.naam || 'Klant', email: k?.email || '' }, ...extra().map(o => ({ soort: 'extra', naam: o.naam || o.email, email: o.email }))];
  }
  // naar: { soort: 'klant' | 'extra', naam, email }. To someone else than the customer the mail also says who the customer is.
  function tekst(i, naar = ontvangers(i)[0]) {
    const k = klantById(i.klantId), m = i.machineId ? machineById(i.machineId) : null;
    const a = i.todo ? Tijdlijn.ACTIE[i.todo.actie] : null;
    const klantRegels = naar.soort === 'klant' || !k ? [] : [`Klant: ${k.naam}${k.nummer ? ` (nr. ${k.nummer})` : ''}`, klantAdres(k) ? `Adres: ${klantAdres(k).replace(/\n/g, ', ')}` : null,
      [k.telefoon, k.gsm].filter(Boolean).length ? `Telefoon: ${[k.telefoon, k.gsm].filter(Boolean).join(' / ')}` : null];
    // (null = leave the line out; '' = an empty line)
    const regels = ['Beste,', '', `Betreft: ${i.titel}`, ...klantRegels, m ? `Machine: ${machineLabel(m)}` : null, `Gemeld op: ${fmtDate(i.datum)}`, `Referentie: ${ref(i)}`, '',
      i.omschrijving || null, a ? `Opvolging: ${a.label}${i.todo.wat ? ' — ' + i.todo.wat : ''}${i.todo.gepland ? ` (gepland op ${fmtDate(i.todo.gepland)})` : ''}` : null, '']
      .filter(x => x !== null); // no closing or signature: Outlook adds its own signature
    return {
      aan: naar.email || '',
      onderwerp: `[${ref(i)}] ${i.titel}${k ? ' — ' + k.naam : ''}`,
      body: regels.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1500), // mailto links must stay short
    };
  }
  // Choose the recipient, then open the mail program
  function start(i, nadien) {
    const lijst = ontvangers(i);
    const m = openModal({
      title: 'Mail opmaken naar…',
      body: `<p class="muted" style="margin:-4px 0 10px">${esc(i.titel)} · ${esc(ref(i))}</p>
        <div class="list">${lijst.map((o, n) => `<button type="button" class="item" data-naar="${n}"><span><span class="t">${o.soort === 'klant' ? '👤 ' : '🛠️ '}${esc(o.naam)}</span><br>
          <span class="s">${o.email ? esc(o.email) : 'Geen e-mailadres bekend: je vult de ontvanger zelf in'}${o.soort === 'klant' ? ' · de klant' : ''}</span></span><span class="r">→</span></button>`).join('')}</div>`,
      foot: '<button type="button" class="btn" data-close>Annuleren</button>',
    });
    m.el.querySelectorAll('[data-naar]').forEach(b => b.addEventListener('click', () => { m.close(); verstuur(i, lijst[+b.dataset.naar], nadien); }));
  }
  async function verstuur(i, naar, nadien) {
    const t = tekst(i, naar);
    const link = `mailto:${encodeURIComponent(t.aan).replace(/%40/g, '@')}?subject=${encodeURIComponent(t.onderwerp)}&body=${encodeURIComponent(t.body).replace(/%0A/g, '%0D%0A')}`;
    const a = document.createElement('a'); a.href = link; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
    // On the incident: the mail was started, and to whom (not proof that it was sent)
    i.mails = [...(i.mails || []), { t: new Date().toISOString(), aan: t.aan, naar: naar.naam, soort: naar.soort, door: ikBen() }];
    await Store.put('incidenten', i); await Tijdlijn.laad();
    toast(t.aan ? `Mail aan ${naar.naam} (${t.aan}) geopend in je mailprogramma. Sleep de verzonden mail daarna op het incident.` : 'Mail geopend. Er is geen e-mailadres bekend: vul de ontvanger zelf in.');
    nadien?.();
  }
  // Name of the recipient of a started mail (also for entries from before the choice existed)
  function naarNaam(i, x) {
    if (x.naar) return x.naar;
    const e = extra().find(o => o.email.toLowerCase() === String(x.aan || '').toLowerCase());
    return e ? e.naam : klantById(i.klantId)?.naam || x.aan || 'klant';
  }

  /* ---------- Een mailbestand lezen (.eml of Outlook .msg) ---------- */
  // RFC 2047 encoded words in headers ("=?utf-8?B?...?=", "=?iso-8859-1?Q?...?=")
  function woorden(s) {
    return String(s || '').replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, cs, enc, txt) => {
      try {
        const bytes = enc.toUpperCase() === 'B' ? Uint8Array.from(atob(txt), c => c.charCodeAt(0))
          : Uint8Array.from(txt.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (__, h) => String.fromCharCode(parseInt(h, 16))), c => c.charCodeAt(0));
        return new TextDecoder(cs.toLowerCase() === 'utf8' ? 'utf-8' : cs).decode(bytes);
      } catch { return txt; }
    });
  }
  async function leesEml(file) {
    const kop = (await file.slice(0, 65536).text()).split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ');
    const h = n => woorden((kop.match(new RegExp(`^${n}:\\s*(.*)$`, 'im')) || [])[1] || '').trim();
    const d = Date.parse(h('Date'));
    return { onderwerp: h('Subject'), van: h('From'), aan: h('To'), datum: isNaN(d) ? null : new Date(d).toISOString() };
  }
  // Minimal reader for the Compound File format of Outlook .msg: the top-level streams of the message
  function cfb(buf) {
    const dv = new DataView(buf);
    if (buf.byteLength < 512 || dv.getUint32(0, true) !== 0xE011CFD0) return null;
    const ss = 1 << dv.getUint16(30, true), mss = 1 << dv.getUint16(32, true);
    const nFat = dv.getUint32(44, true), dirStart = dv.getUint32(48, true), cutoff = dv.getUint32(56, true);
    const miniFatStart = dv.getUint32(60, true), nMiniFat = dv.getUint32(64, true);
    let dif = dv.getUint32(68, true); const nDif = dv.getUint32(72, true);
    const off = s => (s + 1) * ss, EIND = 0xFFFFFFFA;
    const fatSecs = [];
    for (let i = 0; i < 109 && fatSecs.length < nFat; i++) fatSecs.push(dv.getUint32(76 + i * 4, true));
    for (let k = 0; k < nDif && dif < EIND; k++) { const o = off(dif); for (let i = 0; i < ss / 4 - 1 && fatSecs.length < nFat; i++) fatSecs.push(dv.getUint32(o + i * 4, true)); dif = dv.getUint32(o + ss - 4, true); }
    const fat = [];
    for (const s of fatSecs) { const o = off(s); if (o + ss > buf.byteLength) break; for (let i = 0; i < ss / 4; i++) fat.push(dv.getUint32(o + i * 4, true)); }
    const keten = (start, tabel) => { const uit = []; let s = start; while (s < EIND && s < tabel.length && uit.length < 1e6) { uit.push(s); s = tabel[s]; } return uit; };
    const leesKeten = (start, size) => {
      const secs = keten(start, fat), uit = new Uint8Array(secs.length * ss);
      secs.forEach((s, i) => { const o = off(s); if (o < buf.byteLength) uit.set(new Uint8Array(buf, o, Math.min(ss, buf.byteLength - o)), i * ss); });
      return size != null ? uit.subarray(0, size) : uit;
    };
    const dir = leesKeten(dirStart), utf16 = new TextDecoder('utf-16le'), items = [];
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const v = new DataView(dir.buffer, dir.byteOffset + o, 128), nl = v.getUint16(64, true);
      items.push({ naam: utf16.decode(dir.subarray(o, o + Math.max(0, nl - 2))), links: v.getUint32(68, true), rechts: v.getUint32(72, true), kind: v.getUint32(76, true), start: v.getUint32(116, true), size: v.getUint32(120, true) });
    }
    const root = items[0];
    if (!root) return null;
    const mini = leesKeten(root.start, root.size), miniFat = [];
    if (nMiniFat) { const b = leesKeten(miniFatStart), v = new DataView(b.buffer, b.byteOffset, b.length); for (let i = 0; i + 4 <= b.length; i += 4) miniFat.push(v.getUint32(i, true)); }
    const lees = e => {
      if (e.size >= cutoff) return leesKeten(e.start, e.size);
      const secs = keten(e.start, miniFat), uit = new Uint8Array(secs.length * mss);
      secs.forEach((s, i) => uit.set(mini.subarray(s * mss, s * mss + mss), i * mss));
      return uit.subarray(0, e.size);
    };
    // The direct children of a storage (index 0 = the message itself, not the properties of its attachments)
    const kinderen = i => {
      const m = new Map(), gezien = new Set();
      const loop = j => { if (j >= items.length || gezien.has(j)) return; gezien.add(j); const e = items[j]; m.set(e.naam, e); loop(e.links); loop(e.rechts); };
      loop(items[i]?.kind);
      return m;
    };
    return { top: kinderen(0), lees, kinderen, index: e => items.indexOf(e) };
  }
  // volledig: also the text of the mail and its attachments [{ naam, mime, data: Uint8Array, inline }]
  async function leesMsg(file, volledig = false) {
    const buf = await file.arrayBuffer();
    const c = cfb(buf);
    if (!c) return {};
    const tekstIn = (m, id) => {
      const u = m.get(`__substg1.0_${id}001F`), a = m.get(`__substg1.0_${id}001E`);
      if (u) return new TextDecoder('utf-16le').decode(c.lees(u)).replace(/\0+$/, '').trim();
      if (a) return new TextDecoder('windows-1252').decode(c.lees(a)).replace(/\0+$/, '').trim();
      return '';
    };
    const tekst = id => tekstIn(c.top, id);
    const extra = {};
    if (volledig) {
      extra.tekst = tekst('1000');
      extra.bijlagen = [];
      for (const [naam, e] of c.top) {
        if (!naam.startsWith('__attach_version1.0_')) continue;
        const k = c.kinderen(c.index(e)), data = k.get('__substg1.0_37010102');
        if (!data) continue; // e.g. an attached mail (embedded message): not supported
        const mime = tekstIn(k, '370E');
        extra.bijlagen.push({ naam: tekstIn(k, '3707') || tekstIn(k, '3704') || 'bijlage', mime, data: c.lees(data).slice(), inline: !!tekstIn(k, '3712') && /^image\//i.test(mime) });
      }
    }
    // Dates are in the fixed-size properties stream: 32-byte header, then 16-byte entries (tag, flags, value)
    let datum = null;
    const p = c.top.get('__properties_version1.0');
    if (p) {
      const b = c.lees(p), v = new DataView(b.buffer, b.byteOffset, b.length), tijden = {};
      for (let o = 32; o + 16 <= b.length; o += 16) {
        const tag = v.getUint32(o, true);
        if ((tag & 0xFFFF) === 0x0040) { const ms = (v.getUint32(o + 12, true) * 4294967296 + v.getUint32(o + 8, true)) / 1e4 - 11644473600000; tijden[tag >>> 16] = ms; }
      }
      const t = tijden[0x0039] || tijden[0x0E06]; // submit time, else delivery time
      if (t > 0) datum = new Date(t).toISOString();
    }
    const van = [tekst('0C1A'), tekst('0C1F') || tekst('5D01')].filter(Boolean);
    return { onderwerp: tekst('0037'), van: van.length === 2 && van[0] !== van[1] ? `${van[0]} <${van[1]}>` : van[0] || '', aan: tekst('0E04'), cc: tekst('0E03'), datum, ...extra };
  }
  // .eml with its parts (multipart MIME): the plain text and the attachments
  function emlDelen(ruw) {
    const [kopRuw, ...rest] = ruw.split(/\r?\n\r?\n/);
    const kop = kopRuw.replace(/\r?\n[ \t]+/g, ' '), body = rest.join('\n\n');
    const h = n => (kop.match(new RegExp(`^${n}:\\s*(.*)$`, 'im')) || [])[1] || '';
    const param = (v, p) => (v.match(new RegExp(`${p}\\*?=\\s*"?([^";]+)"?`, 'i')) || [])[1] || '';
    const type = h('Content-Type'), enc = h('Content-Transfer-Encoding').toLowerCase().trim(), disp = h('Content-Disposition');
    const grens = param(type, 'boundary');
    if (/^multipart\//i.test(type) && grens) return body.split(new RegExp(`\\r?\\n?--${grens.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?\\s*\\r?\\n`)).slice(1).filter(d => d.trim() && d.trim() !== '--').flatMap(emlDelen);
    const bytes = enc === 'base64' ? Uint8Array.from(atob(body.replace(/\s+/g, '')), c => c.charCodeAt(0))
      : enc === 'quoted-printable' ? Uint8Array.from(body.replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))), c => c.charCodeAt(0) & 255)
        : new TextEncoder().encode(body);
    const naam = woorden(param(disp, 'filename') || param(type, 'name'));
    return [{ type: type.split(';')[0].trim().toLowerCase(), naam, bytes, inline: /^inline/i.test(disp) || !!h('Content-ID'), charset: param(type, 'charset') || 'utf-8' }];
  }
  async function lees(file, volledig = false) {
    const ext = (file.name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
    let info = {};
    try {
      if (ext === 'msg') info = await leesMsg(file, volledig);
      else {
        info = await leesEml(file);
        if (volledig) {
          const delen = emlDelen(await file.text());
          const tekst = delen.find(d => d.type === 'text/plain' && !d.naam);
          let t = ''; try { t = tekst ? new TextDecoder(tekst.charset).decode(tekst.bytes) : ''; } catch { t = tekst ? new TextDecoder().decode(tekst.bytes) : ''; }
          info.tekst = t;
          info.bijlagen = delen.filter(d => d.naam).map(d => ({ naam: d.naam, mime: d.type, data: d.bytes, inline: d.inline && /^image\//.test(d.type) }));
        }
      }
    } catch (e) { console.warn('Mail lezen', e); }
    return { ...info, onderwerp: info.onderwerp || file.name.replace(/\.[^.]+$/, ''), ext };
  }

  /* ---------- Koppelen aan een incident ---------- */
  const isMail = f => /\.(msg|eml)$/i.test(f?.name || '');
  async function koppel(i, files, nadien) {
    const lijst = [...files].filter(isMail);
    if (!lijst.length) { toast('Sleep een mail uit Outlook, of kies een .msg- of .eml-bestand.'); return; }
    for (const f of lijst) {
      const info = await lees(f);
      await Store.put('fotos', { id: uid(), ouderType: 'incident', ouderId: i.id, blob: f, ext: info.ext, naam: f.name, mime: f.type || (info.ext === 'eml' ? 'message/rfc822' : 'application/vnd.ms-outlook'),
        datum: new Date().toISOString(), door: ikBen(), mail: { onderwerp: info.onderwerp, van: info.van || '', aan: info.aan || '', cc: info.cc || '', datum: info.datum, ref: (info.onderwerp || '').includes(ref(i)) } });
    }
    toast(lijst.length === 1 ? 'Mail gekoppeld aan het incident' : `${lijst.length} mails gekoppeld aan het incident`);
    nadien?.();
  }
  function kies(i, nadien) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.msg,.eml,message/rfc822'; inp.multiple = true;
    inp.addEventListener('change', () => { if (inp.files.length) koppel(i, inp.files, nadien); });
    inp.click();
  }
  const vanIncident = id => DB.byIndex('fotos', 'ouderId', id).then(l => l.filter(f => f.ouderType === 'incident').sort((a, b) => String(a.mail?.datum || a.datum).localeCompare(String(b.mail?.datum || b.datum))));
  async function open(id) {
    const f = await DB.get('fotos', id);
    if (!f?.blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([f.blob], { type: f.mime || 'application/octet-stream' }));
    a.download = f.naam || `mail.${f.ext || 'eml'}`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  // List under an incident on the timeline: started mails and linked mails
  // "Mail gestart" is one line with only the reference and the search button (however often a mail was started)
  function html(i, gekoppeld) {
    const ms = i.mails || [];
    const namen = [...new Set(ms.map(x => naarNaam(i, x)))];
    const gestart = ms.length ? [{ t: '', html: `<div class="tl-mail gestart" title="${esc(ms.map(x => `${fmtDateTime(x.t)} aan ${naarNaam(i, x)}${x.aan ? ' <' + x.aan + '>' : ''}${x.door ? ' · ' + x.door : ''}`).join('\n'))}">✉️ Mail gestart aan <b>${namen.map(esc).join('</b> en <b>')}</b> · <span class="tl-ref-code">${esc(ref(i))}</span>
      <button type="button" class="link" data-mail-zoek="${esc(ref(i))}" title="Kopieert de referentie: plak ze in het zoekveld van Outlook om de verzonden mail en de antwoorden te vinden">🔍 Zoek in Outlook</button></div>` }] : [];
    const mails = gekoppeld.map(f => ({ t: f.mail?.datum || f.datum, html: `<div class="tl-mail">📧 <b>${esc(f.mail?.onderwerp || f.naam)}</b>${f.mail?.ref ? ' <span class="tl-ref" title="Het onderwerp bevat de referentie van dit incident">✓ ref</span>' : ''}
      <span class="s">${esc([f.mail?.aan && 'aan ' + f.mail.aan, f.mail?.datum && fmtDateTime(f.mail.datum)].filter(Boolean).join(' · '))}</span>
      <button type="button" class="link" data-mail-open="${esc(f.id)}">Openen</button><button type="button" class="link danger" data-mail-weg="${esc(f.id)}" aria-label="Mail loskoppelen">✕</button></div>` }));
    const alle = [...gestart, ...mails.sort((a, b) => String(a.t).localeCompare(String(b.t)))];
    return alle.length ? `<div class="tl-mails">${alle.map(x => x.html).join('')}</div>` : '';
  }
  // Copy the reference, to paste in Outlook's search field
  async function zoek(r) {
    try { await navigator.clipboard.writeText(r); }
    catch { const t = document.createElement('textarea'); t.value = r; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
    toast(`${r} gekopieerd: plak het in het zoekveld van Outlook`);
  }

  // A file dropped next to a drop zone must not make the browser open (download) the mail
  document.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files') && !e.defaultPrevented) e.preventDefault(); });
  document.addEventListener('drop', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files') && !e.defaultPrevented) e.preventDefault(); });

  return { ref, tekst, start, verstuur, ontvangers, lees, koppel, kies, vanIncident, open, html, isMail, zoek };
})();
