// Driverdatabase: HA Dispenser Insights in BOSS Service.
// De volledige tool draait op de pagina Dispensers (insights/insights.html, met een brug naar deze app).
// Na elke scan van de share stuurt ze de gezondheid per winkel (zoals "Machine overview · all shops");
// BOSS Service bewaart die per back-upmap, koppelt ze aan de dispenser met hetzelfde serienummer en
// toont ze bij de machine, in de werkbon en op het overzicht.
const Driver = (() => {
  let perMap = new Map(); // back-up folder on the share -> latest health
  const sleutel = s => norm(s).replace(/[^a-z0-9]/g, '');

  async function laad() { perMap = new Map((await DB.getAll('driverdata')).map(d => [d.id, d])); }
  const alle = () => [...perMap.values()];
  const vanMachine = m => (m?.driverMap && perMap.get(m.driverMap)) || null;
  const rood = d => (d?.punten || []).filter(p => p.lvl === 'crit').length;
  const oranje = d => (d?.punten || []).filter(p => p.lvl === 'warn').length;
  const machineVanMap = map => App.machines.find(m => m.driverMap === map) || null;

  // Same dispenser: the serial numbers match, or one ends with the other (e.g. "883211PHAV1234567" and "1234567")
  function zelfdeSerie(a, b) {
    const x = sleutel(a), y = sleutel(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const [kort, lang] = x.length < y.length ? [x, y] : [y, x];
    return kort.length >= 6 && lang.endsWith(kort);
  }
  const kandidaten = d => App.machines.filter(m => soortVan(m) === 'dispenser' && m.serienummer && zelfdeSerie(m.serienummer, d.serial));

  // Piston (& tube) replacements logged by the dispenser ([time, channel, note, by whom, type]) are kept on the
  // machine itself (m.driverVervangingen). So they stay on the timeline without a new scan, colleagues get them through
  // the shared machines folder, and a later scan only adds the ones that are not there yet (same time, channel and type).
  const vervSleutel = v => `${v[0]}|${v[1]}|${v[4] ?? ''}`;
  function voegSamen(oud, nieuw) {
    const gezien = new Set((oud || []).map(vervSleutel));
    const erbij = [];
    for (const v of nieuw || []) { const s = vervSleutel(v); if (!gezien.has(s)) { gezien.add(s); erbij.push(v); } }
    return erbij.length ? [...(oud || []), ...erbij] : null;
  }
  // Add the replacements read in for linked dispensers to their machine (only new ones; call inside Store.stilletjes)
  async function bewaarVervangingen(maps = null) {
    let n = 0;
    for (const m of App.machines) {
      if (!m.driverMap || (maps && !maps.has(m.driverMap))) continue;
      const samen = voegSamen(m.driverVervangingen, perMap.get(m.driverMap)?.vervangingen);
      if (!samen) continue;
      m.driverVervangingen = samen;
      await Store.put('machines', m);
      n++;
    }
    return n;
  }
  // At start-up: replacements already read in earlier (before they were kept on the machine) are kept now too
  async function bewaarBestaande() {
    const n = await Store.stilletjes(() => bewaarVervangingen());
    if (n) await loadCache();
  }
  // All replacements of a dispenser: the ones kept on the machine plus any in the latest scan, without doubles
  const vervangingen = m => voegSamen(m?.driverVervangingen, vanMachine(m)?.vervangingen) || m?.driverVervangingen || vanMachine(m)?.vervangingen || [];

  // New health from the tool: keep it, and link folders to dispensers with the same serial number
  async function ontvang(data, periode) {
    const nu = new Date().toISOString();
    // Replacements from earlier scans stay (a scan over a shorter period or of fewer backups drops none), and so does
    // "read" on the alerts. Shared through the machines folder: only what really changed is written (not every scan).
    const inhoud = r => { const { _t, ontvangen, uit, hierT, ...rest } = r || {}; return JSON.stringify(rest); };
    const nieuw = data.map(d => {
      const oud = perMap.get(d.map);
      return { ...d, vervangingen: voegSamen(oud?.vervangingen, d.vervangingen) || oud?.vervangingen || d.vervangingen || [], ...(oud?.gelezenTot ? { gelezenTot: oud.gelezenTot } : {}), id: d.map, periode, ontvangen: nu };
    }).filter(r => inhoud(r) !== inhoud(perMap.get(r.id)));
    let gekoppeld = 0, bewaard = 0;
    // A device without the shared machines folder keeps its scan with the oldest time stamp: once it is linked, the
    // shared health (with "read" marks of colleagues) wins, and the next scan adds what is new
    if (!MapSync.state.handles.machines) { if (nieuw.length) await DB.bulkPut('driverdata', nieuw.map(r => ({ ...r, _t: 1 }))); }
    else await Store.stilletjes(async () => {
      if (nieuw.length) await Store.bulkPut('driverdata', nieuw);
    });
    await laad();
    await Store.stilletjes(async () => {
      for (const d of data) {
        if (machineVanMap(d.map)) continue;
        const k = kandidaten(d).filter(m => !m.driverMap);
        if (k.length !== 1) continue;
        k[0].driverMap = d.map;
        await Store.put('machines', k[0]);
        gekoppeld++;
      }
      bewaard = await bewaarVervangingen(new Set(data.map(d => d.map)));
    });
    if (gekoppeld || bewaard) await loadCache();
    return gekoppeld;
  }

  async function koppel(m, map) {
    await Store.stilletjes(async () => {
      for (const ander of App.machines.filter(x => x.driverMap === map && x.id !== m.id)) { delete ander.driverMap; await Store.put('machines', ander); }
      if (map) {
        m.driverMap = map;
        const samen = voegSamen(m.driverVervangingen, perMap.get(map)?.vervangingen);
        if (samen) m.driverVervangingen = samen;
      } else delete m.driverMap;
      await Store.put('machines', m);
    });
    await loadCache();
  }

  /* ---------- Weergave ---------- */
  const fN = (v, dp = 0) => v == null || isNaN(v) ? '–' : Number(v).toLocaleString('nl-BE', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const fDagen = d => d == null ? '–' : d < 1 ? 'nu' : d < 60 ? `${fN(d)} dagen` : `${fN(d / 30.44, d < 300 ? 1 : 0)} maanden`;
  // The tool speaks English; its points and period are shown in Dutch here
  const nlDuur = s => String(s).replace(/(\d+(?:\.\d+)?) months?/, (_, n) => `${n.replace('.', ',')} maand${n === '1' ? '' : 'en'}`).replace(/(\d+) days?/, (_, n) => `${n} dag${n === '1' ? '' : 'en'}`).replace(/^now$/, 'nu');
  const VERTAAL = [
    [/^Backup (\d+) days old$/, (_, n) => `Back-up ${n} dagen oud`],
    [/^(\d+)× pump < 10%$/, (_, n) => `${n}× pomp < 10%`],
    [/^Piston ch (\d+) past replacement point$/, (_, n) => `Piston kanaal ${n} voorbij het vervangpunt`],
    [/^Piston ch (\d+) due in (.+)$/, (_, n, d) => `Piston kanaal ${n} binnen ${nlDuur(d)}`],
    [/^Data not read:? ?(.*)$/, (_, r) => `Gegevens niet gelezen${r ? ': ' + r : ''}`],
    [/^(\d+) canisters? at minimum$/, (_, n) => `${n} ${n === '1' ? 'bus' : 'bussen'} op minimum`],
    [/^(\d+) channels to check$/, (_, n) => `${n} kanalen na te kijken`],
    [/^([\d.,]+) errors per 1,000 tints$/, (_, n) => `${n.replace('.', ',')} fouten per 1.000 tints`],
    [/^([\d,]+) tints since brush clean$/, (_, n) => `${n.replace(',', '.')} tints sinds borstelreiniging`],
  ];
  const nl = t => { for (const [re, f] of VERTAAL) if (re.test(t)) return t.replace(re, f); return t; };
  const nlPeriode = p => String(p || '').replace(/^all data up to (.+)$/, 'alle gegevens tot $1').replace(/^all data$/, 'alle gegevens').replace(/^the last 12 months$/, 'de laatste 12 maanden').replace(/^the last (\d+) days$/, 'de laatste $1 dagen');
  const punt = p => `<span class="dpunt ${esc(p.lvl)}">${esc(nl(p.tekst))}</span>`;
  const punten = d => (d.punten || []).length ? [...d.punten].sort((a, b) => (a.lvl === 'crit' ? 0 : 1) - (b.lvl === 'crit' ? 0 : 1)).map(punt).join('') : '<span class="dpunt ok">Geen punten</span>';
  const backupOud = d => (Date.now() - d.backup) / 864e5;

  function cijfers(d) {
    const c = d.cijfers || {};
    const tegel = (label, v, sub = '') => `<div class="dcijfer"><span class="label">${label}</span><b>${v}</b>${sub ? `<span class="small muted">${sub}</span>` : ''}</div>`;
    const pst = c.piston;
    return `<div class="dcijfers">
      ${tegel('Kanalen na te kijken', fN(c.check))}
      ${tegel('Pomp &lt; 10%', fN(c.pump))}
      ${tegel('Fouten / 1.000 tints', c.rate != null ? fN(c.rate, 1) : '–', c.errs != null ? `${fN(c.errs)} fouten · ${fN(c.tints)} tints` : '')}
      ${tegel('Tints sinds borstel', fN(c.brush))}
      ${tegel('Oudste colorant', c.oudste ? `${c.oudste.min ? '≥ ' : ''}${fN(c.oudste.dagen / 30.44, 1)} mnd` : '–', c.oudste ? `kanaal ${c.oudste.n} ${esc(c.oudste.col)}` : '')}
      ${tegel('Bussen op minimum', fN(c.laag), c.binnen7 ? `nog ${c.binnen7} binnen 7 dagen` : '')}
      ${tegel('Volgende piston', !pst ? '–' : pst.status === 'over' ? `${fN(-pst.over)} voorbij` : fDagen(pst.dagen), pst ? `kanaal ${pst.n} ${esc(pst.col)} · ${fN(pst.stand)} van ${fN(pst.grens)}` : '')}
    </div>`;
  }

  // Card on the machine page
  function kaart(m) {
    const d = vanMachine(m);
    const isDisp = soortVan(m) === 'dispenser';
    if (!d && !isDisp && !m.driverMap) return '';
    const opties = () => {
      const lijst = alle().sort((a, b) => (a.winkel || a.map).localeCompare(b.winkel || b.map, 'nl'));
      return `<option value="">— Niet gekoppeld —</option>` + lijst.map(x => {
        const bezet = machineVanMap(x.map);
        const past = m.serienummer && zelfdeSerie(m.serienummer, x.serial);
        return `<option value="${esc(x.map)}" ${x.map === m.driverMap ? 'selected' : ''}>${esc(x.map)}${x.serial ? ' · SN ' + esc(x.serial) : ''}${past ? ' ✓ zelfde serienummer' : ''}${bezet && bezet.id !== m.id ? ' (al gekoppeld)' : ''}</option>`;
      }).join('');
    };
    let inhoud;
    if (d) {
      inhoud = `<div class="dkop">
          <div><b>${esc(d.map)}</b><div class="small muted">${esc([d.beschrijving, d.serial && 'SN ' + d.serial].filter(Boolean).join(' · '))}</div>
          <div class="small muted">Back-up van ${esc(fmtDateTime(new Date(d.backup).toISOString()))}${backupOud(d) > 3 ? ` <span class="dpunt ${backupOud(d) > 14 ? 'crit' : 'warn'}">${fN(Math.floor(backupOud(d)))} dagen oud</span>` : ''} · periode: ${esc(nlPeriode(d.periode))}</div></div>
        </div>
        <div class="dpunten">${punten(d)}</div>
        ${foutBlok(d)}
        ${cijfers(d)}
        <div class="row" style="margin-top:12px">
          <a class="btn primary" href="#/machine/${esc(m.id)}/insights">Volledige analyse openen</a>
          <button type="button" class="btn" data-driver-wb>＋ Werkbon met deze bevindingen</button>
        </div>
        <p class="small muted" style="margin-top:8px">Bijgewerkt bij de laatste scan op de pagina <a href="#/dispensers">Dispensers</a> (${esc(fmtDateTime(d.ontvangen))}).</p>`;
    } else if (m.driverMap) {
      inhoud = `<p class="muted">Gekoppeld aan <b>${esc(m.driverMap)}</b>, maar nog geen gegevens. Open de pagina <a href="#/dispensers">Dispensers</a> om de share te scannen.</p>`;
    } else {
      inhoud = `<p class="muted" style="margin-bottom:10px">${alle().length ? 'Nog niet gekoppeld aan een back-up op de Driverdatabase-share. Machines met hetzelfde serienummer worden vanzelf gekoppeld; kies anders hieronder de juiste map.' : 'Open de pagina <a href="#/dispensers">Dispensers</a> en scan de Driverdatabase-share: daarna verschijnt hier de toestand van deze dispenser (kanalen, fouten, colorant, piston).'}</p>`;
    }
    return `<section class="card" data-driver><h2>Driverdatabase <span class="step">HA Dispenser Insights</span></h2>
      ${inhoud}
      ${alle().length ? `<label class="field" style="margin-top:12px"><span>Back-up op de share</span><select data-driver-koppel>${opties()}</select></label>` : ''}
    </section>`;
  }

  function bindKaart(root, m, opnieuw) {
    $('[data-driver-koppel]', root)?.addEventListener('change', async e => { await koppel(m, e.target.value); toast(e.target.value ? `Gekoppeld aan ${e.target.value}` : 'Koppeling verwijderd'); opnieuw(); });
    $('[data-driver-wb]', root)?.addEventListener('click', () => werkbonMetBevindingen(m));
  }

  // Text for the werkbon: the points and figures of the latest scan
  function bevindingenTekst(d) {
    const c = d.cijfers || {};
    const regels = [`Driverdatabase (back-up ${fmtDate(new Date(d.backup).toISOString())}, ${nlPeriode(d.periode)}):`];
    for (const p of d.punten || []) regels.push(`- ${nl(p.tekst)}`);
    if (!(d.punten || []).length) regels.push('- Geen aandachtspunten.');
    for (const g of foutMeldingen(d)) regels.push(`- ${g.code} ${g.tekst.replace(/^\s*(E\d+|\d{4})\s*/i, '')}: ${g.n}× in de laatste ${foutDagen()} dagen${g.kanalen.length ? ', kanaal ' + g.kanalen.join(', ') : ''} (laatste ${fMuur(g.laatste)}).`);
    if (c.oudste) regels.push(`- Oudste colorant: kanaal ${c.oudste.n} ${c.oudste.col}, ${fN(c.oudste.dagen / 30.44, 1)} maanden.`);
    if (c.piston) regels.push(`- Volgende piston: kanaal ${c.piston.n} ${c.piston.col}, ${c.piston.status === 'over' ? 'voorbij het vervangpunt' : 'over ' + fDagen(c.piston.dagen)}.`);
    return regels.join('\n');
  }

  async function werkbonMetBevindingen(m) {
    const d = vanMachine(m);
    if (!d) return;
    if (!ikBen()) return openAanmelden(() => werkbonMetBevindingen(m));
    await Promise.race([MapSync.sync(), new Promise(r => setTimeout(r, 5000))]);
    const wb = await newWerkbon({ klant: klantById(m.klantId), machine: m });
    wb.melding = (d.punten || []).filter(p => p.lvl === 'crit').map(p => nl(p.tekst)).join(', ') || 'Nazicht op basis van de Driverdatabase';
    wb.bevindingen = bevindingenTekst(d);
    if (App.settings.interventietypes.includes('Onderhoud')) wb.interventie = 'Onderhoud';
    await Store.put('werkbonnen', wb);
    location.hash = `#/werkbon/${wb.id}`;
  }

  // Small block in step 3 of the werkbon
  function werkbonBlok(m, locked) {
    const d = vanMachine(m);
    if (!d) return '';
    return `<div class="dblok"><div class="row" style="justify-content:space-between"><b>Driverdatabase</b><span class="small muted">back-up ${esc(fmtDate(new Date(d.backup).toISOString()))}</span></div>
      <div class="dpunten">${punten(d)}${foutMeldingen(d).map(foutChip).join('')}</div>
      <div class="row">${locked ? '' : '<button type="button" class="btn small" data-action="driver-bevindingen">In bevindingen zetten</button>'}<a class="btn small" href="#/machine/${esc(m.id)}/insights">Volledige analyse</a></div></div>`;
  }

  // Chip in machine lists
  function chip(m) {
    const d = vanMachine(m);
    if (!d) return '';
    const r = rood(d), o = oranje(d);
    return r ? `<span class="dpunt crit" title="Driverdatabase">⚙ ${r} rood</span>` : o ? `<span class="dpunt warn" title="Driverdatabase">⚙ ${o} oranje</span>` : '<span class="dpunt ok" title="Driverdatabase">⚙ ok</span>';
  }

  /* ---------- Foutmeldingen bewaken (bv. E51 Pump too many retries, 4410 Stepper not home) ---------- */
  // Times in the Driverdatabase are the dispenser's own clock, stored as UTC: compare with "now" shifted the same way
  const nuMuur = () => Date.now() - new Date().getTimezoneOffset() * 60000;
  const fMuur = t => { const d = new Date(t); return `${pad2(d.getUTCDate())}-${pad2(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`; };
  // The code is at the start of the full message ("E51 PUMP TOO MANY RETRIES during …", "4410: Stepper not home …");
  // the short text often has no code ("Pump too many retries")
  const foutCode = (kort, tekst) => (String(tekst || '').match(/^\s*(E\d+|\d{4})\b/i)?.[1] || String(kort || '').match(/^\s*(E\d+|\d{4})\b/i)?.[1] || '').toUpperCase();
  // Readable name of the error without its code: the short text, else the message up to "during" / "Check"
  const foutNaam = (kort, tekst) => {
    const k = String(kort || '').replace(/^\s*(E\d+|\d{4}):?\s*/i, '').trim();
    if (k) return k.charAt(0).toUpperCase() + k.slice(1).toLowerCase();
    const t = String(tekst || '').replace(/^\s*(E\d+|\d{4}):?\s*/i, '').replace(/\s+during\s.*$/i, '').replace(/\.?\s*Check\s.*$/i, '').trim();
    return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
  };
  const bewaakteCodes = () => (App.settings.driverFoutCodes || []).map(c => String(c).trim().toUpperCase()).filter(Boolean);
  const foutDagen = () => Math.max(1, parseNum(App.settings.driverFoutDagen) || 7);
  // Watched errors of one backup in the last N days, grouped per code: [{ code, tekst, n, kanalen: [..], laatste, regels }]
  // (na: only errors after this moment, used for "read" alerts)
  function foutMeldingen(d, na = 0) {
    const codes = new Set(bewaakteCodes());
    if (!d?.fouten?.length || !codes.size) return [];
    const vanaf = nuMuur() - foutDagen() * 864e5;
    const per = new Map();
    for (const [t, kort, tekst, tijdens, kanaal, afgeleid] of d.fouten) {
      const code = foutCode(kort, tekst);
      if (!codes.has(code) || t < vanaf || t <= na) continue;
      const g = per.get(code) || per.set(code, { code, tekst: foutNaam(kort, tekst), n: 0, kanalen: new Set(), laatste: 0, regels: [] }).get(code);
      g.n++; if (kanaal != null) g.kanalen.add(kanaal); g.laatste = Math.max(g.laatste, t);
      g.regels.push({ t, tekst, tijdens, kanaal, afgeleid });
    }
    return [...per.values()].map(g => ({ ...g, kanalen: [...g.kanalen].sort((a, b) => a - b), regels: g.regels.sort((a, b) => b.t - a.t) })).sort((a, b) => b.laatste - a.laatste);
  }
  // "Read" alerts: per backup folder the time of the newest error at the moment it was marked as read. Kept on the
  // shared health record (gelezenTot), so it counts for everyone; an older mark of this device (settings) still counts.
  // A newer error of a watched code brings the alert back, with only the new errors.
  const gelezenVan = d => Math.max(d?.gelezenTot || 0, (App.settings.driverGelezen || {})[d?.map] || 0);
  const ongelezen = d => foutMeldingen(d, gelezenVan(d));
  async function markeerGelezen(map) {
    const d = perMap.get(map); if (!d) return;
    d.gelezenTot = Math.max(0, ...foutMeldingen(d).map(g => g.laatste));
    await Store.stilletjes(() => Store.put('driverdata', d));
  }
  async function gelezenTerug() {
    const terug = alle().filter(d => d.gelezenTot);
    for (const d of terug) delete d.gelezenTot;
    await Store.stilletjes(async () => { if (terug.length) await Store.bulkPut('driverdata', terug); });
    App.settings.driverGelezen = {}; await saveSettings();
  }
  // Shops whose errors in the window are hidden because they were marked as read
  const gelezenVerborgen = () => alle().filter(d => gelezenVan(d) && foutMeldingen(d).length > 0 && !ongelezen(d).length);
  const alleFoutMeldingen = () => alle().map(d => ({ d, m: machineVanMap(d.map), groepen: ongelezen(d) })).filter(x => x.groepen.length).sort((a, b) => b.groepen[0].laatste - a.groepen[0].laatste);
  const foutChip = g => `<span class="dpunt crit" title="${esc(g.code + ' ' + g.tekst)}">${esc(g.code)} ${esc(g.tekst)} · ${g.n}× · ${g.kanalen.length ? 'kanaal ' + g.kanalen.join(', ') : 'kanaal onbekend'}</span>`;
  function foutBlok(d) {
    const gs = foutMeldingen(d);
    if (!gs.length) return '';
    return `<div class="dfouten"><div class="row" style="justify-content:space-between"><b>Foutmeldingen in de laatste ${foutDagen()} dagen</b></div>
      <ul>${gs.flatMap(g => g.regels.slice(0, 6).map(r => `<li><span class="num">${esc(fMuur(r.t))}</span> <b>${esc(g.code)}</b> ${esc(g.tekst.replace(/^\s*(E\d+|\d{4})\s*/i, ''))}${r.kanaal != null ? ` · kanaal ${r.kanaal}${r.afgeleid ? ' (afgeleid)' : ''}` : ''}${r.tijdens ? ` · ${esc(r.tijdens)}` : ''}</li>`)).join('')}</ul></div>`;
  }

  /* ---------- De tool insluiten (pagina Dispensers, tab bij een klant of machine) ---------- */
  let frame = null, statusEl = null;
  let bronCache = null;
  function bron() {
    // Single-file version: the tool is built in (as base64), else it is the file next to the app
    if (window.INSIGHTS_B64) return { srcdoc: bronCache ??= new TextDecoder().decode(Uint8Array.from(atob(window.INSIGHTS_B64), c => c.charCodeAt(0))) };
    return { src: 'insights/insights.html' };
  }
  // host: element to put the tool in; open: backup folder to show; modus: 'alle' (all shops) | 'winkel' (one shop)
  function embed(host, { open = '', modus = 'alle', status = null, tab = '' } = {}) {
    host.innerHTML = '<iframe class="insights" title="HA Dispenser Insights"></iframe>';
    frame = $('iframe', host);
    statusEl = status;
    frame.dataset.open = open;
    frame.dataset.modus = modus;
    const b = bron();
    // One shop: the tool gets the folder at its start and opens it directly (no listing and scanning of all shops)
    const eenWinkel = modus === 'winkel' && open;
    if (b.srcdoc) frame.srcdoc = eenWinkel ? b.srcdoc.replace('<meta charset="utf-8">', `<meta charset="utf-8"><script>window.BOSS_EMBED = ${JSON.stringify({ map: open, modus, tab }).replace(/</g, '\\u003c')};<\/script>`) : b.srcdoc;
    else frame.src = eenWinkel ? `${b.src}?map=${encodeURIComponent(open)}&modus=winkel${tab ? '&tab=' + encodeURIComponent(tab) : ''}` : b.src;
    return frame;
  }
  function viewDispensers(openMap) {
    const gekoppeld = App.machines.filter(m => m.driverMap).length;
    setView(`<div class="disp-head">
        <div><h1>Dispenser Insights</h1><p class="muted small">Alle winkels op de Driverdatabase-share. Na elke scan komt de toestand bij de gekoppelde dispensers (<span data-disp-n>${gekoppeld}</span> gekoppeld).</p></div>
        <span class="small muted" data-disp-status></span>
      </div><div data-disp-host></div>`);
    view().classList.add('vol');
    embed($('[data-disp-host]'), { open: openMap || '', modus: openMap ? 'winkel' : 'alle', status: $('[data-disp-status]'), tab: openMap ? (App.ui.insTab || '') : '' }); App.ui.insTab = '';
  }
  const stuur = msg => frame?.contentWindow?.postMessage({ bossService: 1, ...msg }, '*');
  // Shop names from BOSS for linked folders, so the tool shows the customer name
  const winkelNamen = () => Object.fromEntries(App.machines.filter(m => m.driverMap).map(m => [m.driverMap, klantById(m.klantId)?.naam || '']));
  const zet = tekst => { if (statusEl?.isConnected) statusEl.textContent = tekst; };

  window.addEventListener('message', async e => {
    const m = e.data;
    if (!m || !m.bossInsights || !frame || e.source !== frame.contentWindow) return;
    if (m.type === 'klaar') {
      stuur({ type: 'modus', modus: frame.dataset.modus });
      stuur({ type: 'winkels', namen: winkelNamen() });
      if (frame.dataset.open) stuur({ type: 'open', map: frame.dataset.open });
    } else if (m.type === 'share') {
      zet(m.modus === 'none' ? 'Deze browser kan de share niet lezen: open BOSS Service in Microsoft Edge of Google Chrome op een pc.'
        : m.klaar ? `${m.aantal} back-ups op de share` : m.nodig === 'pick' ? 'Kies eenmalig de share-map in de tool hieronder (Choose share folder)' : m.nodig === 'allow' ? 'Geef de tool toegang tot de share (knop hieronder)' : m.fout || '');
    } else if (m.type === 'gezondheid') {
      const n = await ontvang(m.data || [], m.periode || '');
      const teller = $('[data-disp-n]'); if (teller) teller.textContent = App.machines.filter(x => x.driverMap).length;
      zet(`${m.data.length} winkels gescand · ${App.machines.filter(x => x.driverMap).length} gekoppeld aan een dispenser${n ? ` (${n} nieuw)` : ''}`);
      if (n) toast(`${n} dispenser${n > 1 ? 's' : ''} gekoppeld aan hun Driverdatabase-back-up`);
    } else if (m.type === 'winkel') {
      zet({ laden: `Back-up van ${m.map} wordt gelezen…`, open: '', toegang: 'Geef de browser opnieuw toegang tot de share (knop hieronder).', kies: 'Kies eenmalig de share-map in het venster hieronder (Choose share folder).', fout: `Kon ${m.map} niet openen: ${m.fout || ''}` }[m.staat] ?? '');
    } else if (m.type === 'geopend') frame.dataset.open = '';
    else if (m.type === 'hoogte' && frame.closest('.tab-inhoud')) {
      // Tab of a customer or machine: the frame grows with the tool's content (no scrollbar inside the frame)
      frame.classList.add('auto');
      frame.style.height = `${Math.max(420, Math.round(m.h))}px`;
    }
  });

  // Backups on the share that probably belong to this customer (same name before " (PC…)"), not linked yet
  function voorstellen(klant) {
    const kort = s => norm(String(s).replace(/\s*\(.*\)\s*$/, '').replace(/\s+[MW]\d+\b.*$/i, '')).replace(/[^a-z0-9]/g, '');
    const kn = kort(klant.naam);
    return alle().filter(d => !machineVanMap(d.map) && kn && kort(d.map) === kn);
  }
  return { laad, alle, vanMachine, vervangingen, bewaarBestaande, rood, oranje, nl, nlPeriode, punten, cijfers, backupOud, foutMeldingen, alleFoutMeldingen, ongelezen, markeerGelezen, gelezenTerug, gelezenVerborgen, foutChip, foutDagen, fMuur, kaart, bindKaart, werkbonBlok, bevindingenTekst, chip, viewDispensers, embed, koppel, voorstellen, machineVanMap, ontvang, zelfdeSerie };
})();
