// Synchronisatie met twee gedeelde mappen (bv. met OneDrive gesynchroniseerde SharePoint-mappen):
//   Werkbonnenmap: werkbonnen/, fotos/ (van werkbonnen), onderdelen/, monteurs/
//   Machinemap:    klanten/, machines/, fotos/ (van machines)
// Elk record is één JSON-bestand; een foto is een .json (gegevens) plus een .jpg.
// Alles wordt eerst op het toestel bewaard; de app vergelijkt toestel en map bij het openen,
// elke 30 seconden, kort na elke wijziging en met "Nu synchroniseren".
// Per record wint de laatste wijziging (_t, tijdstip in ms). Een verwijderd record wordt in de map
// een klein bestand { id, verwijderd: true }, zodat ook andere toestellen het verwijderen.
// Werkt met de File System Access API: Edge of Chrome op een pc.
//
// Delen met de oude apps: je mag de bestaande map van de Shakerregistratie of van de Werkbonnen-app
// kiezen. BOSS Service schrijft dan enkel in de submap "BOSS Service" (die de oude apps nooit lezen
// of opruimen) en leest bij elke synchronisatie hun gegevens mee in. Aan hun bestanden verandert niets.

const SYNC_MAPPEN = {
  werkbonnen: { titel: 'Werkbonnenmap', collecties: ['werkbonnen', 'onderdelen', 'monteurs', 'extern', 'fotos'], voorbeeld: 'BOSS Service - Werkbonnen' },
  // driverdata: the health per dispenser backup from Dispenser Insights (shared, so a colleague who did not scan sees it too)
  machines: { titel: 'Machinemap', collecties: ['klanten', 'machines', 'incidenten', 'driverdata', 'fotos'], voorbeeld: 'BOSS Service - Machines' },
};
const DATA_SUBMAP = 'BOSS Service'; // our own files always live in this subfolder of the chosen folder
const OUDE_APPS = { 'werkbonnen-app': 'Werkbonnen-app', shakerregistratie: 'Shakerregistratie' };
const MAP_VAN = { klanten: 'machines', machines: 'machines', incidenten: 'machines', driverdata: 'machines', werkbonnen: 'werkbonnen', onderdelen: 'werkbonnen', monteurs: 'werkbonnen', extern: 'werkbonnen' };
// (fotos also holds the mails linked to an incident: they go with the incidents to the machine folder)
const mapVoor = (store, rec) => store === 'fotos' ? (rec?.ouderType === 'machine' || rec?.ouderType === 'incident' ? 'machines' : 'werkbonnen') : MAP_VAN[store];
// Which old app should hear about a change made in BOSS Service ("terugschrijven"):
// shaker = Shakerregistratie (machines), app = Werkbonnen-app (werkbonnen and its lists)
const UIT_DOELEN = { machines: ['shaker', 'app'], werkbonnen: ['app'], klanten: ['app'], onderdelen: ['app'], monteurs: ['app'] };
let stilDiepte = 0;

// Every change to shared data goes through Store: it stamps the record and schedules a sync.
// A change by the user also gets "uit" flags (to write back to the old apps) and hierT (when it
// was changed here, to compare with changes in the old apps). Reading data in from the old apps
// runs "stilletjes": then nothing is flagged, so it is never written back to where it came from.
const Store = {
  async stilletjes(fn) { stilDiepte++; try { return await fn(); } finally { stilDiepte--; } },
  markeer(store, obj) {
    if (stilDiepte || !UIT_DOELEN[store]) return;
    obj.uit = { ...(obj.uit || {}), ...Object.fromEntries(UIT_DOELEN[store].map(d => [d, true])) };
    obj.hierT = Date.now();
  },
  async put(store, obj) {
    Store.markeer(store, obj);
    obj._t = Date.now();
    await DB.put(store, obj);
    if (store === 'fotos' && !stilDiepte) await Store.ouderGewijzigd(obj);
    MapSync.gewijzigd();
    return obj;
  },
  async bulkPut(store, arr) {
    const t = Date.now();
    for (const o of arr) { Store.markeer(store, o); o._t = t; }
    await DB.bulkPut(store, arr);
    if (store === 'fotos' && !stilDiepte) for (const f of new Map(arr.map(f => [f.ouderId, f])).values()) await Store.ouderGewijzigd(f);
    MapSync.gewijzigd();
    return arr.length;
  },
  async del(store, id) {
    const rec = await DB.get(store, id);
    await DB.del(store, id);
    if (rec) await DB.put('verwijderd', { id: `${store}:${id}`, store, recId: id, map: mapVoor(store, rec), _t: Date.now() });
    if (rec && !stilDiepte) await Store.uitVerwijderd(store, rec);
    MapSync.gewijzigd();
  },
  async bulkDel(store, ids) { for (const id of ids) await Store.del(store, id); },
  // A photo was added or removed: its machine or werkbon has to be written back again
  async ouderGewijzigd(foto) {
    const ps = foto.ouderType === 'machine' ? 'machines' : 'werkbonnen';
    const p = await DB.get(ps, foto.ouderId);
    if (!p) return;
    Store.markeer(ps, p);
    p._t = Date.now();
    await DB.put(ps, p);
  },
  // Deleted here: remember to delete it in the old apps too (otherwise it would be read in again)
  async uitVerwijderd(store, rec) {
    const weg = o => DB.put('sync', { id: `weg:${o.doel}:${o.store}:${o.ref}`, ...o, t: Date.now() });
    if (store === 'fotos') {
      if (rec.ouderType === 'machine' && rec.bron) {
        const m = await DB.get('machines', rec.ouderId);
        if (m) { m.shakerFotosWeg = [...(m.shakerFotosWeg || []), rec.bron]; await DB.put('machines', m); }
      }
      return Store.ouderGewijzigd(rec);
    }
    if (store === 'machines' && rec.shakerId) await weg({ doel: 'shaker', store, ref: rec.shakerId });
    if (UIT_DOELEN[store]?.includes('app')) await weg({ doel: 'app', store, ref: store === 'machines' ? (rec.werkbonAppId || rec.id) : rec.id });
  },
};

const MapSync = (() => {
  const ondersteund = 'showDirectoryPicker' in window;
  const st = { handles: { werkbonnen: null, machines: null }, toegang: { werkbonnen: false, machines: false }, oud: {}, fout: {}, bezig: false, opnieuw: false, laatst: 0, voortgang: '' };
  const oudSig = {}; // per folder: fingerprint of the old app's files, so they are only read again after a change
  const cache = new Map(); // "map/collectie/bestand" -> { sig, data }: unchanged files are not read again
  let timer = null;
  const metLimiet = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('tijdslimiet')), ms))]);

  /* ---------- Mappen kiezen ---------- */
  async function laad() {
    for (const map of Object.keys(SYNC_MAPPEN)) {
      const rec = await DB.get('sync', 'map:' + map).catch(() => null);
      st.handles[map] = rec?.handle || null;
      st.toegang[map] = false;
      if (!rec?.handle) continue;
      try { st.toegang[map] = (await metLimiet(rec.handle.queryPermission({ mode: 'readwrite' }), 4000)) === 'granted'; }
      catch { st.fout[map] = 'De map is niet meer bereikbaar. Kies ze opnieuw.'; }
    }
    teken();
  }

  // Which old app (if any) also uses this folder
  async function oudeApp(h) {
    const namen = [];
    for await (const [n, e] of h.entries()) namen.push([n, e.kind]);
    if (namen.some(([n, k]) => k === 'directory' && n === 'App-gegevens')) return 'werkbonnen-app';
    if (namen.some(([n, k]) => k === 'directory' && n === 'machines') && namen.some(([n, k]) => k === 'file' && (/^klanten.*\.csv$/i.test(n) || n === 'klanten.json'))) return 'shakerregistratie';
    return '';
  }

  async function controleer(map, h) {
    const ander = map === 'werkbonnen' ? 'machines' : 'werkbonnen';
    if (st.handles[ander] && await st.handles[ander].isSameEntry(h)) return `Dit is al de ${SYNC_MAPPEN[ander].titel.toLowerCase()}. Kies een andere map.`;
    try {
      const sub = await h.getDirectoryHandle(DATA_SUBMAP);
      const d = JSON.parse(await (await (await sub.getFileHandle('boss-service.json')).getFile()).text());
      if (d.map && d.map !== map) return `Dit is de ${SYNC_MAPPEN[d.map]?.titel.toLowerCase() || 'andere map'} van BOSS Service. Kies de ${SYNC_MAPPEN[map].titel.toLowerCase()}.`;
    } catch { /* nog geen gegevens van BOSS Service in deze map */ }
    return '';
  }

  async function kies(map) {
    if (!ondersteund) { toast('Een map kiezen kan enkel in Edge of Chrome op een pc.'); return false; }
    let h;
    try { h = await window.showDirectoryPicker({ id: 'boss-service-' + map, mode: 'readwrite' }); }
    catch (e) { if (e?.name !== 'AbortError') toast('De map kon niet geopend worden.'); return false; }
    const fout = await controleer(map, h);
    if (fout) { if (fout !== 'geannuleerd') alert(fout); return false; }
    await zetHandle(map, h, true);
    const oud = await oudeApp(h).catch(() => '');
    toast(`${SYNC_MAPPEN[map].titel} gekozen: ${h.name}${oud ? ` (gedeeld met de ${OUDE_APPS[oud]})` : ''}`);
    await sync();
    return true;
  }

  async function zetHandle(map, h, bewaar) {
    st.handles[map] = h; st.toegang[map] = true; delete st.fout[map]; delete st.oud[map]; delete oudSig[map];
    for (const k of [...cache.keys()]) if (k.startsWith(map + '/')) cache.delete(k);
    if (bewaar) await DB.put('sync', { id: 'map:' + map, handle: h });
    teken();
  }

  async function ontkoppel(map) {
    await DB.del('sync', 'map:' + map);
    st.handles[map] = null; st.toegang[map] = false; delete st.fout[map]; delete st.oud[map]; delete oudSig[map];
    teken();
  }

  const toegangNodig = () => Object.keys(SYNC_MAPPEN).filter(m => st.handles[m] && !st.toegang[m]);
  // Must run from a click (the browser asks the user)
  async function geefToegang() {
    for (const map of toegangNodig()) {
      try { st.toegang[map] = (await st.handles[map].requestPermission({ mode: 'readwrite' })) === 'granted'; }
      catch { st.fout[map] = 'De map is niet meer bereikbaar. Kies ze opnieuw.'; }
    }
    teken();
    await sync();
  }

  /* ---------- Bestanden ---------- */
  const veilig = s => String(s).replace(/[\\/:*?"<>|%#~]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  // File of a photo or linked mail next to its record (photos .jpg; a mail keeps its .msg / .eml)
  const blobNaam = (id, rec) => `${veilig(id)}.${/^[a-z0-9]{1,5}$/i.test(rec?.ext || '') ? rec.ext : 'jpg'}`;
  const bestandsnaam = (col, rec) => col === 'extern' ? `${veilig(`${rec.partner || 'extern'} ${rec.nummer || ''}`.trim())} ${veilig(rec.id)}.json` : col === 'werkbonnen' ? `${veilig(rec.nummer || 'werkbon')} ${veilig(rec.id)}.json` : `${veilig(rec.id)}.json`;
  async function schrijfBestand(dir, naam, inhoud) {
    const w = await (await dir.getFileHandle(naam, { create: true })).createWritable();
    await w.write(inhoud);
    await w.close();
  }
  async function leesBlob(dir, naam) { try { return await (await dir.getFileHandle(naam)).getFile(); } catch { return null; } }
  async function bestaat(dir, naam) { try { await dir.getFileHandle(naam); return true; } catch { return false; } }
  async function onthoud(dir, key, naam, data) {
    try { const f = await (await dir.getFileHandle(naam)).getFile(); cache.set(key, { sig: f.lastModified + ':' + f.size, data }); } catch { cache.delete(key); }
  }

  /* ---------- Synchroniseren ---------- */
  function gewijzigd() { clearTimeout(timer); timer = setTimeout(() => sync(), 1500); }

  async function sync() {
    const mappen = Object.keys(SYNC_MAPPEN).filter(m => st.handles[m] && st.toegang[m]);
    if (!mappen.length) return false;
    if (st.bezig) { st.opnieuw = true; return false; }
    st.bezig = true; teken();
    let veranderd = false;
    try {
      // 1. Our own files first (a new device then knows which old records are already linked),
      // 2. then what the old apps changed in a shared folder (read only),
      // 3. and if that changed anything here, write it to our own files right away.
      const mislukt = new Set();
      const stap = async (map, fn) => {
        if (mislukt.has(map)) return false;
        try { return await fn(map); }
        catch (e) {
          mislukt.add(map);
          st.fout[map] = e?.name === 'NotAllowedError' ? 'Geen toestemming om in de map te schrijven.'
            : e?.name === 'NotFoundError' ? 'De map is niet meer gevonden (verplaatst of hernoemd?). Kies ze opnieuw.'
            : 'De map kon niet gelezen worden. Is OneDrive actief?';
          if (e?.name === 'NotAllowedError') st.toegang[map] = false;
          console.warn('Synchronisatie', map, e);
          return false;
        }
      };
      for (const map of mappen) if (await stap(map, syncMap)) veranderd = true;
      if (veranderd) await loadCache(); // the old-app readers match against the lists in memory
      let oudGewijzigd = false;
      // The old apps only once this device has ALL shared data (both folders, read without errors in this round).
      // Their readers make customers and machines; on a device that has only one folder (e.g. the werkbonnen folder of
      // a new colleague) those would be new copies that overwrite the shared records, history included.
      const allesBinnen = Object.keys(SYNC_MAPPEN).every(m => mappen.includes(m)) && !mislukt.size;
      // Write back what was changed here first, then read what the old apps changed
      if (allesBinnen) for (const map of mappen) if (await stap(map, schrijfOudeApp)) { veranderd = true; oudGewijzigd = true; }
      if (allesBinnen) for (const map of mappen) if (await stap(map, leesOudeApp)) { veranderd = true; oudGewijzigd = true; }
      if (oudGewijzigd) for (const map of mappen) await stap(map, syncMap);
      for (const map of mappen) if (!mislukt.has(map)) delete st.fout[map];
      st.laatst = Date.now();
    } finally {
      st.bezig = false; st.voortgang = '';
      teken();
    }
    if (veranderd) await MapSync.onChange?.();
    if (st.opnieuw) { st.opnieuw = false; setTimeout(() => sync(), 200); }
    return veranderd;
  }

  // Changes made here go to the files of the old app, in its own format
  async function schrijfOudeApp(map) {
    const h = st.handles[map];
    const soort = await oudeApp(h);
    st.oud[map] = soort;
    if (!soort) return false;
    const r = await Import.oudeAppSchrijven(soort, h);
    if (r.gewijzigd) await loadCache();
    return r.gewijzigd > 0;
  }

  // Data of the Shakerregistratie / Werkbonnen-app in a shared folder: read again only when their files changed
  async function leesOudeApp(map) {
    const h = st.handles[map];
    const soort = await oudeApp(h);
    st.oud[map] = soort;
    if (!soort) return false;
    const sig = await Import.oudeAppSignatuur(soort, h);
    if (sig === oudSig[map]) return false;
    const r = await Import.oudeAppLezen(soort, h);
    oudSig[map] = sig;
    if (r.gewijzigd) await loadCache();
    return r.gewijzigd > 0;
  }

  async function syncMap(map) {
    const dir = await st.handles[map].getDirectoryHandle(DATA_SUBMAP, { create: true });
    if (!(await bestaat(dir, 'boss-service.json'))) await schrijfBestand(dir, 'boss-service.json', JSON.stringify({ app: 'boss-service', map, uitleg: 'Gegevens van de app BOSS Service. Pas deze bestanden niet met de hand aan.' }, null, 2));
    let veranderd = false, geschreven = 0;
    const tombs = (await DB.getAll('verwijderd')).filter(t => t.map === map);
    for (const col of SYNC_MAPPEN[map].collecties) {
      const sub = await dir.getDirectoryHandle(col, { create: true });
      // What the folder holds: per id the newest file; OneDrive conflict copies ("x-PC.json") are cleaned up
      const remote = new Map();
      for await (const [naam, h] of sub.entries()) {
        if (h.kind !== 'file' || !naam.endsWith('.json')) continue;
        const key = `${map}/${col}/${naam}`;
        let data;
        try {
          const f = await h.getFile();
          const sig = f.lastModified + ':' + f.size;
          const c = cache.get(key);
          if (c && c.sig === sig) data = c.data;
          else { data = JSON.parse(await f.text()); cache.set(key, { sig, data }); }
        } catch { continue; } // half gesynchroniseerd: volgende keer opnieuw
        if (!data?.id) continue;
        const cur = remote.get(data.id);
        if (!cur) remote.set(data.id, { naam, data, extra: [] });
        else if ((data._t || 0) > (cur.data._t || 0)) { cur.extra.push(cur.naam); cur.naam = naam; cur.data = data; }
        else cur.extra.push(naam);
      }
      let local = await DB.getAll(col);
      if (col === 'fotos') local = local.filter(f => mapVoor('fotos', f) === map);
      const lokaal = new Map(local.map(r => [r.id, r]));
      const weg = new Map(tombs.filter(t => t.store === col).map(t => [t.recId, t]));

      for (const id of new Set([...remote.keys(), ...lokaal.keys(), ...weg.keys()])) {
        const r = remote.get(id), l = lokaal.get(id), t = weg.get(id);
        const rt = r ? (r.data._t || 0) : -1;
        const lt = l ? (l._t || 0) : t ? t._t : -1;
        if (r && rt > lt) {
          // The folder is newer: take it over on this device
          if (r.data.verwijderd) {
            if (l) { await DB.del(col, id); veranderd = true; }
          } else if (!(col === 'werkbonnen' && App.wb?.id === id)) {
            let rec = r.data;
            if (col === 'fotos') { const blob = await leesBlob(sub, rec.bestand || blobNaam(id, rec)); if (!blob) continue; rec = { ...rec, blob }; delete rec.bestand; }
            await DB.put(col, rec);
            veranderd = true;
          }
          if (t) await DB.del('verwijderd', t.id);
        } else if (l && lt > rt) {
          // This device is newer: write it to the folder
          const naam = r?.naam || bestandsnaam(col, l);
          let data = l;
          if (col === 'fotos') {
            const bestand = blobNaam(id, l);
            if (!(await bestaat(sub, bestand))) await schrijfBestand(sub, bestand, l.blob);
            data = { ...l, bestand }; delete data.blob;
          }
          await schrijfBestand(sub, naam, JSON.stringify(data));
          await onthoud(sub, `${map}/${col}/${naam}`, naam, data);
          if (++geschreven % 20 === 0) { st.voortgang = `↑ ${geschreven}`; teken(); }
        } else if (!l && t && t._t > rt) {
          // Deleted on this device: let the folder (and so the other devices) know
          if (r && !r.data.verwijderd) {
            const data = { id, verwijderd: true, _t: t._t };
            await schrijfBestand(sub, r.naam, JSON.stringify(data));
            await onthoud(sub, `${map}/${col}/${r.naam}`, r.naam, data);
            if (col === 'fotos') { try { await sub.removeEntry(r.data.bestand || blobNaam(id, r.data)); } catch { /* al weg */ } }
          }
          await DB.del('verwijderd', t.id);
        } else if (t && !l) await DB.del('verwijderd', t.id);
        for (const naam of r?.extra || []) { try { await sub.removeEntry(naam); cache.delete(`${map}/${col}/${naam}`); } catch { /* al weg */ } }
      }
    }
    return veranderd;
  }

  // Everyone works on the same data: this device has both shared folders, access to them, and read them in this
  // session without errors. Otherwise a reason (and importing or making customers from Excel waits).
  function nietKlaar() {
    if (!ondersteund) return 'Deze browser kan de gedeelde mappen niet openen: gebruik Microsoft Edge of Google Chrome op een pc.';
    const ontbreekt = Object.keys(SYNC_MAPPEN).filter(m => !st.handles[m]);
    if (ontbreekt.length) return `Dit toestel is nog niet gekoppeld aan de gedeelde ${ontbreekt.map(m => SYNC_MAPPEN[m].titel.toLowerCase()).join(' en de ')}. Kies ze in Instellingen › Gedeelde mappen.`;
    if (toegangNodig().length) return 'De browser vraagt opnieuw toegang tot de gedeelde mappen. Klik bovenaan op "Toegang geven".';
    if (!st.laatst || Object.keys(st.fout).length) return 'De gedeelde mappen zijn nog niet (volledig) ingelezen. Wacht tot bovenaan ✓ staat en probeer opnieuw.';
    return '';
  }

  /* ---------- Status ---------- */
  function status() {
    const gekozen = Object.keys(SYNC_MAPPEN).filter(m => st.handles[m]);
    if (!gekozen.length) return { tekst: '', soort: 'uit' };
    if (toegangNodig().length) return { tekst: '🔒 Toegang geven', soort: 'toegang' };
    if (Object.keys(st.fout).length) return { tekst: '⚠ Map', soort: 'fout' };
    if (st.bezig) return { tekst: st.voortgang || '↻ Bezig…', soort: 'bezig' };
    return { tekst: st.laatst ? `✓ ${new Date(st.laatst).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' })}` : '✓', soort: 'ok' };
  }
  function teken() {
    // A device that does not work with the shared folders: say so on every page (its data stays on this device only)
    const melding = document.getElementById('gedeeld-melding');
    if (melding) {
      const ontbreekt = !ondersteund || Object.keys(SYNC_MAPPEN).some(m => !st.handles[m]);
      melding.hidden = !ontbreekt;
      if (ontbreekt) melding.innerHTML = `<b>⚠ Niet gekoppeld aan de gedeelde gegevens.</b> ${esc(nietKlaar())} Tot dan staat wat je hier invoert alleen op dit toestel, en zien collega's het niet. ${ondersteund ? '<a href="#/instellingen">Gedeelde mappen kiezen</a>' : ''}`;
    }
    const el = document.getElementById('sync');
    if (!el) return;
    const s = status();
    el.hidden = s.soort === 'uit';
    el.textContent = s.tekst;
    el.dataset.soort = s.soort;
    el.title = s.soort === 'toegang' ? 'De browser vraagt opnieuw toegang tot de gedeelde mappen. Klik om toegang te geven.'
      : s.soort === 'fout' ? Object.values(st.fout).join(' ')
      : 'Gedeelde mappen' + (st.laatst ? ', laatst gesynchroniseerd om ' + new Date(st.laatst).toLocaleTimeString('nl-BE') : '');
  }

  setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 30000);
  window.addEventListener('focus', () => sync());

  return {
    ondersteund, laad, kies, ontkoppel, geefToegang, toegangNodig, sync, gewijzigd, status, teken, nietKlaar,
    get state() { return st; },
    zetHandle, controleer, oudeApp, // ook voor testen met een map in de eigen browseropslag
    onChange: null,
  };
})();
