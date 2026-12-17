// Externe werkbonnen: het bezoek van een externe servicepartner (bv. Eskens) bij een klant.
// Je sleept de mail van de partner (.msg of .eml) binnen, of losse documenten (PDF, Excel). De originele mail en de
// originele bonnen blijven ongewijzigd bewaard als bijlagen (opslag "fotos", ouderType 'extern', gedeeld via de
// werkbonnenmap). BOSS leest er de kerngegevens uit: partner, klant, bezoekdatum, werkbonnummer, ordernummer, de
// kostenregels en het totaal (uit de kostenlijst). Een factuur van de partner wordt als document bij de werkbon bewaard.
// Een externe werkbon gaat niet naar de Werkbonnen-app (die kent ze niet).
const Extern = (() => {
  let lijst = [];
  async function laad() { lijst = await DB.getAll('extern'); }
  const alle = () => lijst;
  const vanKlant = id => lijst.filter(x => x.klantId === id);
  const vanMachine = id => lijst.filter(x => x.machineId === id);
  const documenten = id => DB.byIndex('fotos', 'ouderId', id).then(l => l.filter(f => f.ouderType === 'extern').sort((a, b) => (a.rol === 'mail' ? -1 : 0) - (b.rol === 'mail' ? -1 : 0) || String(a.naam).localeCompare(String(b.naam))));
  const sl = s => norm(s).replace(/[^a-z0-9]/g, '');
  const extOf = naam => (String(naam).match(/\.([a-z0-9]{1,5})$/i) || [])[1]?.toLowerCase() || 'bin';
  const titel = x => `Werkbon ${x.partner || 'extern'}${x.nummer ? ' ' + x.nummer : ''}`;
  // Show an external werkbon (also when that page is already open: then the hash does not change)
  const naar = id => { if (location.hash === `#/extern/${id}`) view(id); else location.hash = `#/extern/${id}`; };

  /* ---------- Herkennen ---------- */
  // Partner from the sender's domain, compared with the fixed mail recipients (Eskens Service → "Eskens")
  function partnerVan(van) {
    const dom = (String(van || '').match(/@([\w.-]+)/) || [])[1]?.toLowerCase() || '';
    for (const o of App.settings.mailOntvangers || []) {
      const d = (String(o.email || '').split('@')[1] || '').toLowerCase();
      if (dom && d && (dom === d || dom.endsWith('.' + d))) return String(o.naam || d).replace(/\s+service$/i, '');
    }
    return String(van || '').replace(/<.*>/, '').replace(/"/g, '').trim();
  }
  // "07-12-2026", "27-11-26", and with a month name: "16 apr 2024", "29 mei 2024", "16 april 2024"
  const MAAND = { jan: 1, feb: 2, mrt: 3, maa: 3, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, dec: 12 };
  const datumIso = s => {
    const t = String(s || '');
    let m = t.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/);
    if (m) { const j = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return `${j}-${pad2(+m[2])}-${pad2(+m[1])}`; }
    m = t.match(/\b(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4})\b/i);
    if (m && MAAND[m[2].toLowerCase()]) return `${m[3]}-${pad2(MAAND[m[2].toLowerCase()])}-${pad2(+m[1])}`;
    return '';
  };
  // The partner's cost list (Excel): "Order", "Date", "Name", then the lines under "Item" up to "Total"
  async function leesKosten(data) {
    const wbk = await Xlsx.open(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    const rijen = new Map();
    for (const [ref, c] of wbk.cellen) { const r = +ref.replace(/^[A-Z]+/, ''), k = ref.replace(/\d+$/, ''); (rijen.get(r) || rijen.set(r, {}).get(r))[k] = c.waarde; }
    const nrs = [...rijen.keys()].sort((a, b) => a - b), uit = { regels: [] };
    // Two layouts: "Item | Description | Date | Qty | Amount" from column A, or (older) "Artikel | Omschrijving" from
    // column B with an empty column A ("0"), quantity in D and amount in E without a heading. The columns come from
    // the heading row; quantity and amount without a heading are D and E.
    const kol = { code: 'A', oms: 'B', datum: 'C', aantal: 'D', bedrag: 'E' };
    const leeg = v => v == null || String(v).trim() === '';
    let inRegels = false;
    for (const r of nrs) {
      const c = rijen.get(r), a = sl(c.A);
      if (!inRegels) {
        const kop = Object.entries(c).find(([, v]) => ['item', 'artikel', 'artikelnummer', 'code'].includes(sl(v)));
        if (kop) {
          kol.code = kop[0];
          const naar = { oms: ['description', 'omschrijving'], datum: ['date', 'datum'], aantal: ['qty', 'aantal', 'quantity'], bedrag: ['amount', 'bedrag', 'prijs', 'price', 'total'] };
          const letters = Object.keys(c).sort((x, y) => Xlsx.kolomNr(x + '1') - Xlsx.kolomNr(y + '1'));
          for (const [veld, namen] of Object.entries(naar)) { const h = Object.entries(c).find(([, v]) => namen.includes(sl(v))); if (h) kol[veld] = h[0]; }
          if (!Object.values(c).some(v => ['description', 'omschrijving'].includes(sl(v)))) kol.oms = letters[letters.indexOf(kop[0]) + 1] || kol.oms;
          if (!Object.values(c).some(v => ['date', 'datum'].includes(sl(v))) && kol.code !== 'A') kol.datum = null; // the short layout has no date
          inRegels = true;
        } else if (a === 'order' || /^orderdetails/.test(a)) uit.order ||= String(c.B ?? String(c.A).replace(/\D+/g, '')).trim();
        else if (/^order\s*:?\s*\d/i.test(String(c.A ?? '').trim())) uit.order ||= String(c.A).match(/\d+/)[0]; // "Order: 42217707 253-Boss Paints N.V."
        else if (a === 'date' || a === 'datum') uit.datum = datumIso(c.B);
        else if (a === 'name' || a === 'naam') uit.naam = String(c.B ?? '').trim();
        continue;
      }
      if (a === 'total' || a === 'totaal' || sl(c[kol.code]) === 'total' || sl(c[kol.code]) === 'totaal') { uit.totaal = parseNum(c[kol.bedrag] ?? c.E ?? c.D); break; }
      // A row with only an amount (no code, no description): the total
      if (leeg(c[kol.code]) && leeg(c[kol.oms])) { if (!leeg(c[kol.bedrag]) && uit.regels.length) { uit.totaal = parseNum(c[kol.bedrag]); break; } continue; }
      // (an empty amount stays null: then the parts list may fill it in; 0 is a real amount, e.g. under contract)
      uit.regels.push({ code: String(c[kol.code] ?? ''), omschrijving: String(c[kol.oms] ?? ''), datum: kol.datum ? datumIso(c[kol.datum]) : '', aantal: parseNum(c[kol.aantal]), bedrag: leeg(c[kol.bedrag]) ? null : round2(parseNum(c[kol.bedrag])), bron: 'kostenlijst' });
    }
    if (uit.totaal != null) uit.totaal = round2(uit.totaal);
    if (uit.totaal == null && uit.regels.length) uit.totaal = round2(uit.regels.reduce((s, l) => s + (l.bedrag || 0), 0));
    return uit.regels.length || uit.order ? uit : null;
  }

  // Short summary for lists and the timeline: findings and the first work done from the report, else the cost lines
  function samenvatting(x) {
    const r = x.rapport;
    const delen = r ? [...(r.bevindingen || []), ...(r.werkzaamheden || []).filter(s => !/:$/.test(s))].slice(0, 4)
      : (x.regels || []).filter(l => l.omschrijving).slice(0, 4).map(l => l.omschrijving);
    const t = totaal(x);
    return [delen.join(' · '), t != null ? `Totaal ${fmtEur(t)}` : r?.velden?.werktijd ? `Werktijd ${r.velden.werktijd}` : ''].filter(Boolean).join(' — ');
  }

  /* ---------- Het servicerapport (PDF) lezen ---------- */
  // Minimal PDF text reader for the partner's service report (e.g. "Microsoft: Print To PDF"): per page the lines from
  // top to bottom, each with its text pieces and their x position. Fonts are mapped to text with their ToUnicode table.
  // Join the pieces of one line. Some reports set codes in separate pieces ("R" "4" "U" → "R4U", "Z" "1" "W" → "Z1W",
  // "pasta" "’" "s" → "pasta’s"); other pieces get a space.
  function plak(delen) {
    let uit = '';
    delen.forEach((s, n) => {
      if (!s) return;
      const vorige = delen[n - 1] || '', voorvorige = delen[n - 2] || '';
      const vast = n > 0 && (
        (/^\d{1,4}$/.test(s) && /[A-Z]$/.test(vorige))                                  // "Z" + "1"
        || (/^\d{1,4}$/.test(vorige) && /^[A-Z]/.test(s) && /[A-Z]$/.test(voorvorige))   // "Z" "1" + "W"
        || /^[’'´]/.test(s) || /[’'´]$/.test(vorige)                                     // pasta’s
        || /^[.,;:!?)%]/.test(s));                                                     // punctuation
      uit += (n > 0 && !vast ? ' ' : '') + s;
    });
    return uit.trim();
  }
  async function pdfLijnen(data) {
    const lat = new TextDecoder('latin1').decode(data);
    const objs = new Map();
    for (const m of lat.matchAll(/(\d+)\s+0\s+obj\b/g)) { const start = m.index + m[0].length; objs.set(+m[1], { start, end: lat.indexOf('endobj', start) }); }
    const kop = n => { const o = objs.get(n); if (!o) return ''; const t = lat.slice(o.start, o.end < 0 ? undefined : o.end), si = t.indexOf('stream'); return si >= 0 ? t.slice(0, si) : t; };
    const inflate = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    async function stroom(n) {
      const o = objs.get(n); if (!o) return new Uint8Array();
      const t = lat.slice(o.start, o.end), si = t.indexOf('stream'); if (si < 0) return new Uint8Array();
      let s = o.start + si + 6; if (lat[s] === '\r') s++; if (lat[s] === '\n') s++;
      const L0 = t.slice(0, si).match(/\/Length\s+(\d+)(\s+0\s+R)?/);
      let L = L0 ? (L0[2] ? +kop(+L0[1]).trim() : +L0[1]) : NaN;
      if (!(L > 0)) L = lat.indexOf('endstream', s) - s;
      const raw = data.subarray(s, s + L);
      try { return /FlateDecode/.test(t.slice(0, si)) ? await inflate(raw) : raw; } catch { return new Uint8Array(); }
    }
    async function cmap(n) {
      const t = new TextDecoder('latin1').decode(await stroom(n)), m = new Map(), hex = h => parseInt(h, 16);
      const uni = h => { let s = ''; for (let i = 0; i + 4 <= h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return s; };
      for (const b of t.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const x of b[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) m.set(hex(x[1]), uni(x[2]));
      for (const b of t.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const x of b[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:<([0-9a-f]+)>|\[([^\]]*)\])/gi)) {
        const a = hex(x[1]), z = hex(x[2]);
        if (x[3]) { const base = hex(x[3]); for (let c = a; c <= z; c++) m.set(c, String.fromCharCode(base + c - a)); }
        else { const l = [...x[4].matchAll(/<([0-9a-f]+)>/gi)].map(y => uni(y[1])); for (let c = a; c <= z; c++) m.set(c, l[c - a] || ''); }
      }
      return m;
    }
    const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
    const paginas = [...objs.keys()].sort((a, b) => objs.get(a).start - objs.get(b).start).filter(n => /\/Type\s*\/Page\b/.test(kop(n)));
    const uit = [];
    for (const p of paginas) {
      const pb = kop(p), cm = pb.match(/\/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)/);
      if (!cm) continue;
      let rb = pb; const rr = pb.match(/\/Resources\s+(\d+)\s+0\s+R/); if (rr) rb = kop(+rr[1]);
      let fd = (rb.match(/\/Font\s*<<([^>]*)>>/) || [])[1]; const fr = rb.match(/\/Font\s+(\d+)\s+0\s+R/); if (!fd && fr) fd = kop(+fr[1]);
      const fonts = {};
      for (const m of (fd || '').matchAll(/\/([\w.+-]+)\s+(\d+)\s+0\s+R/g)) { const tu = kop(+m[2]).match(/\/ToUnicode\s+(\d+)\s+0\s+R/); fonts[m[1]] = tu ? await cmap(+tu[1]) : null; }
      let src = '';
      for (const m of cm[1].matchAll(/(\d+)\s+0\s+R/g)) src += new TextDecoder('latin1').decode(await stroom(+m[1])) + '\n';
      const re = /\s*(?:(\[)|(\])|<<|>>|<([0-9a-fA-F\s]*)>|\(((?:\\.|[^\\)])*)\)|(\/[^\s/[\]()<>]+)|([-+]?\d*\.?\d+)|([A-Za-z'"*]+)|(\S))/gy;
      let ctm = [1, 0, 0, 1, 0, 0], tm = ctm, tlm = ctm, font = null, lead = 0, args = [];
      const stapel = [], items = [];
      const tekst = k => {
        if (k.t === 'hex') { let s = ''; if (font) { for (let i = 0; i + 4 <= k.v.length; i += 4) s += font.get(parseInt(k.v.slice(i, i + 4), 16)) ?? ''; } else { for (let i = 0; i + 2 <= k.v.length; i += 2) s += String.fromCharCode(parseInt(k.v.slice(i, i + 2), 16)); } return s; }
        return k.v.replace(/\\(\d{1,3}|.)/g, (_, c) => /^\d/.test(c) ? String.fromCharCode(parseInt(c, 8)) : ({ n: '\n', r: '', t: ' ' }[c] ?? c));
      };
      const zet = s => { if (!s || !s.trim()) return; const q = mul(tm, ctm); items.push({ x: q[4], y: q[5], s }); };
      let m;
      while ((m = re.exec(src)) && m[0].length) {
        if (m[1]) { args.push('['); continue; }
        if (m[2]) { const i = args.lastIndexOf('['); const arr = args.slice(i + 1); args = args.slice(0, Math.max(0, i)); args.push({ t: 'arr', v: arr }); continue; }
        if (m[3] !== undefined) { args.push({ t: 'hex', v: m[3].replace(/\s/g, '') }); continue; }
        if (m[4] !== undefined) { args.push({ t: 'str', v: m[4] }); continue; }
        if (m[5]) { args.push({ t: 'name', v: m[5].slice(1) }); continue; }
        if (m[6]) { args.push({ t: 'num', v: +m[6] }); continue; }
        if (!m[7]) continue;
        const n = args.map(a => a?.v);
        switch (m[7]) {
          case 'q': stapel.push(ctm); break;
          case 'Q': ctm = stapel.pop() || [1, 0, 0, 1, 0, 0]; break;
          case 'cm': if (n.length >= 6) ctm = mul(n.slice(-6), ctm); break;
          case 'BT': tm = tlm = [1, 0, 0, 1, 0, 0]; break;
          case 'Tf': font = fonts[args[0]?.v] || null; break;
          case 'Tm': if (n.length >= 6) tm = tlm = n.slice(-6); break;
          case 'Td': tlm = mul([1, 0, 0, 1, n[0], n[1]], tlm); tm = tlm; break;
          case 'TD': lead = -n[1]; tlm = mul([1, 0, 0, 1, n[0], n[1]], tlm); tm = tlm; break;
          case 'TL': lead = n[0]; break;
          case 'T*': tlm = mul([1, 0, 0, 1, 0, -lead], tlm); tm = tlm; break;
          case "'": tlm = mul([1, 0, 0, 1, 0, -lead], tlm); tm = tlm; zet(tekst(args[args.length - 1])); break;
          case 'Tj': zet(tekst(args[args.length - 1])); break;
          case 'TJ': if (args[0]?.t === 'arr') zet(args[0].v.filter(a => a?.t === 'hex' || a?.t === 'str').map(tekst).join('')); break;
        }
        args = [];
      }
      // Lines: pieces at (almost) the same height, from top to bottom (PDF y goes up), left to right
      const lijnen = [];
      for (const it of items.sort((a, b) => b.y - a.y || a.x - b.x)) { const l = lijnen.find(r => Math.abs(r.y - it.y) < 3); if (l) l.items.push(it); else lijnen.push({ y: it.y, items: [it] }); }
      for (const l of lijnen) { l.items.sort((a, b) => a.x - b.x); l.items.forEach(i => { i.s = i.s.replace(/\s+/g, ' ').trim(); }); l.tekst = plak(l.items.map(i => i.s)); }
      uit.push(lijnen.filter(l => l.tekst));
    }
    return uit;
  }
  // The service report: its fields, and the lines under "Bevindingen" and "Werkzaamheden"
  // Field labels of the partner's report: with a colon (current format) or without (older format, e.g. "Bezoek datum").
  // A label without a colon only counts as the first piece of a line, so a column heading ("Monteur") is never a field.
  const RAPPORT_LABELS = {
    serviceorder: ['Serviceorder:', 'Serviceorder nummer', 'Serviceordernummer'], machine: ['Machine:'], serienummer: ['Serienummer:'],
    bezocht: ['Bezocht op:', 'Bezoek datum', 'Bezoekdatum', 'Datum'], starttijd: ['Starttijd:'], werktijd: ['Werktijd:'], monteur: ['Monteur:', 'Monteur'],
    aanleiding: ['Aanleiding:'], referentie: ['Uw referentie:'],
  };
  const ALLE_LABELS = new Set([...Object.values(RAPPORT_LABELS).flat(), 'Klantnummer', 'Naam', 'Adres', 'Plaats', 'Telefoon', 'Contactpersoon', 'Service email', 'Service telefoon', 'Serviceadres', 'Printdatum'].map(s => s.toLowerCase()));
  // Where a section of the report ends: the next section, the signature or the partner's footer
  const SECTIE_EINDE = /^(bevindingen|werkzaamheden|probleem:|diagnose:|oplossing:|opmerkingen:|handtekening|gebruikte materialen|materialen\b|artikel(nummer|nr)?\b|onderdelen\b|opmerkingen klant|getekend door|niet ondertekend|reden niet ondertekend|signature|eskens\b|p\.o\. box|\[)/i;
  // Raise when the reader changes: external werkbonnen read with an older version are read again when opened
  const RAPPORT_VERSIE = 5;
  const ARTIKELCODE =/^(?=.*\d)[A-Z0-9][A-Z0-9./_-]{3,}$/i;
  const isDatumRegel = s => /^\d{1,2}[\s./-]+(\d{1,2}|[a-z]{3,9})[\s./-]+\d{2,4}$/i.test(s.trim());

  // The service report: its fields, the lines under "Bevindingen" and "Werkzaamheden", and the materials used
  async function leesRapport(data) {
    const paginas = await pdfLijnen(data);
    if (!paginas.length) return null;
    const lijnen = paginas.flat();
    // Only a service report counts (not e.g. a cost list as PDF)
    if (!lijnen.some(l => /service ?rapport|werkzaamheden|bevindingen|^probleem:|^oplossing:/i.test(l.tekst))) return null;
    const isLabel = s => /:$/.test(s) || ALLE_LABELS.has(s.toLowerCase());
    // A table heading ("Artikel Omschrijving Monteur Aantal") holds no fields
    const isTabelKop = l => l.items.some(i => /^(artikel|omschrijving|item|description)$/i.test(i.s));
    const veld = key => {
      for (const label of RAPPORT_LABELS[key]) {
        const metDubbelpunt = label.endsWith(':');
        for (const l of lijnen) {
          if (isTabelKop(l)) continue;
          // without a colon: the first piece of the line, or the first of a second column (far right of the previous piece)
          const i = l.items.findIndex((it, n) => it.s.toLowerCase() === label.toLowerCase() && (metDubbelpunt || n === 0 || it.x - l.items[n - 1].x > 120));
          if (i < 0) continue;
          const lx = l.items[i].x, rest = [];
          for (const it of l.items.slice(i + 1)) { if (isLabel(it.s) || (lx < 290 && it.x > 290 && rest.length)) break; rest.push(it.s); }
          const v = rest.join(' ').replace(/\s+\/\s+/g, ' / ').trim();
          if (v) return v;
        }
      }
      return '';
    };
    const vind = re => lijnen.findIndex(l => re.test(l.tekst));
    const sectie = vanRe => {
      const a = vind(vanRe); if (a < 0) return [];
      const uitL = [];
      for (const l of lijnen.slice(a + 1)) {
        if (SECTIE_EINDE.test(l.tekst)) break;
        if (l.items[0].x > 300 || /^\d+\s*\/\s*\d+$/.test(l.tekst) || isDatumRegel(l.tekst)) continue; // address block, page numbers, the signing date
        uitL.push(l.tekst);
      }
      while (uitL.length && /:$/.test(uitL[uitL.length - 1])) uitL.pop(); // a sub-heading with nothing under it
      return uitL;
    };
    // Materials used: the table under "Artikel(nummer) Omschrijving (Monteur) Aantal". A row has an article code and a
    // quantity in the "Aantal" column; the table ends at the next section (work done, signature, footer).
    const materialen = [];
    const ka = vind(/^artikel(nummer|nr)?\b/i);
    if (ka >= 0) {
      const kop = lijnen[ka], qx = (kop.items.find(it => /^(aantal|qty)$/i.test(it.s)) || kop.items[kop.items.length - 1]).x;
      for (const l of lijnen.slice(ka + 1)) {
        if (SECTIE_EINDE.test(l.tekst) || /^totaal/i.test(l.tekst)) break;
        const its = l.items.filter(i => i.s);
        const laatste = its[its.length - 1];
        if (its.length >= 2 && ARTIKELCODE.test(its[0].s) && /^\d+([.,]\d+)?$/.test(laatste.s) && laatste.x >= qx - 40)
          materialen.push({ code: its[0].s, omschrijving: its.slice(1, -1).map(i => i.s).join(' '), aantal: parseNum(laatste.s) });
        else if (its.length === 1) { const m = its[0].s.match(/^(\S+)\s+(.+?)\s+(\d+(?:[.,]\d+)?)$/); if (m && ARTIKELCODE.test(m[1])) materialen.push({ code: m[1], omschrijving: m[2], aantal: parseNum(m[3]) }); }
        // other lines (e.g. the labour line of the older format) are skipped
      }
    }
    const velden = Object.fromEntries(Object.keys(RAPPORT_LABELS).map(k => [k, veld(k)]));
    // Older format: "Configuratie: Corob | BP D410-32 | S0B2045" = brand, machine, serial number
    const conf = lijnen.find(l => /^configuratie:?$/i.test(l.items[0]?.s || ''));
    if (conf) {
      const delen = conf.items.slice(1).map(i => i.s).filter(Boolean);
      const sn = delen.length > 1 && /^(?=.*\d)[A-Z0-9-]{5,}$/i.test(delen[delen.length - 1]) ? delen.pop() : '';
      velden.machine ||= delen.join(' ');
      velden.serienummer ||= sn;
    }
    // Format 2022: the configuration in one piece, "Configuratie: S0B2045 / D410 3+13+16C Simultaan dispenser / Serienr: S0B2045"
    const conf2 = !conf && lijnen.find(l => /^s?-?configuratie:\s*\S/i.test(l.tekst));
    if (conf2) {
      const delen = conf2.tekst.replace(/^s?-?configuratie:\s*/i, '').split(/\s*[/,]\s*/).map(s => s.replace(/^(artikel\/?)?serie(nr|nummer)?:?\s*/i, '').trim()).filter(Boolean);
      velden.serienummer ||= [...delen].reverse().find(s => /^(?=.*\d)[A-Z0-9-]{5,}$/i.test(s)) || '';
      velden.machine ||= delen.find(s => /\s/.test(s) && /[a-z]/i.test(s)) || '';
    }
    // Older format: the labour line under the table holds start, end and hours ("400.Onderh16-04 09:0016-04 15:306,50")
    // and, glued to the description, the technician ("Onderhoud werkzaamhedenJeroen Roubos")
    if (ka >= 0) for (const l of lijnen.slice(ka + 1, ka + 6)) {
      const t = l.items[0]?.s || '', m = t.match(/(\d{2}-\d{2}) (\d{2}:\d{2})(\d{2}-\d{2}) (\d{2}:\d{2})(\d+[.,]\d{2})$/);
      if (!m) continue;
      velden.starttijd ||= m[2];
      velden.werktijd ||= `${m[5].replace('.', ',')} u.`;
      const mt = l.items.slice(1).map(i => i.s).join(' ').match(/[a-z]([A-ZÀ-Ý][\wÀ-ÿ'-]+(?: [A-ZÀ-Ý][\wÀ-ÿ'-]+)+)$/);
      if (mt) velden.monteur ||= mt[1];
      break;
    }
    // Format 2022: the labour row of the table has the technician in the "Monteur" column, the start "29-09 14:15"
    // and the hours in "Aantal"; the year comes from the print date
    if (ka >= 0) {
      const kop = lijnen[ka], kol = re => kop.items.find(it => re.test(it.s))?.x;
      const mx = kol(/^monteur$/i), ax = kol(/^(aantal|qty)$/i);
      for (const l of lijnen.slice(ka + 1, ka + 8)) {
        if (SECTIE_EINDE.test(l.tekst)) break;
        const start = l.items.find(i => /^\d{2}-\d{2} \d{2}:\d{2}$/.test(i.s));
        if (!start) continue;
        const mon = mx != null && l.items.find(i => Math.abs(i.x - mx) < 30 && /[a-z]\s+[A-Z]/.test(i.s));
        if (mon) velden.monteur ||= mon.s;
        velden.starttijd ||= start.s.slice(6);
        const uren = ax != null && l.items.find(i => Math.abs(i.x - ax) < 40 && /^\d+[.,]\d+$/.test(i.s));
        if (uren) velden.werktijd ||= `${uren.s.replace('.', ',')} u.`;
        if (!velden.bezocht) {
          const jaar = (lijnen.map(x => x.tekst.match(/\b\d{1,2}-\d{1,2}-(\d{4})\b/)).find(Boolean) || [])[1];
          if (jaar) velden.bezocht = `${start.s.slice(0, 5)}-${jaar}`;
        }
        break;
      }
    }
    // Format 2022 has "Probleem / Diagnose" (= findings) and "Oplossing" (= work done)
    const metKop = (kop, l) => l.length ? [kop, ...l] : [];
    let bevindingen = sectie(/^bevindingen:?$/i), werkzaamheden = sectie(/^werkzaamheden:?$/i);
    if (!bevindingen.length) bevindingen = [...metKop('Probleem:', sectie(/^probleem:$/i)), ...metKop('Diagnose:', sectie(/^diagnose:$/i))];
    if (!werkzaamheden.length) werkzaamheden = sectie(/^oplossing:$/i);
    // Format 2022 without headings: the free text under the table rows (up to the total and the signature) is the work done
    if (!bevindingen.length && !werkzaamheden.length && ka >= 0) {
      const kop = lijnen[ka], ax = kop.items.find(it => /^(aantal|qty)$/i.test(it.s))?.x ?? 400;
      const isRij = l => l.items.some(i => /^€/.test(i.s) || /^\d{2}-\d{2} \d{2}:\d{2}$/.test(i.s) || (i.x >= ax - 40 && /^\d+([.,]\d+)?$/.test(i.s)));
      let rijen = false;
      for (const l of lijnen.slice(ka + 1)) {
        if (SECTIE_EINDE.test(l.tekst) || /^totaal/i.test(l.tekst)) break;
        if (isRij(l)) { rijen = true; continue; }
        if (!rijen || l.items[0].x > 300 || isDatumRegel(l.tekst)) continue; // the task title above the rows
        werkzaamheden.push(l.tekst);
      }
    }
    const r = { velden, bevindingen, werkzaamheden, materialen };
    return r.bevindingen.length || r.werkzaamheden.length || materialen.length || Object.values(r.velden).some(Boolean) ? r : null;
  }

  // The partner's cost list as PDF (older format): "Item Description Date Qty Amount", then the lines, then the total
  async function leesKostenPdf(data) {
    const lijnen = (await pdfLijnen(data)).flat();
    const ki = lijnen.findIndex(l => l.items.some(i => /^(item|artikel)$/i.test(i.s)) && l.items.some(i => /^(amount|bedrag)$/i.test(i.s)));
    if (ki < 0) return null;
    const kolommen = lijnen[ki].items.map(i => ({ x: i.x, naam: sl(i.s) }));
    const kolom = x => kolommen.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a).naam;
    const naast = re => { for (const l of lijnen.slice(0, ki)) { const i = l.items.findIndex(it => re.test(it.s)); if (i >= 0 && l.items[i + 1]) return l.items[i + 1].s; } return ''; };
    const uit = { order: naast(/^order$/i), naam: naast(/^(name|naam)$/i), datum: datumIso(naast(/^(date|datum)$/i)), regels: [], totaal: null };
    // Amounts as "88,73", "1.234,50" or "€148,50"; a quantity is a plain number ("1,75"); other pieces in the row
    // (a technician, start and end times "29-09 14:15") belong to no amount or quantity column
    const isBedrag = s => /^€?\s?-?\d{1,3}([.\s]\d{3})*([.,]\d{2})$|^€?\s?-?\d+([.,]\d{2})?$/.test(s.trim());
    const bedrag = s => parseNum(String(s).replace(/[€\s]/g, ''));
    const isAantal = s => /^\d+([.,]\d+)?$/.test(s.trim());
    const BEDRAG_KOL = ['amount', 'bedrag'], AANTAL_KOL = ['qty', 'aantal'];
    for (const l of lijnen.slice(ki + 1)) {
      const its = l.items.filter(i => i.s);
      if (its.length === 1 && isBedrag(its[0].s) && BEDRAG_KOL.includes(kolom(its[0].x))) { uit.totaal = bedrag(its[0].s); break; }
      if (its.length < 3) { if (uit.regels.length) break; continue; }
      const r = {};
      for (const it of its) {
        let k = kolom(it.x);
        if (BEDRAG_KOL.includes(k) && !isBedrag(it.s)) continue;
        if (AANTAL_KOL.includes(k) && !isAantal(it.s)) continue;
        if (!BEDRAG_KOL.includes(k) && !AANTAL_KOL.includes(k) && /^€/.test(it.s)) k = BEDRAG_KOL.find(b => kolommen.some(c => c.naam === b)) || k;
        r[k] = (r[k] ? r[k] + ' ' : '') + it.s;
      }
      const b = r.amount ?? r.bedrag;
      // a line of free text in the table (e.g. "Onderhoud uitgevoerd volgens checklist …") has no quantity or amount
      if (b == null && (r.qty ?? r.aantal) == null) continue;
      uit.regels.push({ code: r.item || r.artikel || '', omschrijving: r.description || r.omschrijving || '', datum: datumIso(r.date || r.datum || ''), aantal: parseNum(r.qty || r.aantal || 1), bedrag: b != null ? bedrag(b) : null, bron: 'kostenlijst' });
    }
    if (uit.totaal == null && uit.regels.length) uit.totaal = round2(uit.regels.reduce((s, l) => s + (l.bedrag || 0), 0));
    return uit.regels.length ? uit : null;
  }

  /* ---------- Kosten: de kostenlijst van de partner gaat voor op de onderdelenlijst ---------- */
  // The part in our parts list with the same article number ("FF/1234567SP" also finds "1234567SP" or "1234567")
  function onderdeelVan(code) {
    const c = sl(code);
    if (c.length < 4) return null;
    return App.onderdelen.find(o => sl(o.artikelnr) === c) || App.onderdelen.find(o => sl(o.artikelnr).length >= 5 && c.includes(sl(o.artikelnr))) || null;
  }
  // Per line: the amount used and the parts list price for reference. A cost only comes from the partner's own cost list;
  // a line without an amount there (e.g. the materials of a service report when the mail has no cost list) has no
  // cost: the parts list price is only shown to compare. Only a line added here by hand from the parts list counts
  // at the parts list price.
  function kostenRegels(x) {
    return (x.regels || []).map(l => {
      const o = onderdeelVan(l.code), lijst = o ? round2(parseNum(o.prijs) * (l.aantal || 1)) : null;
      const uitKosten = l.bron !== 'onderdelenlijst' && l.bedrag != null;
      const handmatig = l.bron === 'onderdelenlijst' && lijst != null;
      return { ...l, onderdeel: o, lijst, bedragGebruikt: uitKosten ? l.bedrag : handmatig ? lijst : 0, bronGebruikt: uitKosten ? 'kostenlijst' : handmatig ? 'onderdelenlijst' : '' };
    });
  }
  // Total: the "Total" of the partner's cost list when every line came from it, else the sum of the amounts used
  function totaal(x) {
    const rs = kostenRegels(x);
    if (!rs.length || rs.every(r => !r.bronGebruikt)) return x.totaal ?? null; // no amount known at all
    return rs.every(r => r.bronGebruikt === 'kostenlijst') && x.totaal != null ? x.totaal : round2(rs.reduce((s, r) => s + r.bedragGebruikt, 0));
  }
  // Customer from a name ("Bezoek Klant X 07-12-2026"): the same name, else a unique customer whose name contains it
  function zoekKlant(naam) {
    const n = sl(naam);
    if (n.length < 3) return null;
    const gelijk = App.klanten.filter(k => sl(k.naam) === n);
    if (gelijk.length) return gelijk[0];
    const bevat = App.klanten.filter(k => sl(k.naam).includes(n) || (sl(k.naam).length >= 5 && n.includes(sl(k.naam))));
    return bevat.length === 1 ? bevat[0] : null;
  }
  // files: the dropped / chosen files. Returns the proposal for the import window.
  async function herken(files) {
    const mailBestand = files.find(Mail.isMail);
    const info = mailBestand ? await Mail.lees(mailBestand, true) : { bijlagen: [] };
    const losse = await Promise.all(files.filter(f => f !== mailBestand).map(async f => ({ naam: f.name, mime: f.type, data: new Uint8Array(await f.arrayBuffer()), inline: false })));
    const docs = [...(info.bijlagen || []).filter(b => !b.inline && !/^image\d*\.(png|jpe?g|gif)$/i.test(b.naam)), ...losse];
    const onderwerp = String(info.onderwerp || '').replace(/^((re|fw|fwd|tr|antw)\s*:\s*)+/i, '');
    let kosten = null;
    for (const d of docs.filter(d => /\.xlsx$/i.test(d.naam)).sort((a, b) => (/kost|cost|order/i.test(b.naam) ? 1 : 0) - (/kost|cost|order/i.test(a.naam) ? 1 : 0))) {
      try { kosten = await leesKosten(d.data); } catch (e) { console.warn('Kostenlijst', e); }
      if (kosten) break;
    }
    // Older format: the cost list is a PDF ("Item Description Date Qty Amount")
    if (!kosten) for (const d of docs.filter(d => /\.pdf$/i.test(d.naam))) {
      try { kosten = await leesKostenPdf(d.data); } catch (e) { console.warn('Kostenlijst (PDF)', e); }
      if (kosten) break;
    }
    const nummer = docs.map(d => (d.naam.match(/^(\d{5,})\b/) || [])[1]).find(Boolean) || '';
    // The service report: the PDF named after the werkbon number (else the first PDF)
    let rapport = null;
    for (const d of docs.filter(d => /\.pdf$/i.test(d.naam)).sort((a, b) => (nummer && b.naam.startsWith(nummer) ? 1 : 0) - (nummer && a.naam.startsWith(nummer) ? 1 : 0))) {
      try { rapport = await leesRapport(d.data); } catch (e) { console.warn('Servicerapport', e); }
      if (rapport) break;
    }
    // "Bezoek Klant X 07-12-2026", or just "Klant X 16 apr"
    const naamUitOnderwerp = (onderwerp.match(/^(?:bezoek|interventie|servicebezoek|service|onderhoud|werkbon|terugkoppeling)\s+(.+?)\s+\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/i) || [])[1]
      || onderwerp.replace(/\s+\d{1,2}([-/.]\d{1,2}([-/.]\d{2,4})?|\s+[a-z]{3,9}\.?(\s+\d{2,4})?)(\s.*)?$/i, '').trim(); // also "… 12 juli onderhoud"
    // The machine from the serial number in the report (the same dispenser in BOSS)
    const sn = rapport?.velden.serienummer || '';
    const machine = sn ? App.machines.find(m => m.serienummer && Driver.zelfdeSerie(m.serienummer, sn)) || null : null;
    const klant = zoekKlant(naamUitOnderwerp) || zoekKlant(kosten?.naam) || (machine ? klantById(machine.klantId) : null) || null;
    return {
      mailBestand, info, docs, kosten, rapport, onderwerp,
      partner: mailBestand ? partnerVan(info.van) : '',
      factuur: /\b(factuur|invoice|faktuur|rechnung|facture)\b/i.test(`${onderwerp} ${docs.map(d => d.naam).join(' ')}`),
      datum: datumIso(onderwerp) || datumIso(rapport?.velden.bezocht) || kosten?.regels.find(l => l.datum)?.datum || kosten?.datum || (info.datum ? info.datum.slice(0, 10) : today()),
      nummer: nummer || (rapport?.velden.serviceorder || '').split('/')[0].trim(), order: kosten?.order || '', klant, machine: machine && (!klant || machine.klantId === klant.id) ? machine : null, naamUitOnderwerp,
      // Without the partner's cost list: the materials of the report (priced from the parts list)
      regels: kosten?.regels?.length ? kosten.regels : (rapport?.materialen || []).map(mt => ({ ...mt, datum: '', bedrag: null, bron: 'servicerapport' })),
      totaal: kosten?.regels?.length ? kosten.totaal ?? null : null,
    };
  }

  /* ---------- Inlezen ---------- */
  // opties: { klantId, incidentId } when started from a customer or a to-do
  async function importeer(files, opties = {}) {
    files = [...files];
    if (!files.length) return;
    let p;
    try { p = await herken(files); } catch (e) { alert(`Deze bestanden konden niet gelezen worden: ${e.message}`); return; }
    // An invoice for a werkbon we already have: attach it there
    if (p.factuur) {
      const zoek = [p.nummer, p.order, ...(`${p.onderwerp} ${p.info.tekst || ''}`.match(/\b\d{6,}\b/g) || [])].filter(Boolean);
      const bij = lijst.find(x => zoek.includes(x.nummer) || zoek.includes(x.order));
      if (bij || lijst.length) return factuurVenster(p, bij);
    }
    return importVenster(p, opties);
  }
  async function bewaarDocumenten(x, p) {
    const nu = new Date().toISOString(), door = ikBen();
    if (p.mailBestand) await Store.put('fotos', { id: uid(), ouderType: 'extern', ouderId: x.id, rol: 'mail', blob: p.mailBestand, ext: extOf(p.mailBestand.name), naam: p.mailBestand.name, mime: p.mailBestand.type || '', datum: nu, door,
      mail: { onderwerp: p.info.onderwerp || '', van: p.info.van || '', aan: p.info.aan || '', datum: p.info.datum || null } });
    for (const d of p.docs) await Store.put('fotos', { id: uid(), ouderType: 'extern', ouderId: x.id, rol: 'document', blob: new Blob([d.data], { type: d.mime || '' }), ext: extOf(d.naam), naam: d.naam, mime: d.mime || '', datum: nu, door });
  }
  const machineOpties = (klantId, keuze) => `<option value="">— geen / algemeen —</option>${machinesOf(klantId).map(m => `<option value="${esc(m.id)}" ${m.id === keuze ? 'selected' : ''}>${esc(machineLabel(m))}</option>`).join('')}`;
  const todoOpties = (klantId, keuze, partner) => {
    const open = klantId ? Tijdlijn.openTodos(Tijdlijn.vanKlant(klantId), []).filter(t => t.status !== 'werkbon') : [];
    const voorstel = keuze || open.find(t => sl(t.i.todo.wie).includes(sl(partner)) && sl(partner))?.i.id || '';
    return { html: `<option value="">— niet koppelen —</option>${open.map(({ i }) => `<option value="${esc(i.id)}" ${i.id === voorstel ? 'selected' : ''}>${esc(Tijdlijn.ACTIE[i.todo.actie]?.label || 'To-do')}: ${esc(i.titel)}${i.todo.wie ? ' · ' + esc(i.todo.wie) : ''}</option>`).join('')}`, n: open.length };
  };
  // k: { regels, totaal } (an external werkbon or the proposal of the import window); bewerk: with a ✕ per line
  // The service report: its fields, findings and work done (max: only the first lines, for the import window)
  const RAPPORT_VELDEN = [['monteur', 'Monteur'], ['bezocht', 'Bezocht op'], ['starttijd', 'Starttijd'], ['werktijd', 'Werktijd'], ['aanleiding', 'Aanleiding'], ['machine', 'Machine'], ['serienummer', 'Serienummer']];
  function rapportHtml(r, max = 0) {
    if (!r) return '';
    const v = RAPPORT_VELDEN.filter(([key]) => r.velden?.[key]);
    const sectie = (kop, l) => l?.length ? `<div class="ext-rap-sec"><b>${kop}</b><ul>${(max ? l.slice(0, max) : l).map(s => `<li${/:$/.test(s) ? ' class="sub"' : ''}>${esc(s)}</li>`).join('')}${max && l.length > max ? `<li class="muted">… nog ${l.length - max} regels</li>` : ''}</ul></div>` : '';
    return `${v.length ? `<dl class="ext-rap-velden">${v.map(([key, l]) => `<div><dt>${l}</dt><dd>${esc(r.velden[key])}</dd></div>`).join('')}</dl>` : ''}${sectie('Bevindingen', r.bevindingen)}${sectie('Werkzaamheden', r.werkzaamheden)}`;
  }
  const regelsTabel = (k, bewerk = false) => {
    const rs = kostenRegels(k);
    if (!rs.length) return '';
    // No price anywhere (e.g. only a service report in the mail): just what was used, without cost or parts list price
    if (rs.every(r => !r.bronGebruikt) && totaal(k) == null) return `<table class="ext-regels"><thead><tr><th>Code</th><th>Omschrijving</th><th class="num">Aantal</th></tr></thead>
      <tbody>${rs.map(r => `<tr><td>${esc(r.code)}</td><td>${esc(r.omschrijving)}</td><td class="num">${fmtNum(r.aantal)}</td></tr>`).join('')}</tbody></table>
      <p class="small muted" style="margin-top:6px">De partner vermeldde geen prijzen voor dit bezoek.</p>`;
    const metLijst = rs.some(r => r.onderdeel);
    return `<table class="ext-regels"><thead><tr><th>Code</th><th>Omschrijving</th><th class="num">Aantal</th><th class="num">Kost</th>${metLijst ? '<th class="num" title="Prijs in de onderdelenlijst van BOSS Service, ter vergelijking">Onderdelenlijst</th>' : ''}${bewerk ? '<th></th>' : ''}</tr></thead>
    <tbody>${rs.map((r, n) => `<tr><td>${esc(r.code)}</td><td>${esc(r.omschrijving)}</td><td class="num">${fmtNum(r.aantal)}</td>
      <td class="num">${r.bronGebruikt ? `${fmtEur(r.bedragGebruikt)}${r.bronGebruikt === 'onderdelenlijst' ? ' <span class="ext-bron" title="Niet in de kostenlijst van de partner: prijs uit de onderdelenlijst">*</span>' : ''}` : '–'}</td>
      ${metLijst ? `<td class="num muted">${r.lijst != null ? `<span title="${esc(r.onderdeel.artikelnr)} · ${esc(r.onderdeel.omschrijving)}">${fmtEur(r.lijst)}</span>` : ''}</td>` : ''}
      ${bewerk ? `<td>${r.bron === 'onderdelenlijst' ? `<button type="button" class="link danger" data-ext-regelweg="${n}" aria-label="Regel verwijderen">✕</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="3">Totaal</td><td class="num">${totaal(k) != null ? fmtEur(totaal(k)) : '–'}</td>${metLijst ? '<td></td>' : ''}${bewerk ? '<td></td>' : ''}</tr></tfoot></table>
    <p class="small muted" style="margin-top:6px">Kost = het bedrag uit de kostenlijst van de partner. Zonder bedrag in de kostenlijst (of zonder kostenlijst) is er geen kost${metLijst ? '; de prijs uit de onderdelenlijst staat er enkel ter vergelijking' : ''}${rs.some(r => r.bronGebruikt === 'onderdelenlijst') ? '. * = regel die je zelf toevoegde uit de onderdelenlijst' : ''}.</p>`;
  };

  function importVenster(p, opties) {
    let klantId = opties.klantId || p.klant?.id || '';
    const m = openModal({
      title: 'Externe werkbon inlezen',
      body: `${p.mailBestand ? `<p class="muted" style="margin:-4px 0 8px">📧 ${esc(p.info.onderwerp || p.mailBestand.name)}${p.info.van ? ' · van ' + esc(p.info.van) : ''}${p.info.datum ? ' · ' + esc(fmtDateTime(p.info.datum)) : ''}</p>` : ''}
        <div class="grid two">
          <label class="field"><span>Partner</span><input data-x="partner" value="${esc(p.partner)}" placeholder="bv. Eskens"></label>
          <label class="field"><span>Bezoekdatum</span><input type="date" data-x="datum" value="${esc(p.datum)}"></label>
          <label class="field full"><span>Klant *${p.naamUitOnderwerp && !p.klant ? ` <span class="muted">(in de mail: ${esc(p.naamUitOnderwerp)})</span>` : ''}</span><select data-x="klantId"><option value="">— kies de klant —</option>${[...App.klanten].sort((a, b) => a.naam.localeCompare(b.naam)).map(k => `<option value="${esc(k.id)}" ${k.id === klantId ? 'selected' : ''}>${esc(k.naam)}${k.gemeente ? ' · ' + esc(k.gemeente) : ''}</option>`).join('')}</select></label>
          <label class="field"><span>Machine</span><select data-x="machineId">${machineOpties(klantId, p.machine?.id || '')}</select></label>
          <label class="field"><span>Werkbonnummer partner</span><input data-x="nummer" value="${esc(p.nummer)}"></label>
          <label class="field"><span>Ordernummer</span><input data-x="order" value="${esc(p.order)}"></label>
          <label class="field"><span>Koppelen aan to-do</span><select data-x="incidentId">${todoOpties(klantId, opties.incidentId, p.partner).html}</select></label>
        </div>
        ${p.rapport ? `<h3 class="ext-h">Servicerapport</h3>${rapportHtml(p.rapport, 6)}` : ''}
        ${p.regels.length ? `<h3 class="ext-h">${p.kosten?.regels?.length ? 'Kosten (uit de kostenlijst)' : 'Gebruikte materialen (uit het servicerapport)'}</h3>${regelsTabel({ regels: p.regels, totaal: p.totaal })}` : ''}
        <h3 class="ext-h">Originele documenten (worden ongewijzigd bewaard)</h3>
        <ul class="ext-docs">${p.mailBestand ? `<li>📧 ${esc(p.mailBestand.name)} <span class="muted">· de mail</span></li>` : ''}${p.docs.map(d => `<li>${/\.pdf$/i.test(d.naam) ? '📄' : /\.xlsx?$/i.test(d.naam) ? '📊' : '📎'} ${esc(d.naam)}</li>`).join('') || '<li class="muted">Geen bijlagen</li>'}</ul>`,
      foot: '<button type="button" class="btn" data-close>Annuleren</button><button type="button" class="btn primary" data-save>Bewaren</button>',
    });
    const v = n => m.el.querySelector(`[data-x="${n}"]`);
    v('klantId').addEventListener('change', () => { klantId = v('klantId').value; v('machineId').innerHTML = machineOpties(klantId, ''); v('incidentId').innerHTML = todoOpties(klantId, '', v('partner').value).html; });
    m.el.querySelector('[data-save]').addEventListener('click', async () => {
      if (!v('klantId').value) { toast('Kies de klant'); v('klantId').focus(); return; }
      const x = { id: uid(), partner: v('partner').value.trim() || 'Extern', klantId: v('klantId').value, machineId: v('machineId').value || null, datum: v('datum').value || today(),
        nummer: v('nummer').value.trim(), order: v('order').value.trim(),
        regels: p.regels || [], totaal: p.totaal ?? null, rapport: p.rapport || null, rapportGelezen: true, rapportVersie: RAPPORT_VERSIE, onderwerp: p.info.onderwerp || '', van: p.info.van || '', ontvangen: p.info.datum || null,
        door: ikBen(), aangemaakt: new Date().toISOString() };
      await Store.put('extern', x);
      await bewaarDocumenten(x, p);
      const iid = v('incidentId').value;
      if (iid) { const i = await DB.get('incidenten', iid); if (i) { i.externId = x.id; await Store.put('incidenten', i); await Tijdlijn.laad(); } }
      await laad();
      m.close();
      toast(`${titel(x)} bewaard bij ${klantById(x.klantId)?.naam || 'de klant'}`);
      naar(x.id);
    });
  }
  // An invoice: attach its mail and documents to the matching werkbon (proposed when found)
  function factuurVenster(p, bij) {
    const kandidaten = [...lijst].sort((a, b) => String(b.datum).localeCompare(String(a.datum)));
    const m = openModal({
      title: 'Factuur van een externe partner',
      body: `<p class="muted" style="margin:-4px 0 8px">📧 ${esc(p.info.onderwerp || p.mailBestand?.name || '')}</p>
        <label class="field"><span>Bij welke externe werkbon?</span><select data-f="id">${kandidaten.map(x => `<option value="${esc(x.id)}" ${x === bij ? 'selected' : ''}>${esc(titel(x))} · ${esc(klantById(x.klantId)?.naam || '')} · ${esc(fmtDate(x.datum))}${x.order ? ' · order ' + esc(x.order) : ''}</option>`).join('')}</select></label>
        <p class="small muted" style="margin:4px 0">De factuur wordt als document bij die werkbon bewaard.</p>
        <ul class="ext-docs">${p.mailBestand ? `<li>📧 ${esc(p.mailBestand.name)}</li>` : ''}${p.docs.map(d => `<li>📄 ${esc(d.naam)}</li>`).join('')}</ul>
        <p class="small muted">Is dit geen factuur maar een nieuwe werkbon? <button type="button" class="link" data-f-nieuw>Als nieuwe externe werkbon inlezen</button></p>`,
      foot: '<button type="button" class="btn" data-close>Annuleren</button><button type="button" class="btn primary" data-save>Factuur koppelen</button>',
    });
    const v = n => m.el.querySelector(`[data-f="${n}"]`);
    m.el.querySelector('[data-f-nieuw]').addEventListener('click', () => { m.close(); importVenster(p, {}); });
    m.el.querySelector('[data-save]').addEventListener('click', async () => {
      const x = lijst.find(y => y.id === v('id').value);
      if (!x) return;
      await bewaarDocumenten(x, p);
      await laad();
      m.close();
      toast(`Factuur gekoppeld aan ${titel(x)}`);
      naar(x.id);
    });
  }
  function kies(opties = {}) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.multiple = true; inp.accept = '.msg,.eml,.pdf,.xlsx,.xls,.docx,.jpg,.jpeg,.png,message/rfc822';
    inp.addEventListener('change', () => { if (inp.files.length) importeer(inp.files, opties); });
    inp.click();
  }
  // Drop zone: the Eskens mail from Outlook, or loose documents
  function dropZone(el, opties = {}) {
    if (!el) return;
    el.querySelector('[data-ext-dropbox]')?.addEventListener('click', () => kies(typeof opties === 'function' ? opties() : opties));
    const heeftBestanden = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    el.addEventListener('dragover', e => { if (!heeftBestanden(e) || e.target.closest('[data-mail-drop]')) return; e.preventDefault(); el.classList.add('ext-over'); });
    el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('ext-over'); });
    el.addEventListener('drop', e => { if (!heeftBestanden(e) || e.target.closest('[data-mail-drop]')) return; e.preventDefault(); el.classList.remove('ext-over'); importeer(e.dataTransfer.files, typeof opties === 'function' ? opties() : opties); });
  }

  /* ---------- Weergave ---------- */
  // A frame that always stays visible to drop the partner's mail or documents in (click = choose files)
  const sleepKader = (tekst = 'Sleep hier de mail of de documenten van een externe partner (bv. Eskens) om ze als externe werkbon te bewaren') =>
    `<button type="button" class="ext-dropbox" data-ext-dropbox><span class="ext-dropbox-ico" aria-hidden="true">📥</span><span><b>${esc(tekst)}</b><span class="s">Uit Outlook slepen (.msg of .eml), of losse PDF- en Excel-bestanden. Of klik om bestanden te kiezen.</span></span></button>`;
  function item(x) {
    const k = klantById(x.klantId), m = x.machineId ? machineById(x.machineId) : null;
    return `<a class="item" href="#/extern/${esc(x.id)}">
      <span><span class="t">🛠️ ${esc(titel(x))} · ${esc(k?.naam || 'Onbekende klant')}</span><br>
      <span class="s">${esc([fmtDate(x.datum), 'extern', m && machineTitel(m), x.order && 'order ' + x.order, x.rapport?.velden?.monteur, totaal(x) != null ? fmtEur(totaal(x)) : x.rapport?.velden?.werktijd && 'werktijd ' + x.rapport.velden.werktijd].filter(Boolean).join(' · '))}</span></span>
      <span class="r"><span class="badge st-ontvangen">Extern</span></span></a>`;
  }
  async function view(id) {
    await laad();
    const x = lijst.find(y => y.id === id);
    if (!x) { setView('<div class="empty">Externe werkbon niet gevonden. <a href="#/werkbonnen">Terug</a></div>'); return; }
    const k = klantById(x.klantId), docs = await documenten(x.id);
    // Read in before the service report was read: read it now from the stored PDF (once)
    // (also when it was read with an older version of the reader: then it is read again, once)
    if ((x.rapportVersie || 0) < RAPPORT_VERSIE) {
      const pdfs = docs.filter(d => /pdf/i.test(d.ext) && d.blob);
      let rapport = null;
      for (const d of pdfs) {
        try { rapport = await leesRapport(new Uint8Array(await d.blob.arrayBuffer())); } catch { rapport = null; }
        if (rapport) break;
      }
      x.rapport = rapport;
      // The cost list is read again too (Excel first, else PDF), so lines from an older reader are corrected;
      // parts added by hand from the parts list stay. Without a cost list: the materials from the report.
      let k = null;
      for (const d of docs.filter(d => /xlsx/i.test(d.ext) && d.blob)) { try { k = await leesKosten(new Uint8Array(await d.blob.arrayBuffer())); } catch { k = null; } if (k) break; }
      if (!k) for (const d of pdfs) { try { k = await leesKostenPdf(new Uint8Array(await d.blob.arrayBuffer())); } catch { k = null; } if (k) break; }
      const handmatig = (x.regels || []).filter(l => l.bron === 'onderdelenlijst');
      if (k) { x.regels = [...k.regels, ...handmatig]; x.totaal = k.totaal; x.order ||= k.order || ''; }
      else if (!(x.regels || []).some(l => l.bron === 'kostenlijst' || (l.bron == null && l.bedrag != null))) {
        x.regels = [...(rapport?.materialen || []).map(mt => ({ ...mt, datum: '', bedrag: null, bron: 'servicerapport' })), ...handmatig]; x.totaal = null;
      }
      if (rapport?.velden?.serviceorder && !x.nummer) x.nummer = rapport.velden.serviceorder.split('/')[0].trim();
      x.rapportGelezen = true; x.rapportVersie = RAPPORT_VERSIE;
      await Store.put('extern', x); await laad();
    }
    const gekoppeld = Tijdlijn.vanKlant(x.klantId).filter(i => i.externId === x.id);
    const heeftKostenlijst = (x.regels || []).some(l => l.bron === 'kostenlijst' || (l.bron == null && l.bedrag != null));
    const kostenKaart = `<section class="card"><h2>${heeftKostenlijst || !x.rapport ? 'Kosten' : 'Gebruikte materialen'} ${totaal(x) != null && (x.regels || []).length ? `<span class="step">${esc(fmtEur(totaal(x)))}</span>` : ''}</h2>
            ${regelsTabel(x, true) || `<p class="muted">${x.rapport ? 'Geen kostenlijst van de partner en geen materialen in het servicerapport.' : 'Geen kostenlijst van de partner gevonden.'} Voeg de kostenlijst toe als document (die gaat dan voor), of zet regels uit de onderdelenlijst.</p>`}
            <p style="margin-top:8px"><button type="button" class="btn small" data-ext-regel>＋ Regel uit de onderdelenlijst</button></p></section>`;
    const rapportKaart = x.rapport ? `<section class="card"><h2>Servicerapport ${x.rapport.velden?.serviceorder ? `<span class="step">${esc(x.rapport.velden.serviceorder)}</span>` : ''}</h2>${rapportHtml(x.rapport)}</section>` : '';
    setView(`<div class="ext-view" data-ext>
      <a class="terug" style="display:inline-block" href="#/werkbonnen">← Werkbonnen</a>
      <div class="page-head"><div><div class="kop-klein">Externe werkbon · ${esc(x.partner)}</div><h1>${esc(titel(x))}</h1>
        <p class="muted">${k ? `<a href="#/klant/${esc(k.id)}/werkbonnen">${esc(k.naam)}</a>` : 'Onbekende klant'} · bezoek ${esc(fmtDate(x.datum))}${x.ontvangen ? ` · ontvangen ${esc(fmtDateTime(x.ontvangen))}` : ''}</p></div>
        <div class="actions"><button type="button" class="btn" data-ext-doc>📎 Document toevoegen</button><button type="button" class="btn danger" data-ext-del>Verwijderen</button></div></div>
      <div class="cols">
        <div>
          <section class="card"><h2>Gegevens</h2><div class="grid two">
            <label class="field"><span>Partner</span><input data-e="partner" value="${esc(x.partner)}"></label>
            <label class="field"><span>Bezoekdatum</span><input type="date" data-e="datum" value="${esc(x.datum)}"></label>
            <label class="field full"><span>Klant</span><select data-e="klantId">${[...App.klanten].sort((a, b) => a.naam.localeCompare(b.naam)).map(kk => `<option value="${esc(kk.id)}" ${kk.id === x.klantId ? 'selected' : ''}>${esc(kk.naam)}</option>`).join('')}</select></label>
            <label class="field"><span>Machine</span><select data-e="machineId">${machineOpties(x.klantId, x.machineId)}</select></label>
            <label class="field"><span>Werkbonnummer partner</span><input data-e="nummer" value="${esc(x.nummer)}"></label>
            <label class="field"><span>Ordernummer</span><input data-e="order" value="${esc(x.order)}"></label>
            <label class="field"><span>Koppelen aan to-do</span><select data-e="todo">${gekoppeld.length ? `<option value="${esc(gekoppeld[0].id)}" selected>${esc(gekoppeld[0].titel)} (gekoppeld)</option><option value="">— loskoppelen —</option>` : todoOpties(x.klantId, '', x.partner).html}</select></label>
          </div></section>
          ${heeftKostenlijst ? kostenKaart + rapportKaart : rapportKaart + kostenKaart}
        </div>
        <div>
          <section class="card" data-ext-zone><h2>Originele documenten <span class="step">${docs.length}</span></h2>
            <div class="list">${docs.map(d => `<div class="item"><span><span class="t">${d.rol === 'mail' ? '📧' : /pdf/i.test(d.ext) ? '📄' : /xls/i.test(d.ext) ? '📊' : '📎'} ${esc(d.mail?.onderwerp || d.naam)}</span><br>
              <span class="s">${esc([d.rol === 'mail' ? 'de mail' : d.naam !== (d.mail?.onderwerp || d.naam) ? d.naam : '', d.mail?.van && 'van ' + d.mail.van, fmtDateTime(d.mail?.datum || d.datum)].filter(Boolean).join(' · '))}</span></span>
              <span class="r"><button type="button" class="btn small" data-ext-open="${esc(d.id)}">Openen</button><button type="button" class="btn small ghost" data-ext-weg="${esc(d.id)}" aria-label="Document verwijderen">✕</button></span></div>`).join('') || '<div class="empty">Geen documenten.</div>'}</div>
            <p class="small muted" style="margin-top:8px">Sleep hier nog een document of mail op (bv. de factuur).</p></section>
        </div>
      </div></div>`);
    const root = $('[data-ext]');
    const bewaar = async () => { await Store.put('extern', x); await laad(); };
    root.querySelectorAll('[data-e]').forEach(el => el.addEventListener('change', async () => {
      const f = el.dataset.e, val = el.type === 'checkbox' ? el.checked : el.value.trim();
      if (f === 'todo') {
        for (const i of gekoppeld) { delete i.externId; await Store.put('incidenten', i); }
        if (val) { const i = await DB.get('incidenten', val); if (i) { i.externId = x.id; await Store.put('incidenten', i); } }
        await Tijdlijn.laad(); toast(val ? 'Gekoppeld aan de to-do: die is nu afgehandeld' : 'Losgekoppeld van de to-do'); return view(id);
      }
      x[f] = val;
      if (f === 'klantId') { x.machineId = null; }
      await bewaar();
      if (['klantId', 'nummer', 'partner'].includes(f)) view(id); else toast('Bewaard');
    }));
    // Lines from our parts list (when the partner's cost list does not have them); the cost list always goes first
    root.querySelector('[data-ext-regel]').addEventListener('click', () => kiesOnderdeel(async o => {
      x.regels = [...(x.regels || []), { code: o.artikelnr, omschrijving: o.omschrijving, datum: x.datum, aantal: 1, bedrag: null, bron: 'onderdelenlijst' }];
      await bewaar(); view(id);
    }));
    root.querySelectorAll('[data-ext-regelweg]').forEach(b => b.addEventListener('click', async () => {
      x.regels = x.regels.filter((_, n) => n !== +b.dataset.extRegelweg); await bewaar(); view(id);
    }));
    root.querySelector('[data-ext-doc]').addEventListener('click', () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
      inp.addEventListener('change', () => voegToe(x, inp.files));
      inp.click();
    });
    const zone = root.querySelector('[data-ext-zone]');
    zone.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); zone.classList.add('ext-over'); } });
    zone.addEventListener('dragleave', e => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('ext-over'); });
    zone.addEventListener('drop', e => { if (!e.dataTransfer?.files.length) return; e.preventDefault(); zone.classList.remove('ext-over'); voegToe(x, e.dataTransfer.files); });
    root.querySelectorAll('[data-ext-open]').forEach(b => b.addEventListener('click', () => Mail.open(b.dataset.extOpen)));
    root.querySelectorAll('[data-ext-weg]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('Dit document verwijderen bij deze externe werkbon?')) return;
      await Store.del('fotos', b.dataset.extWeg); view(id);
    }));
    root.querySelector('[data-ext-del]').addEventListener('click', async () => {
      if (!confirm(`${titel(x)} en de bewaarde documenten verwijderen? In Outlook blijft de mail gewoon staan.`)) return;
      for (const d of docs) await Store.del('fotos', d.id);
      for (const i of gekoppeld) { delete i.externId; await Store.put('incidenten', i); }
      await Store.del('extern', x.id); await laad(); await Tijdlijn.laad();
      toast('Externe werkbon verwijderd');
      location.hash = k ? `#/klant/${k.id}/werkbonnen` : '#/werkbonnen';
    });
  }
  // Choose a part from our parts list
  function kiesOnderdeel(gekozen) {
    const m = openModal({
      title: 'Regel uit de onderdelenlijst',
      body: `<input class="search" type="search" placeholder="Zoek op artikelnummer of omschrijving" data-oq style="width:100%;margin-bottom:8px"><div class="list" data-ol style="max-height:50vh;overflow:auto"></div>`,
      foot: '<button type="button" class="btn" data-close>Annuleren</button>',
    });
    const teken = () => {
      const q = norm(m.el.querySelector('[data-oq]').value.trim());
      const l = App.onderdelen.filter(o => !q || q.split(/\s+/).every(w => norm(`${o.artikelnr} ${o.omschrijving}`).includes(w))).slice(0, 100);
      m.el.querySelector('[data-ol]').innerHTML = l.map(o => `<button type="button" class="item" data-o="${esc(o.id)}"><span><span class="t">${esc(o.omschrijving)}</span><br><span class="s">${esc(o.artikelnr)}</span></span><span class="r num">${fmtEur(o.prijs)}</span></button>`).join('') || '<div class="empty">Geen onderdelen gevonden (Onderdelen en prijzen onder ☰).</div>';
    };
    teken();
    m.el.querySelector('[data-oq]').addEventListener('input', teken);
    m.el.querySelector('[data-ol]').addEventListener('click', e => { const b = e.target.closest('[data-o]'); if (!b) return; const o = App.onderdelen.find(y => y.id === b.dataset.o); m.close(); if (o) gekozen(o); });
    setTimeout(() => m.el.querySelector('[data-oq]').focus(), 30);
  }
  // Extra documents (e.g. the invoice) as they are: a mail keeps its subject. A cost list of the partner replaces
  // the cost lines (it goes first), also when lines from the parts list were added before.
  async function voegToe(x, files) {
    for (const f of files) {
      if (/\.xlsx$/i.test(f.name)) {
        let k = null; try { k = await leesKosten(new Uint8Array(await f.arrayBuffer())); } catch { k = null; }
        if (k?.regels.length) { x.regels = k.regels; x.totaal = k.totaal ?? null; x.order ||= k.order || ''; await Store.put('extern', x); await laad(); toast('Kosten overgenomen uit de kostenlijst van de partner'); }
      }
      const info = Mail.isMail(f) ? await Mail.lees(f) : null;
      await Store.put('fotos', { id: uid(), ouderType: 'extern', ouderId: x.id, rol: info ? 'mail' : 'document', blob: f, ext: extOf(f.name), naam: f.name, mime: f.type || '', datum: new Date().toISOString(), door: ikBen(),
        ...(info ? { mail: { onderwerp: info.onderwerp || '', van: info.van || '', aan: info.aan || '', datum: info.datum || null } } : {}) });
    }
    toast(files.length === 1 ? 'Document toegevoegd' : `${files.length} documenten toegevoegd`);
    view(x.id);
  }

  return { totaal, samenvatting, kostenRegels, onderdeelVan, sleepKader, pdfLijnen, leesRapport, leesKostenPdf, laad, alle, vanKlant, vanMachine, documenten, titel, item, view, importeer, kies, dropZone, herken, leesKosten };
})();
