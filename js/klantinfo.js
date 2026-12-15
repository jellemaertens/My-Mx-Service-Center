// Klant info: de rij van de klant in "Opvolging onderhoud MYMX.xlsx" (werkblad "Onderhouden",
// SharePoint › Diensten › General › MyMx › Servicebeheer › Onderhouden MY-MX).
// Het Excel-bestand blijft de bron: BOSS Service leest het via de met OneDrive gesynchroniseerde map
// en schrijft enkel de cellen terug die je wijzigt (js/xlsx.js).
const Klantinfo = (() => {
  const BLAD = 'Onderhouden';
  const BESTAND = 'Opvolging onderhoud MYMX.xlsx';
  const ondersteund = 'showOpenFilePicker' in window;
  let handle = null, toegang = false, cache = null, fout = '';
  let alleJaren = false; // Onderhouden: by default only the last 4 years

  async function laad() {
    const rec = await DB.get('sync', 'klantinfo').catch(() => null);
    handle = rec?.handle || null; toegang = false; fout = '';
    if (handle) { try { toegang = (await handle.queryPermission({ mode: 'readwrite' })) === 'granted'; } catch { fout = 'Het bestand is niet meer bereikbaar. Kies het opnieuw.'; } }
  }
  async function kies() {
    let h;
    try { [h] = await window.showOpenFilePicker({ id: 'boss-klantinfo', types: [{ description: 'Excel-werkmap', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }] }); }
    catch (e) { if (e?.name !== 'AbortError') toast('Het bestand kon niet geopend worden.'); return false; }
    try {
      const wbk = await Xlsx.open(await (await h.getFile()).arrayBuffer(), BLAD);
      if (wbk.bladNaam.toLowerCase() !== BLAD.toLowerCase()) { alert(`In "${h.name}" staat geen werkblad "${BLAD}". Kies "${BESTAND}".`); return false; }
    } catch (e) { alert(`"${h.name}" kon niet gelezen worden: ${e.message}`); return false; }
    if ((await h.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await h.requestPermission({ mode: 'readwrite' })) !== 'granted') { toast('Zonder toestemming kan BOSS Service het bestand niet aanpassen.'); }
    await zetHandle(h, true);
    toast(`Klant info gekoppeld aan ${h.name}`);
    syncTick();
    return true;
  }
  async function zetHandle(h, bewaar) { handle = h; toegang = true; cache = null; fout = ''; vorigeLm = null; syncFout = ''; if (bewaar) await DB.put('sync', { id: 'klantinfo', handle: h }); }
  async function ontkoppel() { await DB.del('sync', 'klantinfo'); handle = null; toegang = false; cache = null; }
  async function geefToegang() {
    try { toegang = (await handle.requestPermission({ mode: 'readwrite' })) === 'granted'; } catch { fout = 'Het bestand is niet meer bereikbaar. Kies het opnieuw.'; }
    return toegang;
  }

  /* ---------- Lezen ---------- */
  const sleutel = s => norm(s).replace(/[^a-z0-9]/g, '');
  async function lees() {
    const f = await handle.getFile();
    if (cache && cache.lm === f.lastModified && cache.size === f.size) return cache;
    const buf = await f.arrayBuffer();
    const wbk = await Xlsx.open(buf, BLAD);
    // Header row: the row with "Site" (within the first 10 rows)
    let kopRij = 0;
    for (let r = 1; r <= 10 && !kopRij; r++) for (const [ref, c] of wbk.cellen) if (+ref.replace(/^[A-Z]+/, '') === r && sleutel(c.waarde) === 'site') { kopRij = r; break; }
    if (!kopRij) throw new Error(`Geen kopregel met "Site" gevonden in het werkblad "${BLAD}".`);
    const kop = [];
    for (const [ref, c] of wbk.cellen) if (+ref.replace(/^[A-Z]+/, '') === kopRij && String(c.waarde).trim()) kop.push({ kol: Xlsx.kolomNr(ref), letter: ref.replace(/\d+$/, ''), naam: String(c.waarde).trim() });
    kop.sort((a, b) => a.kol - b.kol);
    const kolVan = re => kop.find(k => re.test(k.naam));
    const kSite = kolVan(/^site$/i), kNr = kolVan(/^klantnr/i);
    const rijen = [];
    for (let r = kopRij + 1; r <= wbk.maxRij; r++) {
      const site = String(wbk.cellen.get(`${kSite.letter}${r}`)?.waarde ?? '').trim();
      if (!site) continue;
      rijen.push({ rij: r, site, nr: String(wbk.cellen.get(`${kNr?.letter}${r}`)?.waarde ?? '').trim() });
    }
    // Style of date cells per column (for a date typed in an empty cell)
    const datumKol = new Map();
    for (const [ref, c] of wbk.cellen) if (c.datum && +ref.replace(/^[A-Z]+/, '') > kopRij) { const l = ref.replace(/\d+$/, ''); if (!datumKol.has(l)) datumKol.set(l, c.s); }
    cache = { lm: f.lastModified, size: f.size, naam: f.name, wbk, kop, kopRij, rijen, datumKol, login: await leesLogin(buf, wbk.bladen) };
    return cache;
  }
  const cel = (c, letter, rij) => c.wbk.cellen.get(`${letter}${rij}`);

  // Worksheet "Login PC('s)": per shop the PIN code and/or password of the PC (read only).
  // Result: Map(name key → { winkel, velden: [{ naam, waarde }] }) with only the filled-in columns that have a heading.
  async function leesLogin(buf, bladen) {
    const login = new Map();
    const naam = (bladen || []).find(n => /^login\s*pc/i.test(String(n).trim()));
    if (!naam) return login;
    try {
      const w = await Xlsx.open(buf, naam);
      const rijVan = ref => +ref.replace(/^[A-Z]+/, '');
      let kopRij = 0;
      for (let r = 1; r <= 10 && !kopRij; r++) for (const [ref, c] of w.cellen) if (rijVan(ref) === r && /^(winkel|site|klant)$/.test(sleutel(c.waarde))) { kopRij = r; break; }
      if (!kopRij) return login;
      const kop = [];
      for (const [ref, c] of w.cellen) if (rijVan(ref) === kopRij && String(c.waarde).trim()) kop.push({ kol: Xlsx.kolomNr(ref), letter: ref.replace(/\d+$/, ''), naam: String(c.waarde).trim() });
      kop.sort((a, b) => a.kol - b.kol);
      const kW = kop.find(x => /^(winkel|site|klant)$/.test(sleutel(x.naam)));
      for (let r = kopRij + 1; r <= w.maxRij; r++) {
        const winkel = String(w.cellen.get(`${kW.letter}${r}`)?.waarde ?? '').trim();
        if (!winkel) continue;
        const velden = kop.filter(x => x !== kW).map(x => ({ naam: x.naam, waarde: String(w.cellen.get(`${x.letter}${r}`)?.waarde ?? '').trim() })).filter(x => x.waarde);
        if (velden.length) login.set(sleutel(winkel), { winkel, velden });
      }
    } catch (e) { console.warn('Login PC', e); }
    return login;
  }
  // The login of a customer: the same shop name as the Excel row or as the customer; else word by word, because the
  // two worksheets write names differently ("Colora Brugge St-Kruis" ↔ "Colora Brugge I st-kruis M1",
  // "Colora Charleroi" ↔ "Colora Gozée ( Charleroi)", "Sint Pieters Leeuw" ↔ "St-Pieters-Leeuw",
  // "Gent St-Amandsb" ↔ "Gent I (…) st amandsberg"). Every word of the login name must be in the shop name
  // (as the start of a word, or inside a longer word); with several fits the most specific counts, a tie gives none.
  // ("M1"/"M2" count: "Colora Roeselare M2" in the login sheet is only for the row of machine M2)
  const STOPWOORDEN = new Set(['de', 'den', 'het', 's', 'i', 'ii', 'iii', 'bv', 'bvba', 'nv']);
  const woorden = s => norm(s).replace(/\b(sint|saint)\b/g, 'st').split(/[^a-z0-9]+/).filter(w => w && !STOPWOORDEN.has(w));
  const woordPast = (w, s) => s === w || s.startsWith(w) || (w.length >= 4 && s.includes(w));
  function loginVan(c, r, k) {
    const namen = [r?.site, k.naam].filter(Boolean);
    for (const n of namen) if (c.login.has(sleutel(n))) return c.login.get(sleutel(n));
    for (const n of namen) {
      const sw = woorden(n);
      const passen = [...c.login.values()].map(l => ({ l, lw: woorden(l.winkel) })).filter(({ lw }) => lw.length && lw.every(w => sw.some(s => woordPast(w, s))));
      const max = Math.max(0, ...passen.map(p => p.lw.length));
      const beste = passen.filter(p => p.lw.length === max);
      if (beste.length === 1) return beste[0].l;
    }
    return null;
  }

  // The row of a customer: linked by hand (site name), else same customer number + name, else the name alone
  function zoekRij(c, k) {
    if (k.klantinfoSite) { const r = c.rijen.find(x => x.site === k.klantinfoSite); if (r) return r; }
    const nr = sleutel(k.nummer), naam = sleutel(k.naam);
    const metNr = nr ? c.rijen.filter(x => sleutel(x.nr) === nr) : [];
    return metNr.find(x => sleutel(x.site) === naam) || (metNr.length === 1 ? metNr[0] : null) || c.rijen.find(x => sleutel(x.site) === naam) || null;
  }

  /* ---------- Weergave ---------- */
  const GROEPEN = [
    ['Contact', /^(site|adres|postcode|plaats|telefoon|gsm|taal|e-?mail|klantnr|openingsuren|sluitingsdag|type pos|zelfstandige)/i],
    ['Onderhouden', /^oh\s*\d{4}/i],
    ['Contract', /contract|^status|^service$|gerekend|herhaalbezoek|^sc\b/i],
    ['MY-MX', /my-?mx|firmware|innovatint|licentie|installatie|colorants|internet|aankoop|^pomp/i],
    ['Vervangingen', /vervanging/i],
    ['Schudders', /schudder/i],
  ];
  // Columns of the Excel file that are not shown in Klant info (they stay in the file, unchanged)
  // (compared without spaces, punctuation and capitals; the SC column for any year, e.g. "SC 2024 GF ?" or "SC 2025 GF ?")
  const VERBORGEN_NAMEN = new Set(['Aankoop nieuwe machine ?', 'Service contract ontvangen?', 'Service', 'Gerekend 2014', 'Herhaalbezoek 2014', 'Licentie nr. innovatint M2', 'Vorig contr. schudder'].map(n => norm(n).replace(/[^a-z0-9]/g, '')));
  const VERBORGEN = { has: sleutelNaam => VERBORGEN_NAMEN.has(sleutelNaam) || /^sc\d{4}gf$/.test(sleutelNaam) };
  // Whole cards that are not shown (their columns stay in the file, unchanged)
  const VERBORGEN_GROEPEN = new Set(['Schudders']);
  const groepVan = naam => (GROEPEN.find(([, re]) => re.test(naam)) || ['Overige'])[0];
  const veldId = k => `ki-${k.letter}`;

  async function html(k, bewerk = false) {
    if (!ondersteund && !handle) return '<div class="empty"><strong>Klant info vraagt Edge of Chrome op een pc</strong>Op dit toestel kan een browser het Excel-bestand niet openen.</div>';
    if (!handle) return `<div class="empty"><strong>Koppel het klantenbestand</strong>
      De klantgegevens komen uit <b>${BESTAND}</b> (SharePoint › Diensten › General › MyMx › Servicebeheer › <b>Onderhouden MY-MX</b>).
      <ol class="small" style="margin:8px 0 12px;padding-left:18px"><li>Open die map in SharePoint en klik op <b>Synchroniseren</b> (of <b>Snelkoppeling toevoegen aan Mijn bestanden</b>).</li><li>Klik hieronder op <b>Bestand kiezen</b> en kies <b>${BESTAND}</b> in de gesynchroniseerde map.</li></ol>
      <button type="button" class="btn primary" data-ki-kies>Bestand kiezen</button></div>`;
    if (fout) return `<div class="empty"><strong>Klant info</strong>${esc(fout)}<p><button type="button" class="btn primary" data-ki-kies>Bestand opnieuw kiezen</button></p></div>`;
    if (!toegang) return `<div class="empty"><strong>Toegang tot het klantenbestand</strong>De browser vraagt opnieuw toestemming om <b>${esc(handle.name)}</b> te lezen en aan te passen.<p><button type="button" class="btn primary" data-ki-toegang>Toegang geven</button></p></div>`;
    let c;
    try { c = await lees(); }
    catch (e) { return `<div class="empty"><strong>Het klantenbestand kon niet gelezen worden</strong>${esc(e.message)}. Is OneDrive actief en is het bestand gesynchroniseerd?<p><button type="button" class="btn" data-ki-opnieuw>Opnieuw proberen</button> <button type="button" class="btn" data-ki-kies>Ander bestand kiezen</button></p></div>`; }
    const r = zoekRij(c, k);
    const bron = `<p class="small muted ki-bron">Uit <b>${esc(c.naam)}</b>, werkblad ${esc(c.wbk.bladNaam)}${r ? `, rij ${r.rij}` : ''} · bijgewerkt ${esc(fmtDateTime(new Date(c.lm).toISOString()))}${r ? ' · ⇄ adres, postcode, plaats, telefoon, GSM, e-mail, openingsuren en sluitingsdag lopen gelijk met de klantgegevens in BOSS' : ''}</p>
      ${syncFout ? `<p class="small" style="color:var(--danger)">⚠ ${esc(syncFout)}</p>` : ''}`;
    if (!r) return `<div class="empty"><strong>Geen rij gevonden voor ${esc(k.naam)}</strong>In ${esc(c.naam)} staat geen site met klantnummer ${esc(k.nummer || '–')} en deze naam. Kies de juiste rij:</div>
      <label class="field" style="margin-top:12px;max-width:520px"><span>Rij in het klantenbestand</span><select data-ki-rij><option value="">—</option>${c.rijen.map(x => `<option value="${esc(x.site)}">${esc(x.site)}${x.nr ? ' · nr. ' + esc(x.nr) : ''}</option>`).join('')}</select></label>${bron}`;

    const jaar = new Date().getFullYear();
    const ohKol = c.kop.find(x => new RegExp(`^oh\\s*${jaar}$`, 'i').test(x.naam));
    const ohNu = ohKol ? String(cel(c, ohKol.letter, r.rij)?.waarde ?? '') : '';
    const perGroep = new Map();
    for (const kk of c.kop) {
      if (VERBORGEN.has(sleutel(kk.naam))) continue;
      const g = groepVan(kk.naam); (perGroep.get(g) || perGroep.set(g, []).get(g)).push(kk);
    }
    const volgorde = [...GROEPEN.map(g => g[0]), 'Overige'].filter(g => perGroep.has(g) && !VERBORGEN_GROEPEN.has(g));
    const waarde = kk => String(cel(c, kk.letter, r.rij)?.waarde ?? '');
    const veld = kk => {
      const ce = cel(c, kk.letter, r.rij), v = waarde(kk);
      if (bewerk && !ce?.formule) return `<label class="field ki-veld"><span>${esc(kk.naam)}</span><input id="${veldId(kk)}" data-ki-veld="${kk.letter}" value="${esc(v)}" ${ce?.datum || c.datumKol.has(kk.letter) ? 'placeholder="d-m-jjjj"' : ''}></label>`;
      return `<div class="ki-veld"><dt>${esc(kk.naam)}${ce?.formule ? ' <span class="muted">(formule)</span>' : ''}</dt><dd>${v ? esc(v) : '<span class="muted">–</span>'}</dd></div>`;
    };
    const jaarVan = kk => +((kk.naam.match(/\d{4}/) || [0])[0]);
    const groep = g => {
      let velden = perGroep.get(g), wissel = '';
      if (g === 'Onderhouden') {
        // Only the last 4 years up to this year (the older ones behind a link)
        const opJaar = [...velden].sort((a, b) => jaarVan(a) - jaarVan(b));
        const totNu = opJaar.filter(kk => jaarVan(kk) <= jaar);
        const recent = (totNu.length ? totNu : opJaar).slice(-4);
        const ouder = opJaar.filter(kk => !recent.includes(kk) && jaarVan(kk) < jaarVan(recent[0]));
        velden = alleJaren ? opJaar : opJaar.filter(kk => !ouder.includes(kk));
        if (ouder.length && !bewerk) wissel =`<button type="button" class="link small" data-ki-jaren>${alleJaren ? 'Enkel de laatste 4 jaar tonen' : `Oudere jaren tonen (${jaarVan(ouder[0])}–${jaarVan(ouder[ouder.length - 1])})`}</button>`;
        if (!bewerk) return `<section class="card"><h2>Onderhouden ${wissel}</h2><div class="ki-jaren">${velden.map(kk => { const v = waarde(kk); const j = jaarVan(kk); return `<div class="ki-jaar${v ? '' : ' leeg'}${j === jaar ? ' nu' : ''}"><b>${esc(j)}</b><span>${v ? esc(v) : '–'}</span></div>`; }).join('')}</div></section>`;
      }
      // MY-MX: also the PC login from the worksheet "Login PC" (only the filled-in fields; read only; PIN and password
      // are hidden until you click them)
      const lg = g === 'MY-MX' ? loginVan(c, r, k) : null;
      const loginHtml = lg ? lg.velden.map(x =>
        `<div class="ki-veld"><dt>${esc(x.naam)} <span class="muted">(Login PC)</span></dt><dd><button type="button" class="link ki-geheim" data-ki-geheim="${esc(x.waarde)}" title="Klik om te tonen">••••••••</button></dd></div>`).join('') : '';
      return `<section class="card"><h2>${esc(g)}${wissel ? ' ' + wissel : ''}</h2><dl class="ki-grid">${velden.map(veld).join('')}${loginHtml}</dl></section>`;
    };
    // Map with a pin on the shop's address (Adres, Postcode, Plaats of the Excel row; else the customer in BOSS)
    const kolW = re => { const kk = c.kop.find(x => re.test(x.naam)); return kk ? waarde(kk).trim() : ''; };
    const straat = kolW(/^adres$/i) || k.adres || '', pc = kolW(/^postcode$/i) || k.postcode || '', plaats = kolW(/^plaats$/i) || k.gemeente || '';
    const adres = [straat, [pc, plaats].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const kaart = `<section class="card ki-kaart"><h2>Locatie${adres ? ` <a class="link small" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(adres)}" target="_blank" rel="noopener">Openen in Google Maps ↗</a>` : ''}</h2>
      ${adres ? `<iframe title="Kaart: ${esc(adres)}" src="https://maps.google.com/maps?q=${encodeURIComponent(adres)}&z=15&hl=nl&output=embed" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe><p class="small muted">${esc(adres)}</p>`
        : '<div class="empty small">Geen adres bekend voor deze klant.</div>'}</section>`;
    // Two columns: left Contact, MY-MX and Vervangingen; right the map, then Onderhouden, Contract and the rest
    const links = ['Contact', 'MY-MX', 'Vervangingen'].filter(g => volgorde.includes(g));
    const rechts = ['Onderhouden', 'Contract', ...volgorde].filter((g, i, a) => volgorde.includes(g) && !links.includes(g) && a.indexOf(g) === i);
    return `<div class="row ki-balk">
        ${bewerk ? `${ohKol ? `<button type="button" class="btn" data-ki-oh="${ohKol.letter}">✓ Onderhoud ${jaar} vandaag${ohNu ? ' (staat al op ' + esc(ohNu) + ')' : ''}</button>` : ''}${!gelijk(r.site, k.naam) ? `<button type="button" class="btn" data-ki-naam title="De naam in BOSS is &quot;${esc(k.naam)}&quot;, in Excel (kolom Site) &quot;${esc(r.site)}&quot;">Naam uit Excel overnemen: ${esc(r.site)}</button>` : ''}<span class="spacer"></span><button type="button" class="btn" data-ki-annuleer>Annuleren</button><button type="button" class="btn primary" data-ki-bewaar>Bewaren in Excel</button>`
          : '<span class="spacer"></span><button type="button" class="btn primary" data-ki-bewerk>Bewerken</button>'}
      </div>
      ${bewerk ? '<p class="muted small ki-uitleg">Pas de velden aan en klik op Bewaren: enkel de gewijzigde cellen worden in het Excel-bestand geschreven.</p>' : ''}
      <div class="ki-top"><div class="ki-groepen ki-kolom">${links.map(groep).join('')}</div><div class="ki-groepen ki-kolom">${kaart}${rechts.map(groep).join('')}</div></div>
      ${bron}
      ${(await DB.get('sync', 'klantinfo-vorige').catch(() => null)) ? '<p class="small muted"><button type="button" class="link" data-ki-herstel>Laatste wijziging ongedaan maken</button> (zet de versie van vóór de laatste keer bewaren terug)</p>' : ''}`;
  }

  /* ---------- Schrijven ---------- */
  // wijzigingen: [{ letter, waarde, oud }] for one row. Cells a colleague changed meanwhile are not overwritten.
  async function schrijf(k, wijzigingen) {
    const r = await schrijfMeer([{ k, wijzigingen }]);
    if (r.zonderRij.length) throw new Error('De rij van deze klant staat niet meer in het bestand.');
    return r;
  }
  // Several customers in one save: [{ k, wijzigingen }] → { geschreven, conflicten, gelukt: Set("klantId|letter"), zonderRij }
  async function schrijfMeer(items) {
    const oud = cache;
    const f = await handle.getFile();
    let c = oud;
    const conflicten = [], gelukt = new Set(), zonderRij = [];
    if (!oud || oud.lm !== f.lastModified || oud.size !== f.size) {
      cache = null; c = await lees();
    }
    const lijst = [], perRef = new Map();
    for (const { k, wijzigingen } of items) {
      const r = zoekRij(c, k);
      if (!r) { zonderRij.push(k); continue; }
      for (const w of wijzigingen) {
        const ref = `${w.letter}${r.rij}`, nu = String(c.wbk.cellen.get(ref)?.waarde ?? '');
        if (nu !== w.oud && nu !== w.waarde) { conflicten.push({ klant: k.naam, naam: c.kop.find(x => x.letter === w.letter)?.naam || w.letter, nu, jij: w.waarde }); continue; }
        gelukt.add(`${k.id}|${w.letter}`);
        if (nu === w.waarde || perRef.has(ref)) continue; // (two BOSS customers on the same row: the cell once)
        const ce = c.wbk.cellen.get(ref);
        const cw = { ref, waarde: w.waarde, alsDatum: !!(ce?.datum || (!ce?.waarde && c.datumKol.has(w.letter))), stijl: c.datumKol.get(w.letter) || '' };
        perRef.set(ref, cw); lijst.push(cw);
      }
    }
    if (!lijst.length) return { geschreven: 0, conflicten, gelukt, zonderRij };
    const blob = await Xlsx.bewaar(c.wbk, lijst);
    // Keep the version from before this save, to undo it
    await DB.put('sync', { id: 'klantinfo-vorige', blob: new Blob([await f.arrayBuffer()], { type: blob.type }), datum: new Date().toISOString(), naam: f.name });
    const w = await handle.createWritable();
    await w.write(blob);
    await w.close();
    cache = null;
    return { geschreven: lijst.length, conflicten, gelukt, zonderRij };
  }

  /* ---------- Klantgegevens in beide richtingen synchroniseren ---------- */
  // The same customer data lives in BOSS (Klantgegevens bewerken, the header, werkbonnen) and in the Excel row.
  // Per field this device remembers both values at the last sync ([excel, boss]):
  // changed only in Excel → BOSS takes it; changed only in BOSS → written to the Excel cell;
  // changed on both sides → the Excel file wins. The very first time the Excel value wins (when it has one);
  // that first time nothing is written to Excel.
  const SYNC_VELDEN = [['adres', /^adres$/i], ['postcode', /^postcode$/i], ['gemeente', /^(plaats|gemeente)$/i], ['telefoon', /^telefoon$/i],
    ['gsm', /^gsm$/i], ['email', /^e-?mail$/i], ['openingsuren', /^openingsuren$/i], ['sluitingsdag', /^sluitingsdag/i]];
  const BASIS_ID = 'klantinfo-basis';
  let syncBezig = false, vorigeLm = null, syncFout = '', syncLaatst = 0;
  const gekoppeld = () => !!(handle && toegang && !fout);
  // Only extra spaces differ (e.g. "Buitensingel  6a" in Excel): the same value
  const gelijk = (a, b) => String(a ?? '').replace(/\s+/g, ' ').trim() === String(b ?? '').replace(/\s+/g, ' ').trim();

  async function syncKlanten({ klantIds = null } = {}) {
    if (!gekoppeld() || syncBezig) return { naarBoss: 0, naarExcel: 0, bestand: false };
    syncBezig = true;
    try {
      const c = await lees();
      const bestandAnders = vorigeLm !== null && vorigeLm !== `${c.lm}:${c.size}`;
      const kol = SYNC_VELDEN.map(([veld, re]) => [veld, c.kop.find(x => re.test(x.naam))]).filter(([, x]) => x);
      const basis = (await DB.get('sync', BASIS_ID).catch(() => null)) || { id: BASIS_ID, klanten: {} };
      const naarBoss = [], items = [];
      for (const k of App.klanten) {
        if (klantIds && !klantIds.includes(k.id)) continue;
        const r = zoekRij(c, k);
        if (!r) continue;
        let b = basis.klanten[k.id];
        if (!b || b._site !== r.site) b = basis.klanten[k.id] = { _site: r.site }; // linked to another row: start over
        const nieuw = {}, wijz = [];
        for (const [veld, x] of kol) {
          const E = String(cel(c, x.letter, r.rij)?.waarde ?? '').trim(), B = String(k[veld] ?? '').trim();
          if (!b[veld]) { // first time
            if (E && !gelijk(E, B)) { nieuw[veld] = E; b[veld] = [E, E]; } else b[veld] = [E, B];
            continue;
          }
          const [be, bb] = b[veld], eAnders = !gelijk(E, be), bAnders = !gelijk(B, bb);
          if (eAnders) { if (!gelijk(E, B)) nieuw[veld] = E; b[veld] = [E, gelijk(E, B) ? B : E]; }
          else if (bAnders) wijz.push({ letter: x.letter, waarde: B, oud: E, veld });
        }
        if (Object.keys(nieuw).length) { Object.assign(k, nieuw); naarBoss.push(k); }
        if (wijz.length) items.push({ k, wijzigingen: wijz });
      }
      for (const k of naarBoss) await Store.put('klanten', k);
      const nieuweKlanten = klantIds || !magNieuweKlanten() ? 0 : await nieuweUitExcel(c, kol, basis);
      let naarExcel = 0;
      if (items.length) {
        try {
          const r = await schrijfMeer(items);
          naarExcel = r.geschreven;
          for (const { k, wijzigingen } of items) for (const w of wijzigingen) if (r.gelukt.has(`${k.id}|${w.letter}`)) basis.klanten[k.id][w.veld] = [w.waarde, w.waarde];
          syncFout = '';
        } catch (e) {
          // e.g. the file is open in Excel on this pc: try again at the next sync (the bases stay as they were)
          syncFout = `Klantgegevens konden niet in ${handle.name} geschreven worden${e.name === 'NoModificationAllowedError' || /lock|in gebruik|in use/i.test(e.message) ? ' (is het bestand open in Excel op deze pc?)' : ''}. Nieuwe poging bij de volgende synchronisatie.`;
          console.warn('Klant info sync', e);
        }
      }
      await DB.put('sync', basis);
      const nu = cache || await lees();
      vorigeLm = `${nu.lm}:${nu.size}`;
      syncLaatst = Date.now();
      if (naarBoss.length || nieuweKlanten) await loadCache();
      return { naarBoss: naarBoss.length, naarExcel, nieuweKlanten, bestand: bestandAnders };
    } catch (e) {
      console.warn('Klant info sync', e);
      return { naarBoss: 0, naarExcel: 0, nieuweKlanten: 0, bestand: false };
    } finally { syncBezig = false; }
  }

  // New rows in the Excel file become new customers in BOSS, linked to their row. Only active sites (column Status
  // "Actief"): stopped or non-active sites are skipped. No new customer when BOSS probably has it already: a customer
  // with the same name, or with the same customer number that has no row of its own (link that one by hand in Klant info).
  // The id comes from the row, so two devices create the same customer; a customer that was created once is never
  // created again on this device (deleting it in BOSS stays deleted). Not written to the old apps (only when used there).
  // Only when this device has all customers. Right after installing (or before the shared machines folder has been
  // read) the list is still empty or incomplete: then every row would become a copy of an existing customer.
  function magNieuweKlanten() {
    return App.klanten.length > 0 && !MapSync.nietKlaar();
  }

  // Customers made from an Excel row (id "ki-…") while this device did not have the shared customers yet are copies of
  // an existing customer. They are merged into that customer: it takes over the link to the Excel row and to the
  // Werkbonnen-app and the fields it lacks; the machines, werkbonnen, incidents and external werkbonnen of the copy
  // move to it; the copy is removed (also in the shared folder, so the other devices remove it too).
  // Only an unambiguous match counts: the same name (and the same customer number when both have one), or else the
  // same customer number and the same name without a machine tag ("Colora Ninove" ↔ "Colora Ninove M1"), with
  // exactly one customer that fits.
  const zonderTag = s => sleutel(String(s ?? '').replace(/\s+[MW]\d+\b.*$/i, ''));
  async function voegDubbelsSamen() {
    const klanten = await DB.getAll('klanten');
    const isKopie = k => k.bron === 'klantenbestand' && String(k.id).startsWith('ki-');
    const echte = klanten.filter(k => !isKopie(k));
    const paren = [];
    for (const kopie of klanten.filter(isKopie)) {
      const nr = sleutel(kopie.nummer);
      let kand = echte.filter(o => sleutel(o.naam) === sleutel(kopie.naam) && (!nr || !sleutel(o.nummer) || sleutel(o.nummer) === nr));
      if (!kand.length && nr) kand = echte.filter(o => sleutel(o.nummer) === nr && zonderTag(o.naam) === zonderTag(kopie.naam));
      if (kand.length === 1) paren.push([kopie, kand[0]]);
    }
    if (!paren.length) return 0;
    const naar = new Map(paren.map(([kopie, echt]) => [kopie.id, echt.id]));
    await Store.stilletjes(async () => {
      const bijgewerkt = [];
      for (const [kopie, echt] of paren) {
        let anders = false;
        for (const [v, w] of Object.entries(kopie)) {
          if (['id', '_t', 'bron', 'aangemaakt', 'uit', 'hierT', 'appGewijzigd'].includes(v) || w == null || w === '') continue;
          if (v === 'werkbonAppId' && (w === echt.id || echt.werkbonAppId)) continue;
          if (echt[v] == null || echt[v] === '') { echt[v] = w; anders = true; }
        }
        if (anders) bijgewerkt.push(echt);
      }
      if (bijgewerkt.length) await Store.bulkPut('klanten', bijgewerkt);
      for (const store of ['machines', 'werkbonnen', 'incidenten', 'extern']) {
        const recs = (await DB.getAll(store)).filter(r => naar.has(r.klantId));
        for (const r of recs) r.klantId = naar.get(r.klantId);
        if (recs.length) await Store.bulkPut(store, recs);
      }
      for (const [kopie] of paren) await Store.del('klanten', kopie.id);
    });
    // This device's Excel sync base and its list of customers made from Excel now point to the existing customer
    const basis = await DB.get('sync', BASIS_ID).catch(() => null);
    if (basis) {
      for (const [van, nr] of naar) if (basis.klanten?.[van]) { basis.klanten[nr] ||= basis.klanten[van]; delete basis.klanten[van]; }
      for (const [site, id] of Object.entries(basis.aangemaakt || {})) if (naar.has(id)) basis.aangemaakt[site] = naar.get(id);
      await DB.put('sync', basis);
    }
    if ((App.settings.recenteKlanten || []).some(id => naar.has(id))) {
      App.settings.recenteKlanten = [...new Set(App.settings.recenteKlanten.map(id => naar.get(id) || id))];
      await saveSettings();
    }
    await loadCache();
    return paren.length;
  }

  async function nieuweUitExcel(c, kol, basis) {
    const zoek = re => c.kop.find(x => re.test(x.naam));
    const kStatus = zoek(/^status$/i), kType = zoek(/^type pos/i), kZelf = zoek(/^zelfstandige/i);
    const w = (x, r) => x ? String(cel(c, x.letter, r.rij)?.waarde ?? '').trim() : '';
    basis.aangemaakt ||= {};
    for (const k of App.klanten) if (k.bron === 'klantenbestand' && k.klantinfoSite) basis.aangemaakt[k.klantinfoSite] ||= k.id;
    const metRij = new Set(), zonderRij = [];
    for (const k of App.klanten) { const r = zoekRij(c, k); if (r) metRij.add(r.rij); else zonderRij.push(k); }
    const namen = new Set(App.klanten.map(k => sleutel(k.naam)));
    const nieuw = [];
    for (const r of c.rijen) {
      if (metRij.has(r.rij) || basis.aangemaakt[r.site]) continue;
      if (kStatus && !/^actief$/i.test(w(kStatus, r))) continue;
      if (namen.has(sleutel(r.site)) || (r.nr && zonderRij.some(k => sleutel(k.nummer) === sleutel(r.nr)))) continue;
      const id = `ki-${sleutel(r.site).slice(0, 50)}${r.nr ? '-' + sleutel(r.nr) : ''}`;
      if (App.klanten.some(k => k.id === id) || nieuw.some(k => k.id === id)) continue;
      const type = w(kType, r).replace(/['’`]+$/, ''), zelf = w(kZelf, r);
      const k = { id, nummer: r.nr, naam: r.site, groep: type ? type + (zelf ? ` (${zelf})` : '') : '', land: 'BE', contact: '', btw: '',
        klantinfoSite: r.site, bron: 'klantenbestand', aangemaakt: new Date().toISOString() };
      const b = basis.klanten[id] = { _site: r.site };
      for (const [veld, x] of kol) { const E = w(x, r); k[veld] = E; b[veld] = [E, E]; }
      basis.aangemaakt[r.site] = id;
      nieuw.push(k); namen.add(sleutel(r.site));
    }
    if (nieuw.length) await Store.stilletjes(() => Store.bulkPut('klanten', nieuw));
    return nieuw.length;
  }

  /* ---------- Voor het opvolgingsoverzicht ---------- */
  // Per BOSS customer with a row: status, service contract and maintenance (OH <year> columns). null when not linked.
  // onderhoud: 'gedaan' (a value in OH <this year>), 'geen' ("gn onderhoud …"), 'tedoen' (active with a contract, still empty), '' (not applicable)
  const datumUit = s => { const m = String(s).match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/); if (!m) return null; const j = +m[3] < 100 ? 2000 + +m[3] : +m[3]; const d = new Date(j, +m[2] - 1, +m[1]); return isNaN(d) ? null : d; };
  async function overzicht() {
    if (!gekoppeld()) return null;
    let c;
    try { c = await lees(); } catch { return null; }
    const jaar = new Date().getFullYear();
    const zoek = re => c.kop.find(x => re.test(x.naam));
    const kStatus = zoek(/^status$/i), kContract = zoek(/^servicecontract$/i);
    const ohKols = c.kop.map(x => ({ x, j: +((x.naam.match(/^oh\s*(\d{4})$/i) || [])[1] || 0) })).filter(o => o.j).sort((a, b) => b.j - a.j);
    const w = (x, r) => x ? String(cel(c, x.letter, r.rij)?.waarde ?? '').trim() : '';
    const geen = v => /^(gn|geen|niet)\b/i.test(v);
    const per = new Map();
    for (const k of App.klanten) {
      const r = zoekRij(c, k);
      if (!r) continue;
      const status = w(kStatus, r), contract = w(kContract, r);
      const actief = !kStatus || /^actief$/i.test(status);
      const metContract = !kContract || /^(ja|yes|oui|j)\b/i.test(contract);
      const oh = ohKols.filter(o => o.j <= jaar).map(o => ({ jaar: o.j, waarde: w(o.x, r) })).filter(o => o.waarde);
      const nu = oh.find(o => o.jaar === jaar)?.waarde || '';
      const laatste = oh.find(o => !geen(o.waarde)) || null; // last real maintenance
      per.set(k.id, {
        site: r.site, status, actief, contract, metContract, ohNu: nu,
        // Nothing in "OH <this year>" for an active customer: still to do (with or without a service contract)
        onderhoud: nu ? (geen(nu) ? 'geen' : 'gedaan') : (actief ? 'tedoen' : ''),
        ohNuDatum: nu && !geen(nu) ? datumUit(nu) : null,
        laatsteOh: laatste ? { jaar: laatste.jaar, waarde: laatste.waarde, datum: datumUit(laatste.waarde) } : null,
      });
    }
    return { per, jaar, heeftOhNu: ohKols.some(o => o.j === jaar), bestand: c.naam };
  }

  // Every 30 s and when the window gets focus: changes on either side, and a changed Excel file is shown right away
  async function syncTick() {
    if (document.visibilityState !== 'visible') return;
    const r = await syncKlanten();
    if (r.nieuweKlanten) toast(`${r.nieuweKlanten} ${r.nieuweKlanten === 1 ? 'nieuwe klant' : 'nieuwe klanten'} uit het klantenbestand (Excel)`);
    if (r.naarBoss || r.nieuweKlanten || r.bestand) await MapSync.onChange?.();
  }
  setInterval(syncTick, 30000);
  window.addEventListener('focus', () => syncTick());
  async function herstel() {
    const v = await DB.get('sync', 'klantinfo-vorige');
    if (!v) return false;
    const w = await handle.createWritable();
    await w.write(v.blob); await w.close();
    await DB.del('sync', 'klantinfo-vorige');
    cache = null;
    return true;
  }

  function bind(root, k, herteken) {
    const bewerken = b => herteken(b);
    root.querySelector('[data-ki-kies]')?.addEventListener('click', async () => { if (await kies()) herteken(false); });
    root.querySelector('[data-ki-toegang]')?.addEventListener('click', async () => { await geefToegang(); await syncKlanten(); herteken(false); });
    root.querySelector('[data-ki-opnieuw]')?.addEventListener('click', () => { cache = null; herteken(false); });
    root.querySelector('[data-ki-bewerk]')?.addEventListener('click', () => bewerken(true));
    root.querySelector('[data-ki-jaren]')?.addEventListener('click', () => { alleJaren = !alleJaren; bewerken(!!root.querySelector('[data-ki-bewaar]')); });
    root.querySelector('[data-ki-annuleer]')?.addEventListener('click', () => bewerken(false));
    root.querySelector('[data-ki-rij]')?.addEventListener('change', async e => {
      if (!e.target.value) return;
      await Store.stilletjes(async () => { k.klantinfoSite = e.target.value; await Store.put('klanten', k); });
      await loadCache(); await syncKlanten({ klantIds: [k.id] }); herteken(false);
    });
    const opslaan = async (wijz, knop) => {
      if (knop) { knop.disabled = true; knop.textContent = 'Bewaren…'; }
      try {
        const r = await schrijf(k, wijz);
        await syncKlanten({ klantIds: [k.id] }); // the customer data in BOSS follows right away
        if (r.conflicten.length) alert(`Niet bewaard, want een collega wijzigde intussen dezelfde cel(len):\n\n${r.conflicten.map(x => `• ${x.naam}: nu "${x.nu}" (jij: "${x.jij}")`).join('\n')}\n\nDe andere wijzigingen (${r.geschreven}) zijn wel bewaard.`);
        else toast(r.geschreven ? `${r.geschreven} ${r.geschreven === 1 ? 'cel' : 'cellen'} bewaard in ${handle.name}` : 'Niets gewijzigd');
        herteken(false);
      } catch (e) {
        if (knop) { knop.disabled = false; knop.textContent = 'Bewaren in Excel'; }
        alert(`Bewaren in het Excel-bestand lukte niet: ${e.message}${e.name === 'NoModificationAllowedError' || /lock|in gebruik|in use/i.test(e.message) ? '\n\nIs het bestand geopend in Excel op deze pc? Sluit het en probeer opnieuw.' : ''}`);
      }
    };
    root.querySelector('[data-ki-bewaar]')?.addEventListener('click', e => {
      const wijz = [...root.querySelectorAll('[data-ki-veld]')].map(i => ({ letter: i.dataset.kiVeld, waarde: i.value.trim(), oud: i.defaultValue }))
        .filter(w => w.waarde !== w.oud.trim());
      opslaan(wijz, e.currentTarget);
    });
    // The customer's name in BOSS becomes the Site of its Excel row (the link stays: it goes by the site name). Saved as a
    // normal change, so the Werkbonnen-app and the colleagues get the new name too.
    root.querySelector('[data-ki-naam]')?.addEventListener('click', async e => {
      const knop = e.currentTarget;
      const c = await lees(), r = zoekRij(c, k);
      if (!r || !confirm(`De naam in BOSS wordt "${r.site}" (nu "${k.naam}"), zoals in ${c.naam}. Doorvoeren?`)) return;
      knop.disabled = true;
      k.klantinfoSite = r.site;
      k.naam = r.site;
      await Store.put('klanten', k);
      await loadCache();
      toast(`Naam aangepast: ${r.site}`);
      // (no new drawing: the fields being edited keep what was typed)
      knop.remove();
      for (const h of document.querySelectorAll('.klant-kop h1, main h1')) if (h.textContent.trim() && !h.closest('.modal')) { h.textContent = r.site; break; }
    });
    for (const b of root.querySelectorAll('[data-ki-geheim]')) b.addEventListener('click', () => {
      const toon = b.textContent.startsWith('•');
      b.textContent = toon ? b.dataset.kiGeheim : '••••••••';
      b.title = toon ? 'Klik om te verbergen' : 'Klik om te tonen';
    });
    // (only while editing) fills in today in "OH <this year>"; it is written to Excel with "Bewaren in Excel"
    root.querySelector('[data-ki-oh]')?.addEventListener('click', e => {
      const letter = e.currentTarget.dataset.kiOh, inp = root.querySelector(`[data-ki-veld="${letter}"]`);
      const d = new Date(), vandaag = `${d.getDate()}-${d.getMonth() + 1}-${d.getFullYear()}`;
      if (inp) {
        if (inp.value.trim() && !confirm(`Voor ${d.getFullYear()} staat al "${inp.value.trim()}". Vervangen door ${vandaag}?`)) return;
        inp.value = vandaag; inp.focus();
        toast('Datum ingevuld. Klik op Bewaren in Excel.');
        return;
      }
      const r = zoekRij(cache, k), oud = String(cel(cache, letter, r.rij)?.waarde ?? '');
      if (oud && !confirm(`Voor ${d.getFullYear()} staat al "${oud}". Vervangen door ${vandaag}?`)) return;
      opslaan([{ letter, waarde: vandaag, oud }], e.currentTarget);
    });
    root.querySelector('[data-ki-herstel]')?.addEventListener('click', async () => {
      if (!confirm('De versie van vóór de laatste keer bewaren terugzetten? Wijzigingen die collega\'s intussen maakten, gaan dan ook verloren.')) return;
      if (await herstel()) { toast('Vorige versie teruggezet'); herteken(false); }
    });
  }

  // Row in Instellingen
  function instellingen() {
    if (!ondersteund) return '';
    return `<div class="map-rij"><div><div class="t" style="font-weight:700">Klantenbestand (Klant info)</div>
      <div class="small muted">${handle ? `📄 ${esc(handle.name)}${toegang ? '' : ' · <b>toegang nodig</b>'}` : `Nog niet gekozen · ${BESTAND} in Servicebeheer › Onderhouden MY-MX`}</div></div>
      <div class="acts">${handle ? '<button type="button" class="btn small" data-ki-inst-kies>Ander bestand</button><button type="button" class="btn small danger" data-ki-inst-los>Ontkoppelen</button>' : '<button type="button" class="btn small primary" data-ki-inst-kies>Bestand kiezen</button>'}</div></div>`;
  }

  return { laad, kies, ontkoppel, zetHandle, html, bind, instellingen, lees, schrijf, zoekRij, syncKlanten, syncTick, voegDubbelsSamen, gekoppeld, overzicht, SYNC_VELDEN, get handle() { return handle; }, get syncFout() { return syncFout; } };
})();
