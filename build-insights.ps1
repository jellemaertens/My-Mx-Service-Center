# Maakt insights/insights.html: een kopie van HA Dispenser Insights (de Driverdatabase-tool) met een
# kleine brug naar BOSS Service. Het origineel wordt enkel gelezen en blijft ongewijzigd.
# Gebruik (na een nieuwe versie van de tool): powershell -ExecutionPolicy Bypass -File build-insights.ps1
# Neemt automatisch de hoogste versie "HA Dispenser Insights N.N.html" uit de map van de tool.
param([string]$ToolMap = (Join-Path (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)) 'Driverdatabase integration'))
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8 = New-Object System.Text.UTF8Encoding($false)

$bron = Get-ChildItem -LiteralPath $ToolMap -Filter 'HA Dispenser Insights *.html' |
  Where-Object { $_.Name -match 'Insights (\d+)\.(\d+)\.html$' } |
  Sort-Object { [int]([regex]::Match($_.Name, '(\d+)\.(\d+)\.html$').Groups[1].Value) }, { [int]([regex]::Match($_.Name, '(\d+)\.(\d+)\.html$').Groups[2].Value) } |
  Select-Object -Last 1
if (-not $bron) { throw "Geen 'HA Dispenser Insights N.N.html' gevonden in $ToolMap" }
$html = [IO.File]::ReadAllText($bron.FullName, $utf8)

# The bridge runs inside the tool's own module (so it can use openShare, healthRows, ...); it is put right
# before the module closes. Messages: tool -> BOSS {bossInsights:1, type: 'klaar'|'share'|'gezondheid'|'geopend'},
# BOSS -> tool {bossService:1, type: 'open'|'home'|'winkels'}.
$brug = @'

/* ---------- BOSS Service: what a "Contacted" tick was about (added by build-insights.ps1) ----------
   (1) Every contact shows the pump alerts it covered: those between the previous contact and this one.
   (2) A new tick also stores those alerts in the shared contacts file ("over": [[time, channel, colorant], …]),
       so they stay right when the backups are read again over another period. Older ticks use (1).
   (3) Ticking opens a short note in the row (quick choices + free text), stored with the tick ("notitie").
   The file keeps its format: { folder: { t, by, history: [{ t, by, … }] } } with the extra fields next to t and by.
   (Through the Windows helper the extra fields are not stored; then (1) shows the alerts.) */
(() => {
  const KEUZES = ['Called', 'Mail sent', 'Visit planned', 'Shop orders paste'];
  let extra = null, open = null;
  // Every contact of a shop, oldest first, with its own fields (alerts, note)
  function contacten(name) {
    const e = contacts.map[name], local = +store.get('ha.contact.' + name) || 0;
    const l = e ? [...(e.history || []), { ...e, history: undefined }] : local ? [{ t: local, by: '' }] : [];
    return l.filter(c => c.t).sort((a, b) => a.t - b.t);
  }
  // Pump alerts after one moment up to another (on the dispenser's clock)
  function foutenTussen(name, van, tot) {
    const r = alerts.res.get(name);
    if (!r) return [];
    return r.events.filter(e => e[0] > van && e[0] <= tot).map(([t, c]) => [t, c, r.colorants[c] || '']);
  }
  // What contact i was about: stored with the tick, else the alerts since the previous contact (or the 14 days before)
  function over(name, lijst, i) {
    const c = lijst[i];
    if (Array.isArray(c.over)) return c.over;
    const tot = toWall(c.t), van = i ? toWall(lijst[i - 1].t) : tot - 14 * DAY;
    return foutenTussen(name, van, tot);
  }
  function foutTekst(fouten) {
    if (!fouten.length) return 'no new pump alert';
    const m = new Map();
    for (const [t, c, col] of fouten) { const k = `${c} ${col}`.trim(), g = m.get(k) || { k, n: 0, t: 0 }; g.n++; g.t = Math.max(g.t, t); m.set(k, g); }
    return [...m.values()].sort((a, b) => b.t - a.t).map(g => g.k + (g.n > 1 ? ' ×' + g.n : '')).join(', ') + ` (${fDateTime(Math.max(...fouten.map(f => f[0])))})`;
  }
  // A tick keeps the extra fields of the contact it replaces in the history; an untick brings the previous one back whole
  applyContact = function (map, name, t, by) {
    const e = map[name], history = [...(e?.history || [])];
    if (t) { if (e) { const { history: _h, ...vorige } = e; history.push(vorige); } map[name] = { t, by, history, ...(extra || {}) }; return; }
    const prev = history.pop();
    if (prev) map[name] = { ...prev, history }; else delete map[name];
  };
  // Ticking first opens the note in the row; "Save contact" (a click, so the browser may ask to save) stores it
  const setContactOrigineel = setContact;
  setContact = function (name, on) {
    if (!on) return setContactOrigineel(name, on);
    open = name; renderAlerts();
  };
  function teDoen(name) {
    const lijst = contacten(name), vorige = lijst[lijst.length - 1], nu = toWall(Date.now());
    return foutenTussen(name, vorige ? toWall(vorige.t) : nu - 14 * DAY, nu).slice(-50);
  }
  function bewaar(name, notitie) {
    extra = { over: teDoen(name), ...(notitie ? { notitie } : {}) };
    open = null;
    return Promise.resolve(setContactOrigineel(name, true)).finally(() => { extra = null; });
  }
  // Redraws (e.g. a colleague's tick coming in) wait while the note is being typed
  const renderAlertsOrigineel = renderAlerts;
  renderAlerts = function () {
    if (open && document.activeElement && document.activeElement.closest && document.activeElement.closest('.boss-notitie')) return;
    renderAlertsOrigineel.apply(this, arguments);
    verrijk();
  };
  function verrijk() {
    document.querySelectorAll('#al-body [data-al-contact]').forEach(inp => {
      const name = inp.dataset.alContact, td = inp.closest('td');
      if (!td) return;
      const lijst = contacten(name);
      td.querySelectorAll('.al-hist').forEach(x => x.remove());
      if (lijst.length) {
        const regels = lijst.map((c, i) => ({ c, f: over(name, lijst, i) })).reverse();
        const div = document.createElement('div');
        div.className = 'boss-contacten';
        div.title = regels.map(({ c, f }) => `${fLocal(c.t)}${c.by ? ' · ' + c.by : ''}: ${foutTekst(f)}${c.notitie ? ' · ' + c.notitie : ''}`).join('\n');
        div.innerHTML = regels.slice(0, 3).map(({ c, f }, i) => `<div class="${i ? 'vroeger' : ''}"><span class="mono">${esc(fLocal(c.t).slice(0, -6))}</span>${c.by ? ' · ' + esc(c.by) : ''}: <span class="over">${esc(foutTekst(f))}</span>${c.notitie ? `<div class="notitie">“${esc(c.notitie)}”</div>` : ''}</div>`).join('')
          + (regels.length > 3 ? `<div class="vroeger">+${regels.length - 3} earlier (hover)</div>` : '');
        td.appendChild(div);
      }
      if (open !== name) return;
      inp.checked = true;
      const f = document.createElement('div');
      f.className = 'boss-notitie';
      f.innerHTML = `<div class="muted">About: ${esc(foutTekst(teDoen(name)))}</div>
        <div class="keuzes">${KEUZES.map(k => `<button type="button" class="chip" data-k="${esc(k)}">${esc(k)}</button>`).join('')}</div>
        <input type="text" maxlength="200" placeholder="Note (optional), e.g. R2A empty, they order Monday">
        <div class="acts"><button type="button" class="btn primary" data-ok>Save contact</button><button type="button" class="btn" data-x>Cancel</button></div>`;
      td.appendChild(f);
      const tekst = f.querySelector('input');
      f.querySelectorAll('[data-k]').forEach(b => b.addEventListener('click', () => { const v = tekst.value.trim(); tekst.value = v ? `${v} · ${b.dataset.k}` : b.dataset.k; tekst.focus(); }));
      f.querySelector('[data-ok]').addEventListener('click', () => bewaar(name, tekst.value.trim()));
      tekst.addEventListener('keydown', e => { if (e.key === 'Enter') bewaar(name, tekst.value.trim()); else if (e.key === 'Escape') { open = null; renderAlerts(); } });
      f.querySelector('[data-x]').addEventListener('click', () => { open = null; renderAlerts(); });
      setTimeout(() => tekst.focus(), 0);
    });
  }
  const stijl = document.createElement('style');
  stijl.textContent = `
    .boss-contacten { font-size: 11.5px; color: var(--ink-2, inherit); margin: 4px 0 0 23px; max-width: 300px; white-space: normal; line-height: 1.35; }
    .boss-contacten > div + div { margin-top: 3px; }
    .boss-contacten .vroeger { color: var(--muted); }
    .boss-contacten .over { font-weight: 600; }
    .boss-contacten .notitie { font-style: italic; color: var(--muted); }
    .boss-notitie { margin: 6px 0 0 23px; display: grid; gap: 6px; max-width: 320px; white-space: normal; }
    .boss-notitie .keuzes { display: flex; flex-wrap: wrap; gap: 4px; }
    .boss-notitie .keuzes .chip { cursor: pointer; border: 1px solid var(--line); background: var(--surface); font: inherit; font-size: 11.5px; padding: 2px 8px; border-radius: 12px; }
    .boss-notitie input { font: inherit; font-size: 12.5px; padding: 5px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: var(--ink); }
    .boss-notitie .acts { display: flex; gap: 6px; }`;
  document.head.appendChild(stijl);
  renderAlerts();
})();

/* ---------- BOSS Service: brug (toegevoegd door build-insights.ps1, niet in de originele tool) ---------- */
(() => {
  const ouder = window.parent !== window ? window.parent : null;
  if (!ouder) return;
  const stuur = msg => { try { ouder.postMessage({ bossInsights: 1, ...msg }, '*'); } catch {} };
  let laatst = '', teOpenen = null;
  // Inside BOSS Service the tool drops its own dark header band and uses the app's background,
  // so it reads as part of BOSS Service. "boss-winkel" (one shop) also hides the all-shops buttons.
  const stijl = document.createElement('style');
  stijl.textContent = `
    :root:not([data-theme="dark"]) { --bg: #F6F8F4; }
    .brandbar { background: transparent !important; color: var(--ink) !important; }
    .brandbar-in { padding-block: 10px 6px !important; align-items: center !important; }
    .brand-logo { display: none !important; }
    .brandbar h1 { color: var(--head) !important; font-size: 1.35rem !important; }
    .brandbar .label { color: var(--muted) !important; }
    .brandbar .meta, .brandbar .meta * { color: var(--ink-2) !important; }
    .brandbar .btn:not(.primary) { background: var(--surface) !important; border-color: var(--line) !important; color: var(--ink) !important; }
    .brandbar .loc input { background: var(--surface) !important; color: var(--ink) !important; border-color: var(--line) !important; }
    :root.boss-winkel #alerts-btn, :root.boss-winkel #share-btn, :root.boss-winkel #al-back { display: none !important; }
    .page, .brandbar-in { max-width: none !important; padding-inline: 14px !important; }
    :root.boss-winkel .page { padding-block: 8px 16px !important; }`;
  document.head.appendChild(stijl);
  // Health per shop, as on "Machine overview · all shops", after every finished scan or change of settings
  function publiceer() {
    if (!alerts.res.size || alerts.run) return;
    let rows, L;
    try { rows = healthRows().rows; L = wearLimit(); } catch (e) { return; }
    const data = rows.map(x => ({
      map: x.name, winkel: x.shop || '', serial: x.r.serial || '', beschrijving: x.r.description || '', backup: x.r.ts,
      // piston (& tube) replacements logged by the dispenser: [time, channel, note, by whom, 141 piston | 142 piston & tube]
      vervangingen: (x.r.replaced || []).map(e => [e[0], e[1], e[2] || '', e[3] || '', e[4]]),
      // machine errors of the last 60 days of data (see bossErrs in shopSummary); BOSS picks the codes to watch
      fouten: x.s && x.s.bossErrs ? x.s.bossErrs : [],
      punten: x.flags.map(([lvl, tekst]) => ({ lvl, tekst })),
      cijfers: {
        check: x.p ? x.p.check.length : null, pump: x.pump ?? null, rate: x.rate ?? null, errs: x.p ? x.p.errs : null, tints: x.p ? x.p.tints : null,
        brush: x.p && x.p.brush ? x.p.brush.tintsSince : null, laag: x.low ?? null, binnen7: x.soon ?? null,
        oudste: x.p && x.p.oldest ? { n: x.p.oldest.n, col: x.p.oldest.col, dagen: x.p.oldest.age, min: !!x.p.oldest.min } : null,
        piston: x.wear ? { n: x.wear.n, col: x.wear.col || '', status: x.wear.w.status, dagen: x.wear.w.daysLeft, over: x.wear.w.left, stand: x.wear.w.piston, grens: L.v } : null,
      },
    }));
    const sig = JSON.stringify(data);
    if (sig === laatst) return;
    laatst = sig;
    stuur({ type: 'gezondheid', data, periode: alertsPeriodText(), fouten: [...alerts.err].map(([map, fout]) => ({ map, fout })) });
  }
  const renderHealthOrigineel = renderHealth;
  renderHealth = function () { renderHealthOrigineel.apply(this, arguments); publiceer(); };
  const renderShareOrigineel = renderShare;
  renderShare = function () {
    renderShareOrigineel.apply(this, arguments);
    stuur({ type: 'share', klaar: !!share.items, nodig: share.need || '', fout: share.error || '', aantal: share.items ? share.items.length : 0 });
    if (share.items && teOpenen) { const m = teOpenen; teOpenen = null; open(m); }
  };
  function open(m) {
    if (!share.items) { teOpenen = m; return; }
    openShare(m.map, m.tab || 'overview').then(() => stuur({ type: 'geopend', map: m.map }));
  }
  addEventListener('message', e => {
    const m = e.data;
    if (!m || !m.bossService) return;
    if (m.type === 'open' && m.map) { if (m.map !== direct) open(m); }
    else if (m.type === 'home') showHome(true);
    else if (m.type === 'modus') {
      document.documentElement.classList.toggle('boss-winkel', m.modus === 'winkel');
      // All shops: start on "Machine overview" the first time (the tool remembers the tab after that)
      if (m.modus === 'alle' && !store.get('ha.hometab')) setHomeTab('health');
    }
    else if (m.type === 'winkels') {
      // Shop names from BOSS Service for folders the tool has no name for yet
      let n = 0;
      for (const [map, naam] of Object.entries(m.namen || {})) if (naam && !shopOf(map)) { store.set('ha.share.' + map, naam); n++; }
      if (n) { renderShare(); renderAlerts(); }
    }
  });
  /* One shop (tab of a customer or machine): read only that folder's DeviceDriverDatabase.mdf.
     The share is not listed and the other shops are not scanned, which takes long over the network.
     BOSS passes the folder as window.BOSS_EMBED.map (srcdoc) or ?map= (file next to the app). */
  let direct = window.BOSS_EMBED && window.BOSS_EMBED.map ? window.BOSS_EMBED.map : '';
  function paneel(html) {
    let p = document.getElementById('boss-direct');
    if (!html) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('div'); p.id = 'boss-direct'; p.className = 'empty'; p.style.margin = '16px 0'; document.querySelector('.page').prepend(p); }
    p.innerHTML = html;
  }
  async function openDirect(vraag) {
    const map = direct;
    stuur({ type: 'winkel', staat: 'laden', map });
    paneel(`Opening <b>${esc(map)}</b>…`);
    try {
      share.dir = share.dir || await idbGet('shareDir');
      if (!share.dir) {
        // No share folder chosen yet on this PC: the normal start screen asks for it, then this shop opens
        paneel(''); stuur({ type: 'winkel', staat: 'kies', map });
        direct = ''; document.documentElement.classList.remove('boss-direct'); teOpenen = { map }; fetchShare(false);
        return;
      }
      let p = await share.dir.queryPermission({ mode: 'read' });
      if (p !== 'granted' && vraag) p = await share.dir.requestPermission({ mode: 'read' });
      if (p !== 'granted') {
        stuur({ type: 'winkel', staat: 'toegang', map });
        paneel(`The browser needs your OK to read the share folder <b class="mono">${esc(share.dir.name)}</b> again.<p><button class="btn primary" type="button" id="boss-toegang">Allow and open ${esc(map)}</button></p>`);
        document.getElementById('boss-toegang').addEventListener('click', () => openDirect(true));
        return;
      }
      busy(true, `Fetching ${map} from the file share…`);
      const dir = await share.dir.getDirectoryHandle(map);
      let fh = null;
      for await (const h of dir.values()) if (h.kind === 'file' && /^devicedriverdatabase\.mdf$/i.test(h.name)) { fh = h; break; }
      if (!fh) throw new Error(`there is no DeviceDriverDatabase.mdf in ${map}`);
      const buf = await (await fh.getFile()).arrayBuffer();
      busy(true, `Reading ${map}…`);
      await new Promise(r => setTimeout(r, 30));
      const raw = MDF.toRaw(buf, `${map}\\DeviceDriverDatabase.mdf`);
      raw.meta.shareName = map;
      paneel('');
      load(raw, false);
      // e.g. straight to the Errors tab when opened from an error alert
      if (window.BOSS_EMBED.tab && TABS.includes(window.BOSS_EMBED.tab)) setTab(window.BOSS_EMBED.tab);
      stuur({ type: 'winkel', staat: 'open', map });
      stuur({ type: 'geopend', map });
    } catch (e) {
      stuur({ type: 'winkel', staat: 'fout', map, fout: e.message || String(e) });
      paneel(`Couldn't open <b>${esc(map)}</b> from the file share (${esc(e.message || String(e))}).`);
    } finally { busy(false); }
  }
  // One shop (tab of a customer or machine): BOSS makes the frame as tall as the content, so there is no
  // scrollbar inside the frame and the page itself scrolls
  if (direct) {
    let vorige = 0;
    const meld = () => { const r = document.body.getBoundingClientRect(), mb = parseFloat(getComputedStyle(document.body).marginBottom) || 0; const h = Math.ceil(r.bottom + scrollY + mb) + 2; if (Math.abs(h - vorige) > 2) { vorige = h; stuur({ type: 'hoogte', h }); } };
    new ResizeObserver(meld).observe(document.body);
    meld();
  }
  if (direct) {
    document.documentElement.classList.add('boss-winkel', 'boss-direct');
    const st = document.createElement('style');
    st.textContent = ':root.boss-direct #welcome { display: none !important; }';
    document.head.appendChild(st);
    openDirect(false);
  }

  stuur({ type: 'klaar', modus: SHARE_MODE, direct: !!direct });
  stuur({ type: 'share', klaar: !!share.items, nodig: share.need || '', fout: share.error || '', aantal: share.items ? share.items.length : 0, modus: SHARE_MODE });
})();
'@

$einde = "// Nothing is shown until a DeviceDriverDatabase.mdf is opened.`n})();"
$i = $html.LastIndexOf($einde)
if ($i -lt 0) { $einde = $einde.Replace("`n", "`r`n"); $i = $html.LastIndexOf($einde) }
if ($i -lt 0) { throw 'Het einde van de module van de tool is niet gevonden; de structuur van de tool is veranderd.' }
$voor = $html.Substring(0, $i + $einde.Length - 5)   # up to and including the comment line, without "})();"
$html = $voor + $brug + "`n})();" + $html.Substring($i + $einde.Length)
# The tool's own start: list the share and scan every shop. With one shop asked by BOSS that is skipped
# (the bridge opens that shop directly), so the tab of a customer opens without waiting for all shops.
$start = "renderAlerts();`nfetchShare(false);"
if (-not $html.Contains($start)) { $start = $start.Replace("`n", "`r`n") }
if (-not $html.Contains($start)) { throw 'De opstart van de tool (fetchShare) is niet gevonden; de structuur van de tool is veranderd.' }
$html = $html.Replace($start, "renderAlerts();`nif (!(window.BOSS_EMBED && window.BOSS_EMBED.map)) fetchShare(false);")
# The scan of each shop also keeps its error log of the last 60 days of data (for the error alerts in BOSS):
# [time, short text, message, during, channel, 1 = channel taken from the other errors within 3 minutes]
$sumEinde = 'aerr: D.aerr.map(e => [e.t, e.c]), wearErr,'
if (-not $html.Contains($sumEinde)) { throw 'shopSummary van de tool is niet gevonden; de structuur van de tool is veranderd.' }
$html = $html.Replace($sumEinde, $sumEinde + ' bossErrs: (() => { const van = end - 60 * DAY, out = []; for (const e of D.errs) { if (e.t < van) continue; let c = e.c ?? null, af = 0; if (c == null || c === 99) { const near = new Set(D.errs.filter(o => o !== e && o.c != null && o.c !== 99 && Math.abs(o.t - e.t) <= 3 * 60000).map(o => o.c)); if (near.size === 1) { c = [...near][0]; af = 1; } } out.push([e.t, e.sh || "", e.msg || "", e.ph || "", c, af]); } return out; })(),')
# Cached scans without that log are read again once
if (-not ($html -match 'const SCAN_V = (\d+);')) { throw 'SCAN_V van de tool is niet gevonden.' }
$html = [regex]::Replace($html, 'const SCAN_V = (\d+);', 'const SCAN_V = ''$1-boss1'';')

# ?map=...&modus=winkel when the copy is opened as a file next to the app (the single-file version sets BOSS_EMBED itself)
$param = '<script>try { if (!window.BOSS_EMBED) { const p = new URLSearchParams(location.search); if (p.get("map")) window.BOSS_EMBED = { map: p.get("map"), modus: p.get("modus") || "winkel", tab: p.get("tab") || "" }; } } catch (e) {}</script>'
$i = $html.IndexOf('<meta charset="utf-8">')
$html = $html.Insert($i + '<meta charset="utf-8">'.Length, $param)

$kop = "<!-- Kopie van '$($bron.Name)' (HA Dispenser Insights) voor BOSS Service, gemaakt door build-insights.ps1 op $(Get-Date -Format 'yyyy-MM-dd HH:mm'). Niet met de hand aanpassen: pas het origineel aan en voer het script opnieuw uit. -->`n"
$html = $html.Replace('<!doctype html>', "<!doctype html>`n$kop")

New-Item -ItemType Directory -Force (Join-Path $root 'insights') | Out-Null
$uit = Join-Path $root 'insights\insights.html'
[IO.File]::WriteAllText($uit, $html, $utf8)
Write-Host "Gemaakt: $uit uit $($bron.Name) ($([math]::Round((Get-Item $uit).Length / 1KB)) kB)"
