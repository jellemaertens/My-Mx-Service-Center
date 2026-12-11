// Back-up van deze app, en inlezen uit de bestaande apps: eenmalig (bestand of map kiezen) of
// doorlopend, wanneer een gedeelde map ook door een oude app gebruikt wordt (js/sync.js).
// Uit de bestanden van de Shakerregistratie en de Werkbonnen-app wordt enkel GELEZEN.
const Import = (() => {
  const sleutel = s => norm(s).replace(/[^a-z0-9]/g, '');           // "HA 480" == "ha480"
  const winkelNaam = naam => String(naam).replace(/\s+[MW]\d+\b.*$/i, '').trim() || naam; // "Winkel X M1 D410" -> "Winkel X"
  const soortUit = s => { const n = norm(s); return n.includes('dispens') ? 'dispenser' : n.includes('mix') ? 'mixer' : n.includes('shak') || n.includes('schud') ? 'shaker' : 'andere'; };
  const vul = (doel, bron, velden) => { let n = 0; for (const v of velden) if ((doel[v] === '' || doel[v] == null) && bron[v] !== '' && bron[v] != null) { doel[v] = bron[v]; n++; } return n; };
  const KLANT_VELDEN = ['nummer', 'naam', 'groep', 'adres', 'postcode', 'gemeente', 'land', 'contact', 'email', 'telefoon', 'btw', 'openingsuren', 'sluitingsdag'];

  /* ---------- Klanten zoeken ---------- */
  // Best matching existing customer for a number / address / name, or null
  function zoekKlant({ nummer, adres, postcode, namen = [] }) {
    const nr = sleutel(nummer);
    let kand = nr ? App.klanten.filter(k => sleutel(k.nummer) === nr) : [];
    if (kand.length > 1 && (adres || postcode)) {
      const fijn = kand.filter(k => sleutel(k.adres) === sleutel(adres) && sleutel(k.postcode) === sleutel(postcode));
      if (fijn.length) kand = fijn;
    }
    if (kand.length > 1 && namen.length) {
      const ns = namen.map(n => sleutel(winkelNaam(n)));
      const fijn = kand.filter(k => ns.includes(sleutel(winkelNaam(k.naam))));
      if (fijn.length) kand = fijn;
    }
    if (kand.length) return kand.sort((a, b) => a.naam.localeCompare(b.naam, 'nl'))[0];
    if (!nr && namen.length) {
      const ns = new Set(namen.map(sleutel));
      return App.klanten.find(k => ns.has(sleutel(k.naam))) || null;
    }
    return null;
  }
  // All customer records of the same shop (same customer number), to look for the same machine
  const groepVan = k => k.nummer ? App.klanten.filter(x => sleutel(x.nummer) === sleutel(k.nummer)).map(x => x.id) : [k.id];

  // Fixed ids for records made from the old apps' data: every device reads the same shared folders, so two devices that
  // read the same new registration make the same record (same id) and the sync keeps one, instead of two copies.
  function vasteHash(s) {
    let a = 0x811c9dc5, b = 0x01000193;
    for (const c of String(s)) { const x = c.codePointAt(0); a = Math.imul(a ^ x, 16777619) >>> 0; b = Math.imul(b ^ x, 2246822519) >>> 0; }
    return a.toString(36) + b.toString(36);
  }
  const vasteId = (soort, sleutelTekst) => `${soort}-${vasteHash(sleutelTekst)}`;

  async function nieuweKlant(k, id = uid()) {
    const al = App.klanten.find(x => x.id === id);
    if (al) return al; // made by another device already (same fixed id)
    const rec = { id, ...Object.fromEntries(KLANT_VELDEN.map(v => [v, ''])), land: 'BE', ...k };
    await Store.put('klanten', rec);
    App.klanten.push(rec);
    return rec;
  }

  /* =========================================================================
     Werkbonnen-app: back-upbestand (werkbonnen-backup-*.json)
     ========================================================================= */
  // Re-reading a shared folder every 30 s must not rewrite records that did not change
  const zonderT = o => { const { _t, ...rest } = o || {}; return JSON.stringify(rest); };
  const telMetGsm = k => [k.telefoon, k.gsm].filter(Boolean).join(' / ');

  // live: reading the shared folder of the Werkbonnen-app again (werkbonnen that changed there are updated here)
  // Their record changed since we last saw it, and not after our own change: then theirs counts
  const hunsNieuwer = (hier, hunGewijzigd) => hier.appGewijzigd !== undefined && (hunGewijzigd || '') !== (hier.appGewijzigd || '')
    && !(hier.uit?.app && (hier.hierT || 0) > (Date.parse(hunGewijzigd) || 0));

  const werkbonBackup = (data, opties) => Store.stilletjes(() => werkbonBackupIn(data, opties));
  async function werkbonBackupIn(data, { live = false } = {}) {
    if (data?.app !== 'werkbonnen') throw new Error('Dit is geen back-up van de Werkbonnen-app (veld "app" is niet "werkbonnen").');
    const r = { kNieuw: 0, kSamen: 0, mNieuw: 0, mSamen: 0, onderdelen: 0, monteurs: 0, wbNieuw: 0, wbBijgewerkt: 0, wbBestond: 0, fotos: 0, gewijzigd: 0 };
    const klantMap = new Map(), machineMap = new Map();
    const bewaar = async (store, rec, voor) => { if (voor !== undefined && voor === zonderT(rec)) return false; await Store.put(store, rec); r.gewijzigd++; return true; };

    for (const k of data.klanten || []) {
      const bestaand = App.klanten.find(x => x.id === k.id) || zoekKlant({ nummer: k.nummer, adres: k.adres, postcode: k.postcode, namen: [k.naam] });
      // Only the same record (same id) or exactly the same name counts as the same customer here:
      // "BOSS BPW W1" and "BOSS BPW W2" stay separate, as in the Werkbonnen-app
      if (bestaand && (bestaand.id === k.id || sleutel(bestaand.naam) === sleutel(k.naam))) {
        const voor = zonderT(bestaand);
        if (live && hunsNieuwer(bestaand, k.gewijzigd)) {
          for (const v of KLANT_VELDEN) {
            if (k[v] === undefined) continue;
            if (v === 'telefoon' && bestaand.gsm && sleutel(k.telefoon) === sleutel(telMetGsm(bestaand))) continue; // our own "telefoon / gsm": keep them apart
            bestaand[v] = k[v] ?? '';
          }
        }
        else vul(bestaand, k, KLANT_VELDEN);
        if (bestaand.id !== k.id) bestaand.werkbonAppId = k.id; // same customer under another id there
        if (live) bestaand.appGewijzigd = k.gewijzigd || '';
        await bewaar('klanten', bestaand, voor);
        klantMap.set(k.id, bestaand.id); r.kSamen++;
      } else {
        const rec = { ...Object.fromEntries(KLANT_VELDEN.map(v => [v, k[v] ?? ''])), id: App.klanten.some(x => x.id === k.id) ? vasteId('wa', k.id) : k.id, ...(live ? { appGewijzigd: k.gewijzigd || '' } : {}) };
        await bewaar('klanten', rec); App.klanten.push(rec);
        klantMap.set(k.id, rec.id); r.kNieuw++;
      }
    }

    const alleMachines = await DB.getAll('machines');
    for (const m of data.machines || []) {
      const klantId = klantMap.get(m.klantId) || m.klantId;
      const nieuw = { soort: soortUit(m.soort), merk: m.fabrikant || '', type: m.model || '', serienummer: m.serienummer || '' };
      const sn = sleutel(nieuw.serienummer);
      const groep = groepVan(App.klanten.find(k => k.id === klantId) || { id: klantId });
      const bestaand = alleMachines.find(x => x.id === m.id || x.werkbonAppId === m.id)
        || (sn && alleMachines.find(x => groep.includes(x.klantId) && !x.werkbonAppId && sleutel(x.serienummer) === sn));
      if (bestaand) {
        const voor = zonderT(bestaand);
        if (live && hunsNieuwer(bestaand, m.gewijzigd)) {
          Object.assign(bestaand, { merk: nieuw.merk, type: nieuw.type, serienummer: nieuw.serienummer });
          if (!(nieuw.soort === 'shaker' && soortVan(bestaand) === 'mixer')) bestaand.soort = nieuw.soort;
        } else vul(bestaand, nieuw, ['merk', 'type', 'serienummer']);
        bestaand.werkbonAppId = m.id;
        if (live) bestaand.appGewijzigd = m.gewijzigd || '';
        await bewaar('machines', bestaand, voor);
        machineMap.set(m.id, bestaand.id); r.mSamen++;
      } else {
        const rec = { id: alleMachines.some(x => x.id === m.id) ? vasteId('wa', m.id) : m.id, klantId, ...nieuw, bouwjaar: null, cycli: null, opmerking: '', werkbonAppId: m.id, aangemaakt: new Date().toISOString(), gewijzigd: new Date().toISOString(), log: [], ...(live ? { appGewijzigd: m.gewijzigd || '' } : {}) };
        await bewaar('machines', rec); alleMachines.push(rec);
        machineMap.set(m.id, rec.id); r.mNieuw++;
      }
    }

    if (data.onderdelen?.length) {
      const nu = new Map((await DB.getAll('onderdelen')).map(p => [p.id, p]));
      const vergelijk = p => JSON.stringify([p.artikelnr, p.omschrijving, parseNum(p.prijs), p.eenheid || 'st']);
      const anders = data.onderdelen.map(p => ({ id: p.id || p.artikelnr, artikelnr: p.artikelnr, omschrijving: p.omschrijving, prijs: parseNum(p.prijs), eenheid: p.eenheid || 'st', ...(live ? { appGewijzigd: p.gewijzigd || '' } : {}) }))
        .filter(p => {
          const hier = nu.get(p.id);
          if (!hier) return true;
          if (hier.uit?.app) return false; // changed here and not yet written back
          return vergelijk(hier) !== vergelijk(p) && (!live || hier.appGewijzigd === undefined || hunsNieuwer(hier, p.appGewijzigd));
        });
      if (anders.length) { await Store.bulkPut('onderdelen', anders); r.gewijzigd += anders.length; }
      r.onderdelen = anders.length;
    }

    const monteurs = await DB.getAll('monteurs');
    for (const mt of data.monteurs || []) {
      if (monteurs.some(x => norm(x.naam) === norm(mt.naam))) continue;
      await bewaar('monteurs', { id: vasteId('mt', norm(mt.naam)), naam: mt.naam, prefix: mt.prefix || '', actief: mt.actief !== false }); r.monteurs++;
    }

    const bestaandeWb = new Map((await DB.getAll('werkbonnen')).map(w => [w.id, w]));
    for (const w of data.werkbonnen || []) {
      if (!w?.id || w.verwijderd) continue;
      const hier = bestaandeWb.get(w.id);
      // Changed in the Werkbonnen-app since we last exchanged it, and not after our own change: take it over
      const daarGewijzigd = hier && hier.bronGewijzigd !== undefined && (w.gewijzigd || '') !== (hier.bronGewijzigd || '')
        && !(hier.uit?.app && (hier.hierT || 0) > (Date.parse(w.gewijzigd) || 0)) && App.wb?.id !== w.id;
      if (hier && !daarGewijzigd) { r.wbBestond++; continue; }
      const { fotos: _f, spMap: _s, ...rest } = w;
      const machine = w.machine ? { soort: soortUit(w.machine.soort), merk: w.machine.fabrikant || '', type: w.machine.model || '', serienummer: w.machine.serienummer || '', bouwjaar: null } : null;
      await bewaar('werkbonnen', {
        ...rest, klantId: klantMap.get(w.klantId) || w.klantId, machineId: machineMap.get(w.machineId) || w.machineId || null, machine,
        inspectie: hier?.inspectie || {}, extra: w.extra || [], onderdelen: w.onderdelen || [],
        aanrijkost: { garantie: false, ...(w.aanrijkost || { actief: false, bedrag: 0 }) }, brandstoftoeslag: w.brandstoftoeslag || { actief: false, bedrag: 0 },
        bron: hier?.bron || 'werkbonnen-app', bronGewijzigd: w.gewijzigd || '',
      });
      hier ? r.wbBijgewerkt++ : r.wbNieuw++;
    }

    const fotoIds = new Set((await DB.getAll('fotos')).map(f => f.id));
    for (const f of data.fotos || []) {
      if ((!f.beeld && !f.blob) || fotoIds.has(f.id)) continue;
      await bewaar('fotos', { id: f.id, ouderType: 'werkbon', ouderId: f.werkbonId, blob: f.blob || await dataUrlNaarBlob(f.beeld), bijschrift: f.bijschrift || '', datum: f.datum || new Date().toISOString() });
      r.fotos++;
    }
    if (live) return r;

    // Company details, rates and lists: only taken over while they are still the defaults here
    const s0 = Array.isArray(data.settings) ? data.settings.find(x => x.id === 'app') : null;
    let instellingen = false;
    if (s0) {
      const s = App.settings;
      for (const key of ['bedrijf', 'interventietypes', 'snelteksten', 'voorwaarden']) {
        if (!s0[key] || JSON.stringify(s[key]) !== JSON.stringify(DEFAULT_SETTINGS[key])) continue;
        const nieuw = key === 'bedrijf' ? { ...s.bedrijf, ...s0.bedrijf, logo: undefined } : clone(s0[key]);
        if (JSON.stringify(nieuw) !== JSON.stringify(s[key])) { s[key] = nieuw; instellingen = true; }
      }
      if (s0.tarieven && JSON.stringify(s.tarieven) === JSON.stringify(DEFAULT_SETTINGS.tarieven)) {
        for (const k of Object.keys(s.tarieven)) if (s0.tarieven[k] != null && s0.tarieven[k] !== s.tarieven[k]) { s.tarieven[k] = s0.tarieven[k]; instellingen = true; }
      }
      if (instellingen) await saveSettings();
    }

    return [
      `Klanten: ${r.kNieuw} nieuw, ${r.kSamen} samengevoegd met bestaande`,
      `Machines: ${r.mNieuw} nieuw, ${r.mSamen} samengevoegd met bestaande`,
      `Werkbonnen: ${r.wbNieuw} ingelezen${r.wbBijgewerkt ? `, ${r.wbBijgewerkt} bijgewerkt` : ''}${r.wbBestond ? `, ${r.wbBestond} stonden er al` : ''} (met ${r.fotos} foto's)`,
      `Onderdelen: ${r.onderdelen}`, `Monteurs: ${r.monteurs} nieuw`,
      ...(instellingen ? ['Bedrijfsgegevens, tarieven en lijsten overgenomen uit de back-up'] : []),
    ];
  }

  /* =========================================================================
     Shakerregistratie: de gedeelde map (enkel lezen via de mapkiezer)
     ========================================================================= */
  async function shakerMap(files) {
    // Paths relative to the chosen folder ("machines/abc.json", "Winkel X/x.jpg")
    const perPad = new Map(files.map(f => [String(f.webkitRelativePath || f.name).split('/').slice(1).join('/'), f]));
    return (await shakerUit(perPad)).regels;
  }

  // perPad: path in the folder -> File. Returns the summary lines and how many records changed here.
  const shakerUit = perPad => Store.stilletjes(() => shakerUitIn(perPad));
  async function shakerUitIn(perPad) {
    const machineFiles = [...perPad].filter(([p]) => /^machines\/[^/]+\.json$/i.test(p));
    const klantFiles = [...perPad].filter(([p]) => /^klanten.*\.csv$/i.test(p)).sort((a, b) => b[1].lastModified - a[1].lastModified);
    const klantJson = perPad.get('klanten.json');
    if (!machineFiles.length && !klantFiles.length && !klantJson) throw new Error('In deze map staan geen machines/ en geen klantenlijst. Kies de map "Shakers en mengers klanten".');

    // Customer list -> shops (rows with the same number + address form one shop, like in the original app)
    let rijen = [];
    if (klantFiles.length) {
      const [kop, ...rest] = parseCsv(await readText(klantFiles[0][1]));
      const ix = Object.fromEntries((kop || []).map((n, i) => [n.trim().toLowerCase(), i]));
      if ('naam' in ix) rijen = rest.map(rw => ['nummer', 'naam', 'groep', 'adres', 'postcode', 'gemeente', 'land', 'telefoon', 'email'].map(n => (n in ix ? rw[ix[n]] || '' : '').trim())).filter(rw => rw[1]);
    } else if (klantJson) rijen = JSON.parse(await readText(klantJson));
    const winkels = new Map(), perRij = new Map();
    for (const [nr, naam, groep, adres, pc, gemeente, land, tel, email] of rijen) {
      const key = [nr, adres, pc].join('|');
      let w = winkels.get(key);
      if (!w) winkels.set(key, w = { key, nummer: nr, namen: [], regels: [], groep: '', adres, postcode: pc, gemeente, land, telefoon: tel, email });
      if (!w.namen.includes(winkelNaam(naam))) w.namen.push(winkelNaam(naam));
      w.regels.push(naam);
      if (groep && groep.length > w.groep.length) w.groep = groep[0].toUpperCase() + groep.slice(1);
      perRij.set(nr + '|' + naam, w);
    }

    const r = { kNieuw: 0, mNieuw: 0, mSamen: 0, mBijgewerkt: 0, fotos: 0, fotoWeg: 0, gewijzigd: 0 };
    const klantVoorWinkel = async w => {
      const k = zoekKlant({ nummer: w.nummer, adres: w.adres, postcode: w.postcode, namen: [...w.regels, ...w.namen] });
      if (k) { if (vul(k, { telefoon: w.telefoon, email: w.email, groep: w.groep, gemeente: w.gemeente }, ['telefoon', 'email', 'groep', 'gemeente'])) { await Store.put('klanten', k); r.gewijzigd++; } return k; }
      r.kNieuw++; r.gewijzigd++;
      return nieuweKlant({ nummer: w.nummer, naam: w.namen.join(' / '), groep: w.groep, adres: w.adres, postcode: w.postcode, gemeente: w.gemeente, land: w.land || 'BE', telefoon: w.telefoon, email: w.email }, vasteId('sr', sleutel(w.key)));
    };
    for (const w of winkels.values()) await klantVoorWinkel(w);

    // Machines: one JSON per machine; OneDrive conflict copies share the id -> keep the newest
    const perId = new Map();
    for (const [, f] of machineFiles) {
      try { const d = JSON.parse(await readText(f)); const id = d.id || f.name.replace(/\.json$/i, ''); const cur = perId.get(id); if (!cur || (d.updatedAt || 0) > (cur.updatedAt || 0)) perId.set(id, { ...d, id }); }
      catch { /* half gesynchroniseerd bestand: overslaan */ }
    }
    const alleMachines = await DB.getAll('machines');
    const fotosNu = await DB.getAll('fotos');
    const alGeimporteerd = new Set(fotosNu.map(f => f.bron).filter(Boolean));
    for (const sm of perId.values()) {
      const w = winkels.get(sm.klant) || perRij.get(sm.klant);
      const klant = w ? await klantVoorWinkel(w)
        : zoekKlant({ nummer: sm.klantnummer, namen: String(sm.klantnaam || '').split(' / ') }) || (r.kNieuw++, r.gewijzigd++, await nieuweKlant({ nummer: sm.klantnummer || '', naam: sm.klantnaam || 'Onbekende klant' }, vasteId('sr', sleutel(`${sm.klantnummer || ''}|${sm.klantnaam || ''}`))));
      const soort = sm.soort === 'dispenser' ? 'dispenser' : 'shaker';
      const groep = groepVan(klant);
      const sn = sleutel(sm.serienummer);
      const type = sleutel(sm.type);
      // A machine is linked to at most one registration, so a re-import finds every machine back
      const vrij = x => groep.includes(x.klantId) && !x.shakerId;
      const kandType = alleMachines.filter(x => vrij(x) && sleutel(x.type) === type && (soortVan(x) === soort || (soort === 'shaker' && soortVan(x) === 'mixer')));
      let m = alleMachines.find(x => x.shakerId === sm.id)
        || (sn && alleMachines.find(x => vrij(x) && sleutel(x.serienummer) === sn))
        || (type && kandType.length === 1 ? kandType[0] : null);
      const updatedAt = sm.updatedAt ? new Date(sm.updatedAt).toISOString() : new Date().toISOString();
      let voor = null;
      if (m) { voor = zonderT(m); m.shakerId === sm.id ? r.mBijgewerkt++ : r.mSamen++; }
      else { m = { id: alleMachines.some(x => x.id === vasteId('sr', sm.id)) ? uid() : vasteId('sr', sm.id), klantId: klant.id, soort, merk: '', type: '', serienummer: '', bouwjaar: null, cycli: null, opmerking: '', aangemaakt: sm.createdAt ? new Date(sm.createdAt).toISOString() : updatedAt, log: [] }; alleMachines.push(m); r.mNieuw++; }
      // Known version (read before, or written by BOSS Service itself): nothing to take over
      const updatedMs = Number(sm.updatedAt) || 0;
      const bekend = m.shakerId === sm.id && m.shakerBekend !== undefined && updatedMs <= (m.shakerBekend || 0);
      // Changed here after this registration and not yet written back: ours wins, it is written back next
      const hierNieuwer = m.uit?.shaker && (m.hierT || 0) > updatedMs;
      const eerderGekoppeld = m.shakerId === sm.id && m.shakerBekend !== undefined;
      m.shakerId = sm.id;
      if (!bekend && !hierNieuwer) {
        m.soort = soortVan(m) === 'mixer' && soort === 'shaker' ? 'mixer' : soort;
        const velden = { merk: sm.merk || '', type: sm.type || '', serienummer: sm.serienummer || '', bouwjaar: sm.bouwjaar ?? null, opmerking: sm.opmerking || '' };
        if (eerderGekoppeld) Object.assign(m, velden); // changed in the Shakerregistratie: take it over
        else vul(m, velden, Object.keys(velden));      // first link: only fill what is empty here
      }
      if (!hierNieuwer) m.shakerBekend = Math.max(m.shakerBekend || 0, updatedMs);
      // Condition: the registration counts unless this machine got a newer one here (e.g. via a werkbon).
      // Already taken over (same registration time)? Then nothing changes.
      const laatste = (m.log || []).filter(l => l.bron !== 'import').map(l => l.datum).sort().pop() || '';
      const alGelezen = bekend || hierNieuwer || (m.log || []).some(l => l.bron === 'import' && l.shakerId === sm.id && l.datum === updatedAt);
      if (!alGelezen && (!laatste || laatste < updatedAt)) {
        const waarden = {};
        for (const v of [...ALLE_STAAT_VELDEN, 'cycli']) if (sm[v] !== undefined && sm[v] !== null && sm[v] !== '') waarden[v] = sm[v];
        m.log = (m.log || []).filter(l => !(l.bron === 'import' && l.shakerId === sm.id));
        const vorig = {};
        for (const [k, v] of Object.entries(waarden)) { vorig[k] = m[k] ?? null; m[k] = v; }
        m.log.push({ id: vasteId('srl', `${sm.id}|${updatedAt}`), datum: updatedAt, door: sm.updatedBy || sm.createdBy || '', bron: 'import', shakerId: sm.id, waarden, vorig, samenvatting: 'Uit de Shakerregistratie' });
        m.gewijzigd = updatedAt;
        m.gewijzigdDoor = sm.updatedBy || sm.createdBy || '';
      }
      m.gewijzigd ||= updatedAt;
      if (zonderT(m) !== voor) { await Store.put('machines', m); r.gewijzigd++; }

      for (const pad of Array.isArray(sm.fotos) ? sm.fotos : []) {
        if (alGeimporteerd.has(pad)) continue;
        const f = perPad.get(pad) || perPad.get('fotos/' + pad);
        if (!f) { r.fotoWeg++; continue; }
        // A copy in memory: a File from a synced folder becomes unreadable once OneDrive replaces it
        const blob = new Blob([await f.arrayBuffer()], { type: f.type || 'image/jpeg' });
        await Store.put('fotos', { id: vasteId('srf', `${m.id}|${pad}`), ouderType: 'machine', ouderId: m.id, blob, bijschrift: '', datum: new Date(f.lastModified || Date.now()).toISOString(), bron: pad });
        alGeimporteerd.add(pad);
        r.fotos++; r.gewijzigd++;
      }
    }
    return {
      gewijzigd: r.gewijzigd,
      regels: [
        `Klantenlijst: ${winkels.size} winkels gelezen, ${r.kNieuw} nieuwe klanten aangemaakt (de rest bestond al)`,
        `Machines: ${r.mNieuw} nieuw, ${r.mSamen} samengevoegd met een bestaande machine (zelfde serienummer of type bij dezelfde klant)${r.mBijgewerkt ? `, ${r.mBijgewerkt} opnieuw ingelezen` : ''}`,
        `Foto's: ${r.fotos} ingelezen${r.fotoWeg ? `, ${r.fotoWeg} niet gevonden in de map (nog niet gesynchroniseerd?)` : ''}`,
      ],
    };
  }

  /* =========================================================================
     Gedeelde map van een oude app: bij elke synchronisatie meelezen (enkel lezen)
     ========================================================================= */
  async function* bestandenIn(dir) { for await (const [n, h] of dir.entries()) if (h.kind === 'file') yield [n, h]; }
  async function submap(dir, pad) { try { for (const d of pad.split('/')) dir = await dir.getDirectoryHandle(d); return dir; } catch { return null; } }
  async function bestandOp(dir, pad) {
    const delen = pad.split('/'), naam = delen.pop();
    const d = delen.length ? await submap(dir, delen.join('/')) : dir;
    try { return d ? await (await d.getFileHandle(naam)).getFile() : null; } catch { return null; }
  }

  // Fingerprint (names, dates, sizes) of the files the old app keeps its data in
  async function oudeAppSignatuur(soort, dir) {
    const delen = [];
    const voegToe = async (d, voorvoegsel, filter) => {
      if (!d) return;
      for await (const [n, h] of bestandenIn(d)) if (filter(n)) { try { const f = await h.getFile(); delen.push(`${voorvoegsel}${n}:${f.lastModified}:${f.size}`); } catch { /* bezig met synchroniseren */ } }
    };
    if (soort === 'shakerregistratie') {
      await voegToe(dir, '', n => /^klanten.*\.csv$/i.test(n) || n === 'klanten.json');
      await voegToe(await submap(dir, 'machines'), 'machines/', n => n.endsWith('.json'));
    } else {
      await voegToe(await submap(dir, 'App-gegevens'), '', n => n === 'lijsten.json');
      await voegToe(await submap(dir, 'App-gegevens/werkbonnen'), 'werkbonnen/', n => n.endsWith('.json'));
    }
    return delen.sort().join('|');
  }

  /* =========================================================================
     Terugschrijven naar een oude app: enkel wat in BOSS Service gewijzigd werd (vlag "uit"),
     in het formaat van die app, en nooit over een nieuwere wijziging van die app heen.
     ========================================================================= */
  const oudeAppSchrijven = (soort, dir) => Store.stilletjes(() => soort === 'shakerregistratie' ? schrijfShaker(dir) : schrijfWerkbonApp(dir));
  const zonderVlag = (rec, doel) => { const uit = { ...(rec.uit || {}) }; delete uit[doel]; rec.uit = uit; };
  async function schrijfNaar(dir, naam, inhoud) { const w = await (await dir.getFileHandle(naam, { create: true })).createWritable(); await w.write(inhoud); await w.close(); }
  async function leesJson(dir, naam) { try { return JSON.parse(await (await (await dir.getFileHandle(naam)).getFile()).text()); } catch { return null; } }
  async function weg(dir, naam) { try { await dir.removeEntry(naam); } catch (e) { if (e?.name !== 'NotFoundError') throw e; } }
  const tegoed = async doel => (await DB.getAll('sync')).filter(x => x.id.startsWith(`weg:${doel}:`));

  // Folder name for a shop's photos, the same way the Shakerregistratie makes it
  function winkelMap(naam) {
    let n = String(naam || '').replace(/[\\/:*?"<>|#%~]/g, '-').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 100) || 'Onbekende klant';
    if (['machines', 'fotos', norm(DATA_SUBMAP)].includes(norm(n))) n += ' (winkel)';
    return n;
  }

  async function schrijfShaker(dir) {
    const r = { gewijzigd: 0 };
    const machinesDir = await dir.getDirectoryHandle('machines', { create: true });
    // Deleted here -> delete the registration (as the Shakerregistratie itself does)
    for (const w of await tegoed('shaker')) { await weg(machinesDir, `${w.ref}.json`); await DB.del('sync', w.id); r.gewijzigd++; }

    for (const m of (await DB.getAll('machines')).filter(x => x.uit?.shaker)) {
      const s = soortVan(m);
      // The Shakerregistratie holds shakers, mixers and dispensers that were registered (have a condition)
      const hoort = !m.shakerVerwijderd && s !== 'andere' && (m.shakerId || ALLE_STAAT_VELDEN.some(v => m[v]));
      if (!hoort) { zonderVlag(m, 'shaker'); await Store.put('machines', m); r.gewijzigd++; continue; }
      // A new registration gets an id from the machine: if two devices write it back, it stays one registration
      const id = m.shakerId || `bs-${m.id}`;
      const F = m.shakerId ? await leesJson(machinesDir, `${id}.json`) : null;
      if (!F && m.shakerId && m.shakerBekend !== undefined) continue; // deleted there (or not synced yet): never bring it back
      if (F && (Number(F.updatedAt) || 0) > (m.shakerBekend || 0) && (Number(F.updatedAt) || 0) > (m.hierT || 0)) {
        zonderVlag(m, 'shaker'); await Store.put('machines', m); r.gewijzigd++; continue; // newer there: the reader takes it in
      }
      const k = App.klanten.find(x => x.id === m.klantId) || {};
      // Photos added here go into the shop's photo folder; photos removed here leave the registration
      const wegPaden = new Set(m.shakerFotosWeg || []);
      const paden = (F?.fotos || []).filter(p => !wegPaden.has(p));
      for (const p of wegPaden) {
        const delen = p.split('/'), naam = delen.pop();
        let d = dir; try { for (const x of delen) d = await d.getDirectoryHandle(x); await weg(d, naam); } catch { /* al weg */ }
      }
      for (const f of await DB.byIndex('fotos', 'ouderId', m.id)) {
        if (f.bron || !f.blob) continue;
        const mapNaam = winkelMap(winkelNaam(k.naam || F?.klantnaam || ''));
        const naam = `${id}-${f.id}.jpg`;
        await schrijfNaar(await dir.getDirectoryHandle(mapNaam, { create: true }), naam, f.blob);
        f.bron = `${mapNaam}/${naam}`;
        await Store.put('fotos', f);
        paden.push(f.bron);
      }
      const nu = Date.now();
      const data = {
        ...(F || {}), id, soort: s === 'dispenser' ? 'dispenser' : 'shaker',
        klant: F?.klant || [k.nummer || '', k.adres || '', k.postcode || ''].join('|'),
        klantnummer: F?.klantnummer || k.nummer || '', klantnaam: F?.klantnaam || k.naam || '',
        merk: m.merk || '', type: m.type || '', serienummer: m.serienummer || '', bouwjaar: m.bouwjaar ?? null, staat: m.staat || '',
        opmerking: m.opmerking || '', fotos: paden,
        createdAt: F?.createdAt || Date.parse(m.aangemaakt) || nu, createdBy: F?.createdBy || m.gewijzigdDoor || ikBen(),
        updatedAt: nu, updatedBy: ikBen() || m.gewijzigdDoor || '',
      };
      if (s === 'dispenser') { data.nozzels = m.nozzels || ''; data.borstel = m.borstel || ''; delete data.cycli; delete data.klemplaat; }
      else { data.cycli = Number.isFinite(m.cycli) ? m.cycli : null; data.klemplaat = m.klemplaat || ''; delete data.nozzels; delete data.borstel; }
      const vergelijk = o => JSON.stringify({ ...o, updatedAt: 0, updatedBy: '' });
      if (!F || vergelijk(F) !== vergelijk(data)) { await schrijfNaar(machinesDir, `${id}.json`, JSON.stringify(data, null, 2)); m.shakerBekend = nu; }
      m.shakerId = id;
      m.shakerFotosWeg = [];
      zonderVlag(m, 'shaker');
      await Store.put('machines', m);
      r.gewijzigd++;
    }
    return r;
  }

  const APP_SOORT = { shaker: 'Shaker', mixer: 'Mixer', dispenser: 'Dispenser', andere: 'Andere' };
  function naarAppLijst(store, rec, F, id, nu) {
    // (that app has no GSM field: telephone and GSM go together in its "telefoon")
    if (store === 'klanten') return { ...(F || {}), ...Object.fromEntries(KLANT_VELDEN.map(v => [v, rec[v] ?? ''])), telefoon: telMetGsm(rec), id, gewijzigd: nu };
    if (store === 'machines') {
      const k = App.klanten.find(x => x.id === rec.klantId);
      return { ...(F || {}), id, klantId: k?.werkbonAppId || rec.klantId, model: rec.type || '', fabrikant: rec.merk || '', soort: APP_SOORT[soortVan(rec)], serienummer: rec.serienummer || '', gewijzigd: nu };
    }
    if (store === 'onderdelen') return { ...(F || {}), id, artikelnr: rec.artikelnr, omschrijving: rec.omschrijving, prijs: parseNum(rec.prijs), eenheid: rec.eenheid || 'st', gewijzigd: nu };
    return { ...(F || {}), id, naam: rec.naam, prefix: rec.prefix || '', actief: rec.actief !== false, beheerder: F?.beheerder ?? false, gewijzigd: nu };
  }
  const appId = (store, rec) => (store === 'machines' || store === 'klanten') ? (rec.werkbonAppId || rec.id) : rec.id;

  async function schrijfWerkbonApp(dir) {
    const r = { gewijzigd: 0 };
    const app = await submap(dir, 'App-gegevens');
    if (!app) return r;
    const wegLijst = await tegoed('app');
    const wbDir = await app.getDirectoryHandle('werkbonnen', { create: true });
    const fotoDir = await app.getDirectoryHandle('fotos', { create: true });

    // 1. Werkbonnen: App-gegevens/werkbonnen/<id>.json (deleting the file deletes it in that app too)
    for (const w of wegLijst.filter(x => x.store === 'werkbonnen')) { await weg(wbDir, `${w.ref}.json`); await DB.del('sync', w.id); r.gewijzigd++; }
    const nodig = { klanten: new Set(), machines: new Set() };
    for (const wb of (await DB.getAll('werkbonnen')).filter(x => x.uit?.app)) {
      if (App.wb?.id === wb.id) continue; // open in the editor: written once it is closed
      if (!/^[a-z0-9]+$/.test(wb.id)) { zonderVlag(wb, 'app'); await Store.put('werkbonnen', wb); continue; } // that app only reads such names
      const F = await leesJson(wbDir, `${wb.id}.json`);
      if (!F && wb.bronGewijzigd !== undefined) continue; // deleted in the Werkbonnen-app (or not synced yet): never bring it back
      if (F?.gewijzigd && F.gewijzigd !== wb.bronGewijzigd && (Date.parse(F.gewijzigd) || 0) > (wb.hierT || 0)) {
        zonderVlag(wb, 'app'); await Store.put('werkbonnen', wb); r.gewijzigd++; continue; // newer there: the reader takes it in
      }
      const fotos = [];
      for (const f of (await DB.byIndex('fotos', 'ouderId', wb.id)).sort((a, b) => String(a.datum).localeCompare(String(b.datum)))) {
        if (!f.blob) continue;
        try { await fotoDir.getFileHandle(`${f.id}.jpg`); } catch { await schrijfNaar(fotoDir, `${f.id}.jpg`, f.blob); }
        fotos.push({ id: f.id, werkbonId: wb.id, naam: `foto-${Date.parse(f.datum) || Date.now()}.jpg`, bijschrift: f.bijschrift || '', datum: f.datum, sp: true });
      }
      const { _t, uit, hierT, bron, bronGewijzigd, inspectie, ...rest } = wb;
      const m = wb.machine;
      const gewijzigd = new Date().toISOString();
      const k = wb.klantId ? await DB.get('klanten', wb.klantId) : null, mc = wb.machineId ? await DB.get('machines', wb.machineId) : null;
      rest.klantId = k?.werkbonAppId || wb.klantId || null;
      rest.machineId = mc?.werkbonAppId || wb.machineId || null;
      const data = { ...(F || {}), ...rest, machine: m ? { model: m.type || '', fabrikant: m.merk || '', soort: APP_SOORT[soortVan(m)], serienummer: m.serienummer || '' } : null, fotos, gewijzigd };
      await schrijfNaar(wbDir, `${wb.id}.json`, JSON.stringify(data));
      wb.bronGewijzigd = gewijzigd;
      zonderVlag(wb, 'app');
      await Store.put('werkbonnen', wb);
      if (wb.klantId) nodig.klanten.add(wb.klantId);
      if (wb.machineId) nodig.machines.add(wb.machineId);
      r.gewijzigd++;
    }

    // 2. Lists: App-gegevens/lijsten.json, merged per record like the Werkbonnen-app does (newest "gewijzigd" wins)
    const LIJSTEN = ['klanten', 'machines', 'onderdelen', 'monteurs'];
    const bestand = await bestandOp(app, 'lijsten.json');
    let L;
    try { L = bestand ? JSON.parse(await bestand.text()) : { versie: 1, verwijderd: {} }; } catch { return r; } // half gesynchroniseerd: later opnieuw
    const vies = {};
    for (const s of LIJSTEN) vies[s] = (await DB.getAll(s)).filter(x => x.uit?.app);
    // Customers and machines of written werkbonnen (and the customer of a written machine) must exist in that app's lists
    for (const m of vies.machines) if (m.klantId) nodig.klanten.add(m.klantId);
    for (const s of ['machines', 'klanten']) {
      const daar = new Set((L[s] || []).map(x => x.id));
      for (const id of nodig[s]) {
        const rec = await DB.get(s, id);
        if (rec && !daar.has(appId(s, rec)) && !vies[s].some(x => x.id === id)) { vies[s].push(rec); if (s === 'machines' && rec.klantId) nodig.klanten.add(rec.klantId); }
      }
    }
    const wegL = wegLijst.filter(x => LIJSTEN.includes(x.store));
    if (!LIJSTEN.some(s => vies[s].length) && !wegL.length) return r;
    const nu = new Date().toISOString();
    const geschreven = [];
    for (const s of LIJSTEN) {
      const perId = new Map((L[s] || []).map(x => [x.id, x]));
      for (const rec of vies[s]) {
        const id = appId(s, rec), F = perId.get(id);
        if (F?.gewijzigd && F.gewijzigd !== rec.appGewijzigd && (Date.parse(F.gewijzigd) || 0) > (rec.hierT || 0)) { geschreven.push([s, rec, null]); continue; }
        perId.set(id, naarAppLijst(s, rec, F, id, nu));
        geschreven.push([s, rec, id]);
      }
      for (const w of wegL.filter(x => x.store === s)) { perId.delete(w.ref); L.verwijderd ??= {}; (L.verwijderd[s] ??= {})[w.ref] = nu; }
      L[s] = [...perId.values()];
    }
    // Like the Werkbonnen-app: check right before writing that nobody else saved the lists meanwhile
    const nogEens = await bestandOp(app, 'lijsten.json');
    if (bestand && (!nogEens || nogEens.lastModified !== bestand.lastModified || nogEens.size !== bestand.size)) return r; // next sync again
    L.versie ??= 1;
    await schrijfNaar(app, 'lijsten.json', JSON.stringify(L));
    for (const w of wegL) await DB.del('sync', w.id);
    for (const [s, rec, id] of geschreven) {
      if (id) { rec.appGewijzigd = nu; if (s === 'machines' || s === 'klanten') rec.werkbonAppId = rec.werkbonAppId || (id !== rec.id ? id : undefined); }
      zonderVlag(rec, 'app');
      await Store.put(s, rec);
      r.gewijzigd++;
    }
    return r;
  }

  async function oudeAppLezen(soort, dir) {
    if (soort === 'shakerregistratie') {
      const perPad = new Map();
      for await (const [n, h] of bestandenIn(dir)) if (/^klanten.*\.csv$/i.test(n) || n === 'klanten.json') perPad.set(n, await h.getFile());
      const machinesDir = await submap(dir, 'machines');
      const fotoPaden = new Set();
      if (machinesDir) for await (const [n, h] of bestandenIn(machinesDir)) {
        if (!n.endsWith('.json')) continue;
        try {
          const f = await h.getFile();
          perPad.set('machines/' + n, f);
          for (const p of JSON.parse(await f.text()).fotos || []) fotoPaden.add(p);
        } catch { /* half gesynchroniseerd */ }
      }
      // Only fetch the photos that are not here yet
      const al = new Set((await DB.getAll('fotos')).map(f => f.bron).filter(Boolean));
      for (const p of fotoPaden) {
        if (al.has(p)) continue;
        const f = await bestandOp(dir, p) || await bestandOp(dir, 'fotos/' + p);
        if (f) perPad.set(p, f);
      }
      if (![...perPad.keys()].some(p => p.startsWith('machines/') || p.startsWith('klanten'))) return { gewijzigd: 0 };
      return shakerUit(perPad);
    }
    // Werkbonnen-app: App-gegevens/lijsten.json, werkbonnen/<id>.json and fotos/<id>.jpg
    const app = await submap(dir, 'App-gegevens');
    if (!app) return { gewijzigd: 0 };
    const data = { app: 'werkbonnen', klanten: [], machines: [], onderdelen: [], monteurs: [], werkbonnen: [], fotos: [] };
    const lijsten = await bestandOp(app, 'lijsten.json');
    if (lijsten) { try { Object.assign(data, JSON.parse(await lijsten.text()), { app: 'werkbonnen' }); } catch { /* bezig met synchroniseren */ } }
    const fotoIds = new Set((await DB.getAll('fotos')).map(f => f.id));
    const wbDir = await submap(app, 'werkbonnen');
    if (wbDir) for await (const [n, h] of bestandenIn(wbDir)) {
      if (!n.endsWith('.json')) continue;
      try {
        const w = JSON.parse(await (await h.getFile()).text());
        data.werkbonnen.push(w);
        for (const f of w.fotos || []) {
          if (fotoIds.has(f.id)) continue;
          const bestand = await bestandOp(app, `fotos/${f.id}.jpg`);
          if (bestand) data.fotos.push({ ...f, werkbonId: f.werkbonId || w.id, blob: new Blob([await bestand.arrayBuffer()], { type: 'image/jpeg' }) });
        }
      } catch { /* half gesynchroniseerd: volgende keer */ }
    }
    data.settings = undefined;
    return werkbonBackup(data, { live: true });
  }

  /* ---------- CSV ---------- */
  async function klantenCsv(text) {
    const rows = csvToObjects(text, {
      nummer: ['nummer', 'klantnummer', 'klantnr', 'nr'], naam: ['naam', 'klant', 'klantnaam', 'name'], groep: ['groep', 'klantgroep'],
      adres: ['adres', 'straat'], postcode: ['postcode', 'pc'], gemeente: ['gemeente', 'plaats', 'stad'], land: ['land'],
      telefoon: ['telefoon', 'tel', 'gsm'], email: ['email', 'e-mail', 'mail'], contact: ['contact', 'contactpersoon'], btw: ['btw', 'btw-nummer', 'btwnummer'],
    }).filter(r => r.naam);
    if (!rows.length) return null;
    let nieuw = 0, bijgewerkt = 0;
    for (const row of rows) {
      const nr = sleutel(row.nummer);
      const k = App.klanten.find(x => (nr ? sleutel(x.nummer) === nr : true) && sleutel(x.naam) === sleutel(row.naam));
      if (k) { let n = 0; for (const [f, v] of Object.entries(row)) if (v && k[f] !== v) { k[f] = v; n++; } if (n) { await Store.put('klanten', k); bijgewerkt++; } }
      else { await nieuweKlant(row, vasteId('kl', sleutel(`${row.nummer || ''}|${row.naam}`))); nieuw++; }
    }
    return { nieuw, bijgewerkt };
  }

  async function onderdelenCsv(text) {
    const rows = csvToObjects(text, {
      artikelnr: ['artikelnr', 'artikelnummer', 'artikel', 'code', 'itemcode'], omschrijving: ['omschrijving', 'naam', 'description', 'benaming'],
      prijs: ['prijs', 'verkoopprijs', 'eenheidsprijs', 'price'], eenheid: ['eenheid', 'unit'],
    }).filter(r => r.artikelnr && r.omschrijving);
    if (!rows.length) return 0;
    await Store.bulkPut('onderdelen', rows.map(r => ({ id: r.artikelnr, artikelnr: r.artikelnr, omschrijving: r.omschrijving, prijs: parseNum(r.prijs), eenheid: r.eenheid || 'st' })));
    return rows.length;
  }

  /* ---------- Back-up van deze app ---------- */
  async function backupDownloaden() {
    const data = { app: 'boss-service', versie: 1, gemaakt: new Date().toISOString() };
    for (const st of DB.STORES) data[st] = await DB.getAll(st);
    data.fotos = await Promise.all(data.fotos.map(async ({ blob, ...f }) => ({ ...f, beeld: await blobNaarDataUrl(blob) })));
    download(`boss-service-backup-${today()}.json`, JSON.stringify(data), 'application/json');
  }
  async function backupTerugzetten(file) {
    let data;
    try { data = JSON.parse(await readText(file)); } catch { toast('Dit is geen geldig back-upbestand'); return false; }
    if (data.app !== 'boss-service') { toast(data.app === 'werkbonnen' ? 'Dit is een back-up van de Werkbonnen-app: gebruik "Gegevens importeren".' : 'Dit is geen back-up van deze app'); return false; }
    if (!confirm(`Back-up van ${fmtDateTime(data.gemaakt)} terugzetten? Alle huidige gegevens op dit toestel worden vervangen.`)) return false;
    data.fotos = await Promise.all((data.fotos || []).map(async ({ beeld, ...f }) => ({ ...f, blob: await dataUrlNaarBlob(beeld) })));
    for (const st of DB.STORES) { await DB.clear(st); await DB.bulkPut(st, data[st] || []); }
    return true;
  }

  return { werkbonBackup, shakerMap, oudeAppSignatuur, oudeAppLezen, oudeAppSchrijven, klantenCsv, onderdelenCsv, backupDownloaden, backupTerugzetten };
})();
