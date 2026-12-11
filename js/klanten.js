// Klanten als vertrekpunt: links de klantenlijst, rechts het overzicht van de dag of de gekozen klant.
// Bij een klant: tabbladen Machines, Werkbonnen, Tijdlijn en Dispenser Insights.
// Bij een machine: Overzicht, Tijdlijn en Dispenser Insights.
const Klanten = (() => {
  const ui = { q: '', filter: 'alle', scroll: 0 };

  /* ---------- Gegevens per klant (voor badges en filters) ---------- */
  async function context() {
    const wbs = await DB.getAll('werkbonnen');
    const open = new Map(), laatste = new Map(), aantalWb = new Map();
    for (const w of wbs) {
      if (!w.klantId) continue;
      aantalWb.set(w.klantId, (aantalWb.get(w.klantId) || 0) + 1);
      if (w.status === 'concept') open.set(w.klantId, (open.get(w.klantId) || 0) + 1);
      if (!laatste.has(w.klantId) || String(w.datum) > laatste.get(w.klantId)) laatste.set(w.klantId, w.datum);
    }
    const aandacht = new Set(App.machines.filter(heeftAandacht).map(m => m.klantId));
    const driverRood = new Map(), driverFout = new Map(), dispenser = new Set();
    for (const m of App.machines) {
      if (soortVan(m) === 'dispenser') dispenser.add(m.klantId);
      const d = Driver.vanMachine(m);
      if (d && Driver.rood(d)) driverRood.set(m.klantId, (driverRood.get(m.klantId) || 0) + Driver.rood(d));
      const fouten = d ? Driver.ongelezen(d) : []; // alerts marked as read on the overview are not shown again
      if (fouten.length) driverFout.set(m.klantId, [...(driverFout.get(m.klantId) || []), ...fouten.map(g => g.code)]);
    }
    // Open to-do's per customer (not those whose werkbon is already in progress); laat = one is overdue
    const todo = new Map();
    for (const k of App.klanten) {
      const t = Tijdlijn.openTodos(Tijdlijn.vanKlant(k.id), wbs).filter(x => x.status !== 'werkbon');
      if (t.length) todo.set(k.id, { n: t.length, laat: t.some(x => x.status === 'telaat') });
    }
    return { wbs, open, laatste, aantalWb, aandacht, driverRood, driverFout, dispenser, todo };
  }

  const FILTERS = [['alle', 'Alle'], ['todo', 'To-do'], ['aandacht', 'Aandacht nodig'], ['open', 'Open werkbon'], ['dispenser', 'Dispenser-alarm']];
  // Customers whose row in the Excel file has a Status other than "Actief" (non-actief, gestopt, …): hidden in the list
  // unless "tonen" was clicked
  const nonActief = (ki, k) => ki?.per.get(k.id)?.actief === false;
  function zichtbaar(ctx, ki = null) {
    const q = norm(ui.q.trim());
    const viaSerie = new Set(q ? App.machines.filter(m => norm(m.serienummer).includes(q)).map(m => m.klantId) : []);
    return App.klanten.filter(k => (ui.nonActief || !nonActief(ki, k))
      && (!q || norm([k.naam, k.nummer, k.gemeente, k.postcode].join(' ')).includes(q) || viaSerie.has(k.id))
      && (ui.filter === 'alle' || (ui.filter === 'aandacht' && (ctx.aandacht.has(k.id) || ctx.driverRood.has(k.id)))
        || (ui.filter === 'open' && ctx.open.has(k.id)) || (ui.filter === 'todo' && ctx.todo.has(k.id)) || (ui.filter === 'dispenser' && (ctx.driverRood.has(k.id) || ctx.driverFout.has(k.id)))));
  }

  // Signals of a customer as small badges (errors, red points, condition, to-do's, open werkbonnen)
  function badges(ctx, k, metMachines = true) {
    const n = machinesOf(k.id).length;
    return `${ctx.driverFout.has(k.id) ? `<span class="kb rood" title="Foutmelding in de Driverdatabase (laatste ${Driver.foutDagen()} dagen)">⚠ ${esc([...new Set(ctx.driverFout.get(k.id))].join('/'))}</span>` : ''}
      ${ctx.driverRood.has(k.id) ? `<span class="kb rood" title="Dispenser met rode punten">⚙ ${ctx.driverRood.get(k.id)}</span>` : ''}
      ${ctx.aandacht.has(k.id) ? '<span class="kb oranje" title="Machine in matige of slechte staat">!</span>' : ''}
      ${ctx.todo.has(k.id) ? `<span class="kb ${ctx.todo.get(k.id).laat ? 'rood' : 'blauw'}" title="Open to-do's${ctx.todo.get(k.id).laat ? ' (één is te laat)' : ''}">📋 ${ctx.todo.get(k.id).n}</span>` : ''}
      ${ctx.open.has(k.id) ? `<span class="kb blauw" title="Werkbon in concept">🧾 ${ctx.open.get(k.id)}</span>` : ''}
      ${metMachines && n ? `<span class="kb" title="Machines">${n}</span>` : ''}`;
  }

  /* =========================================================================
     Klanten: alle klanten in een tabel, met filters en sorteren (#/klanten)
     ========================================================================= */
  const SORTEER = { naam: k => norm(k.k.naam), gemeente: k => norm(k.k.gemeente || '~'), bezoek: k => k.bezoek ? -Date.parse(k.bezoek) : Infinity, onderhoud: k => k.ohSort };
  async function viewLijst() {
    const ctx = await context();
    const ki = await Klantinfo.overzicht();
    const jaar = new Date().getFullYear();
    ui.sort ||= 'naam';
    const rijen = () => {
      const lijst = zichtbaar(ctx, ki).map(k => {
        const x = ki?.per.get(k.id);
        const oh = !x ? '' : x.onderhoud === 'gedaan' ? `<span class="ov-ok">✓ ${esc(x.ohNu)}</span>` : x.onderhoud === 'tedoen' ? '<span class="ov-tedoen">te doen</span>' : x.onderhoud === 'geen' ? `<span class="muted">${esc(x.ohNu)}</span>` : `<span class="muted">${x.actief ? 'geen contract' : esc((x.status || '').toLowerCase())}</span>`;
        const ohSort = !x ? 5 : { tedoen: 0, gedaan: 1, geen: 2 }[x.onderhoud] ?? 3;
        return { k, oh, ohSort, bezoek: ctx.laatste.get(k.id) || '' };
      });
      const f = SORTEER[ui.sort] || SORTEER.naam;
      lijst.sort((a, b) => { const x = f(a), y = f(b); return x < y ? -1 : x > y ? 1 : norm(a.k.naam).localeCompare(norm(b.k.naam)); });
      return lijst;
    };
    const kolom = (s, l) => `<button type="button" class="kt-sort${ui.sort === s ? ' on' : ''}" data-kt-sort="${s}">${l}${ui.sort === s ? ' ↓' : ''}</button>`;
    const tabel = () => {
      const lijst = rijen();
      return `<div class="kt-tabel">
        <div class="kt-rij kt-kop">${kolom('naam', 'Klant')}${kolom('gemeente', 'Gemeente')}${ki ? kolom('onderhoud', `Onderhoud ${jaar}`) : '<span></span>'}${kolom('bezoek', 'Laatste bezoek')}<span>Signalen</span></div>
        ${lijst.map(({ k, oh, bezoek }) => `<a class="kt-rij" href="#/klant/${esc(k.id)}">
          <span class="kt-naam"><b>${esc(k.naam)}</b>${k.groep ? `<span class="tag">${esc(k.groep)}</span>` : ''}${k.nummer ? `<span class="s">nr. ${esc(k.nummer)}</span>` : ''}</span>
          <span class="kt-cel" data-label="Gemeente">${esc(k.gemeente || '–')}</span>
          <span class="kt-cel" data-label="Onderhoud ${jaar}">${ki ? oh || '<span class="muted">geen rij</span>' : ''}</span>
          <span class="kt-cel" data-label="Laatste bezoek">${bezoek ? esc(fmtDate(bezoek)) : '<span class="muted">–</span>'}</span>
          <span class="kt-badges">${badges(ctx, k)}</span></a>`).join('') || '<div class="empty" style="margin:12px">Geen klant gevonden.</div>'}
      </div>`;
    };
    const verborgen = App.klanten.filter(k => nonActief(ki, k)).length;
    const telling = () => {
      const n = zichtbaar(ctx, ki).length, totaal = App.klanten.length - (ui.nonActief ? 0 : verborgen);
      return `${n === totaal ? `${n} klanten` : `${n} van ${totaal} klanten`}${verborgen ? ` · ${verborgen} non-actieve ${ui.nonActief ? 'getoond' : 'verborgen'} <button type="button" class="linkbtn" data-kt-nonactief>${ui.nonActief ? 'verbergen' : 'tonen'}</button>` : ''}`;
    };
    scherm(ctx, null, `
      <div class="dash-kop"><div><h1>Klanten</h1><p class="muted" data-kt-n>${telling()}</p></div>
        <div class="actions"><button type="button" class="btn primary" data-nieuwe-klant>＋ Nieuwe klant</button></div></div>
      <div class="kt-balk">
        <input class="search" type="search" placeholder="Filter op naam, gemeente, klantnummer of serienummer" value="${esc(ui.q)}" data-kq aria-label="Filter de klanten">
        <div class="filterchips">${FILTERS.map(([v, l]) => `<button type="button" class="fchip${ui.filter === v ? ' on' : ''}" data-kf="${v}">${l}</button>`).join('')}</div>
      </div>
      <div data-kt>${tabel()}</div>`);
    const herteken = () => { $('[data-kt]').innerHTML = tabel(); $('[data-kt-n]').innerHTML = telling(); bindSort(); };
    const bindSort = () => {
      $$('[data-kt-sort]').forEach(b => b.addEventListener('click', () => { ui.sort = b.dataset.ktSort; herteken(); }));
      $('[data-kt-nonactief]')?.addEventListener('click', () => { ui.nonActief = !ui.nonActief; herteken(); });
    };
    bindSort();
    let t;
    $('[data-kq]').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { ui.q = e.target.value; herteken(); }, 120); });
    $$('[data-kf]').forEach(b => b.addEventListener('click', () => { ui.filter = b.dataset.kf; $$('[data-kf]').forEach(x => x.classList.toggle('on', x === b)); herteken(); }));
    $('[data-nieuwe-klant]').addEventListener('click', () => openKlantModal(null, k => { location.hash = `#/klant/${k.id}`; }));
  }

  /* =========================================================================
     Recent geopende klanten (per toestel)
     ========================================================================= */
  const recent = () => (App.settings.recenteKlanten || []).filter(id => klantById(id));
  async function zetRecent(id) {
    const l = [id, ...recent().filter(x => x !== id)].slice(0, 8);
    if (l.join() === (App.settings.recenteKlanten || []).join()) return;
    App.settings.recenteKlanten = l;
    await saveSettings();
  }
  const recentRegel = huidig => {
    const l = recent().filter(id => id !== huidig).slice(0, 5);
    return l.length ? `<div class="recent"><span class="muted">Recent:</span>${l.map(id => `<a href="#/klant/${esc(id)}">${esc(klantById(id).naam)}</a>`).join('')}</div>` : '';
  };

  /* =========================================================================
     Snelzoeker in de bovenbalk (Ctrl+K of /)
     ========================================================================= */
  // Searches name, place, postcode, customer number and address; a serial number finds the machine
  let zoekCtx = null, zoekCtxT = 0;
  async function zoekContext() {
    if (!zoekCtx || Date.now() - zoekCtxT > 30000) { zoekCtx = await context(); zoekCtxT = Date.now(); }
    return zoekCtx;
  }
  function zoekResultaten(q) {
    const nq = norm(q.trim());
    if (!nq) return { klanten: recent().map(klantById), machines: [], recent: true };
    const woorden = nq.split(/\s+/);
    const score = k => {
      const naam = norm(k.naam), alles = norm([k.naam, k.gemeente, k.postcode, k.nummer, k.adres, k.groep].join(' '));
      if (!woorden.every(w => alles.includes(w))) return -1;
      return (naam.startsWith(nq) ? 0 : naam.includes(nq) ? 1 : 2) + (recent().includes(k.id) ? -0.5 : 0);
    };
    const klanten = App.klanten.map(k => [k, score(k)]).filter(([, s]) => s >= 0).sort((a, b) => a[1] - b[1] || norm(a[0].naam).localeCompare(norm(b[0].naam))).map(([k]) => k).slice(0, 8);
    const sq = nq.replace(/[^a-z0-9]/g, '');
    const machines = sq.length >= 4 ? App.machines.filter(m => norm(m.serienummer).replace(/[^a-z0-9]/g, '').includes(sq)).slice(0, 4) : [];
    return { klanten, machines, recent: false };
  }
  function initZoek() {
    const box = $('[data-zoek]'), inp = $('[data-zoek-in]'), res = $('[data-zoek-res]');
    if (!box) return;
    let sel = 0, items = [];
    const sluit = () => { res.hidden = true; inp.setAttribute('aria-expanded', 'false'); };
    const toon = async () => {
      const ctx = await zoekContext();
      const r = zoekResultaten(inp.value);
      items = [...r.klanten.map(k => ({ href: `#/klant/${k.id}`, html: `<span class="zr-t"><b>${esc(k.naam)}</b><span class="s">${esc([k.gemeente, k.nummer && 'nr. ' + k.nummer].filter(Boolean).join(' · '))}</span></span><span class="kl-badges">${badges(ctx, k, false)}</span>` })),
        ...r.machines.map(m => ({ href: `#/machine/${m.id}`, html: `<span class="zr-t"><b>SN ${esc(m.serienummer)}</b><span class="s">${esc(machineTitel(m))} · ${esc(klantById(m.klantId)?.naam || '')}</span></span><span class="kb">machine</span>` }))];
      sel = 0;
      res.innerHTML = `${r.recent ? `<div class="zr-kop">${items.length ? 'Recent geopend' : 'Typ een naam, gemeente, klantnummer of serienummer'}</div>` : ''}
        ${items.map((it, i) => `<a class="zr${i === sel ? ' on' : ''}" href="${esc(it.href)}" role="option" data-i="${i}">${it.html}</a>`).join('')}
        ${!r.recent && !items.length ? '<div class="zr-kop">Geen klant gevonden</div>' : ''}
        <a class="zr zr-alle" href="#/klanten" role="option">Alle klanten bekijken →</a>`;
      res.hidden = false; inp.setAttribute('aria-expanded', 'true');
    };
    const markeer = () => res.querySelectorAll('.zr[data-i]').forEach(a => a.classList.toggle('on', +a.dataset.i === sel));
    let t;
    inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(toon, 80); });
    inp.addEventListener('focus', toon);
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); markeer(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); markeer(); }
      else if (e.key === 'Enter') { e.preventDefault(); const it = items[sel]; if (it) { location.hash = it.href; inp.value = ''; sluit(); inp.blur(); } else if (inp.value.trim()) { ui.q = inp.value; location.hash = '#/klanten'; sluit(); inp.blur(); } }
      else if (e.key === 'Escape') { sluit(); inp.blur(); }
    });
    res.addEventListener('mousedown', e => e.preventDefault()); // keep focus while clicking a result
    res.addEventListener('click', e => { if (e.target.closest('a')) { inp.value = ''; sluit(); inp.blur(); } });
    inp.addEventListener('blur', () => setTimeout(sluit, 120));
    // Ctrl+K (or Cmd+K) anywhere, "/" when not typing
    document.addEventListener('keydown', e => {
      const typt = e.target.closest?.('input, textarea, select, [contenteditable]');
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typt)) { e.preventDefault(); inp.focus(); inp.select(); }
    });
    window.addEventListener('hashchange', () => { zoekCtx = null; });
  }

  // Page frame: the full width for the detail (customers are found with the search field in the top bar, or on Klanten)
  function scherm(ctx, selId, detail) {
    setView(`<div class="md open vol1"><section class="md-detail">${detail}</section></div>`);
    // On a narrow screen the tab bar scrolls sideways: keep the active tab in view
    const bar = $('.tabbar'), on = $('.tabbar a.on');
    if (bar && on && on.offsetLeft + on.offsetWidth > bar.clientWidth) bar.scrollLeft = on.offsetLeft - 24;
  }

  // Banner above the tabs: the open to-do's of this customer or machine (click → Tijdlijn & to-do's)
  const todoBanner = (todos, href) => `<a class="todo-banner${todos.some(x => x.status === 'telaat') ? ' laat' : ''}" href="${href}"><b>📋 ${todos.length} open to-do${todos.length === 1 ? '' : "'s"}</b>${todos.slice(0, 2).map(({ i, status }) =>
    ` · ${esc(Tijdlijn.ACTIE[i.todo.actie]?.label || 'To-do')}: ${esc(i.titel)}${status === 'werkbon' ? ' (werkbon in opmaak)' : i.todo.gepland ? ` (${status === 'telaat' ? 'te laat, ' : ''}${esc(fmtDate(i.todo.gepland))})` : ''}`).join('')}${todos.length > 2 ? ' …' : ''}</a>`;

  const tabs = (basis, actief, lijst) => `<nav class="tabbar" aria-label="Tabbladen">${lijst.filter(Boolean).map(([k, l]) => `<a href="${basis}/${k}" class="${k === actief ? 'on' : ''}" ${k === actief ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;

  /* =========================================================================
     Startscherm: opvolging van klanten en machines (js/opvolging.js)
     ========================================================================= */
  async function viewKlanten() {
    const ctx = await context();
    const ki = await Klantinfo.overzicht(); // maintenance from the customer file (null when not linked)
    const fouten = Driver.alleFoutMeldingen();
    const uur = new Date().getHours();
    const groet = `${uur < 12 ? 'Goedemorgen' : uur < 18 ? 'Goedemiddag' : 'Goedenavond'}${ikBen() ? ', ' + esc(ikBen().split(' ')[0]) : ''}`;
    const leeg = !App.klanten.length;
    const klantNaam = id => klantById(id)?.naam || 'Onbekende klant';
    const detail = leeg ? `
      <div class="welkom">
        <h1>${groet}</h1>
        <p class="muted">Welkom in BOSS Service: klanten, machines, werkbonnen en de Driverdatabase op één plek. Zo begin je:</p>
        <div class="stappen">
          <a class="stap" href="#/instellingen"><b>1. Gedeelde mappen kiezen</b><span>Altijd eerst: dan werk je met dezelfde gegevens als je collega's (Instellingen › Gedeelde mappen). De klanten en machines komen daarna vanzelf binnen.</span></a>
          <a class="stap" href="#/instellingen"><b>2. Klantenbestand koppelen</b><span>Opvolging onderhoud MYMX.xlsx (tab Klant info bij een klant).</span></a>
          <a class="stap" href="#/dispensers"><b>3. Dispensers scannen</b><span>De Driverdatabase-share één keer kiezen in Dispenser Insights.</span></a>
        </div>
      </div>` : `
      <div class="dash-kop"><div><h1>${groet}</h1><p class="muted">Opvolging van klanten en machines: wat moet er gebeuren, en waar staan we met het onderhoud?</p></div>
        <div class="actions"><button type="button" class="btn" data-dash-incident>＋ Incident</button><button type="button" class="btn primary" data-dash-wb>＋ Werkbon</button></div></div>
      ${fouten.length ? `<section class="alarm" role="alert">
        <h2>⚠ Foutmeldingen in de Driverdatabase <span class="step">laatste ${Driver.foutDagen()} dagen · ${fouten.length} ${fouten.length === 1 ? 'winkel' : 'winkels'}</span></h2>
        <div class="list">${fouten.map(({ d, m, groepen }) => `<div class="fout-rij"><a class="item stack" href="${m ? `#/machine/${esc(m.id)}/insights` : `#/dispensers/${encodeURIComponent(d.map)}`}" data-fout-open><span>
          <span class="t">${esc(m ? klantNaam(m.klantId) : d.winkel || d.map)}</span>
          <span class="s"> · ${esc(m ? machineTitel(m) : d.map + ' · niet gekoppeld')} · laatst ${esc(Driver.fMuur(groepen[0].laatste))}</span>
          <span class="chips-row">${groepen.map(Driver.foutChip).join('')}</span></span></a>
          <button type="button" class="btn icon fout-gelezen" data-fout-gelezen="${esc(d.map)}" title="Gelezen: verbergen tot er een nieuwe foutmelding is" aria-label="Foutmelding van ${esc(m ? klantNaam(m.klantId) : d.winkel || d.map)} markeren als gelezen">✓</button></div>`).join('')}</div>
        <p class="small muted" style="margin-top:8px">Bewaakte foutcodes: ${esc((App.settings.driverFoutCodes || []).join(', '))} (aan te passen in Instellingen › Lijsten). Uit de laatste scan in <a href="#/dispensers">Dispenser Insights</a>. Met ✓ markeer je een melding als gelezen; bij een nieuwe fout komt ze terug.</p>
      </section>` : ''}
      ${Driver.gelezenVerborgen().length ? `<p class="small muted fout-verborgen">✓ ${Driver.gelezenVerborgen().length} gelezen ${Driver.gelezenVerborgen().length === 1 ? 'foutmelding' : 'foutmeldingen'} verborgen · <button type="button" class="linkbtn" data-fout-terug>Opnieuw tonen</button></p>` : ''}
      <div data-ov>${Opvolging.html(ctx, ki)}</div>`;
    scherm(ctx, null, detail);
    const ov = $('[data-ov]');
    if (ov) { const ovHerteken = () => { ov.innerHTML = Opvolging.html(ctx, ki); Opvolging.bind(ov, ovHerteken); }; Opvolging.bind(ov, ovHerteken); }
    // An error alert opens the Errors tab of the tool
    $$('[data-fout-open]').forEach(a => a.addEventListener('click', () => { App.ui.insTab = 'errors'; }));
    $$('[data-fout-gelezen]').forEach(b => b.addEventListener('click', async () => {
      await Driver.markeerGelezen(b.dataset.foutGelezen);
      toast('Foutmelding gelezen: verborgen tot er een nieuwe fout is');
      viewKlanten();
    }));
    $('[data-fout-terug]')?.addEventListener('click', async () => { await Driver.gelezenTerug(); viewKlanten(); });
    $('[data-dash-wb]')?.addEventListener('click', () => nieuweWerkbon());
    $('[data-dash-incident]')?.addEventListener('click', () => pickKlant(k => Tijdlijn.openIncident({ klantId: k.id, onSaved: () => { location.hash = `#/klant/${k.id}/tijdlijn`; } })));
  }

  /* =========================================================================
     Klant
     ========================================================================= */
  async function viewKlant(id, tab = 'info') {
    const k = klantById(id);
    if (!k) { location.hash = '#/klanten'; return; }
    const ctx = await context();
    const ms = machinesOf(id);
    const wbs = ctx.wbs.filter(w => w.klantId === id).sort((a, b) => String(b.datum + b.nummer).localeCompare(String(a.datum + a.nummer)));
    const gekoppeld = ms.filter(m => Driver.vanMachine(m) || m.driverMap);
    const voorstellen = Driver.voorstellen(k);
    const toonInsights = gekoppeld.length || voorstellen.length || ms.some(m => soortVan(m) === 'dispenser');
    const nIncidenten = Tijdlijn.vanKlant(id).length;
    const todos = Tijdlijn.openTodos(Tijdlijn.vanKlant(id), ctx.wbs); // open to-do's (incl. those with a werkbon in progress)
    const ext = Extern.vanKlant(id); // werkbonnen of external service partners
    const laatTodo = todos.some(x => x.status === 'telaat');
    const basis = `#/klant/${esc(id)}`;
    if (tab === 'insights' && !toonInsights) tab = 'machines';
    const info = [klantAdres(k).replace(/\n/g, ', '), [k.telefoon, k.gsm].filter(Boolean).join(' / '), k.email].filter(Boolean);
    const laatste = ctx.laatste.get(id);
    const rood = ctx.driverRood.get(id);
    const recentHtml = recentRegel(id);
    zetRecent(id);
    const kop = `
      <div class="kop-rij"><a class="terug" href="#/klanten">← Klanten</a>${recentHtml}</div>
      <div class="kl-kop">
        <div class="kl-titel"><h1>${esc(k.naam)}</h1>${k.groep ? `<span class="tag">${esc(k.groep)}</span>` : ''}${k.nummer ? `<span class="tag licht">nr. ${esc(k.nummer)}</span>` : ''}</div>
        <div class="actions">
          <button type="button" class="btn" data-k-todo>＋ To-do</button>
          <button type="button" class="btn" data-k-incident>＋ Incident</button>
          <button type="button" class="btn primary" data-k-wb>＋ Werkbon</button>
          <details class="menu"><summary class="btn icon" aria-label="Meer acties">⋯</summary><div class="menu-lijst">
            <button type="button" data-k-edit>Klantgegevens bewerken</button>
            <button type="button" data-k-machine>Machine registreren</button>
            <button type="button" class="danger" data-k-del>Klant verwijderen</button></div></details>
        </div>
        ${info.length ? `<div class="kl-info">${info.map(esc).join(' · ')}${k.openingsuren ? ` · 🕘 ${esc(k.openingsuren)}` : ''}</div>` : ''}
        <div class="kl-stats">
          <span><b>${ms.length}</b> machine${ms.length === 1 ? '' : 's'}</span>
          <span><b>${wbs.length}</b> werkbon${wbs.length === 1 ? '' : 'nen'}${ctx.open.get(id) ? ` <span class="badge concept">${ctx.open.get(id)} open</span>` : ''}${ext.length ? ` + <b>${ext.length}</b> extern` : ''}</span>
          <span>Laatste bezoek <b>${laatste ? esc(fmtDate(laatste)) : '–'}</b></span>
          ${rood ? `<span class="dpunt crit">⚙ ${rood} rode punten in de Driverdatabase</span>` : ''}
        </div>
        ${todos.length && tab !== 'tijdlijn' ? todoBanner(todos, `${basis}/tijdlijn`) : ''}
      </div>
      ${tabs(basis, tab, [['info', 'Klant info'], ['machines', `Machines <span class="n">${ms.length}</span>`], ['werkbonnen', `Werkbonnen <span class="n">${wbs.length + ext.length}</span>`], ['tijdlijn', `Tijdlijn &amp; to-do's${todos.length ? ` <span class="n todo-n${laatTodo ? ' laat' : ''}">📋 ${todos.length}</span>` : nIncidenten ? ` <span class="n">${nIncidenten}</span>` : ''}`], toonInsights && ['insights', '⚙ Dispenser Insights']])}`;

    let inhoud = '';
    if (tab === 'machines') {
      const fotos = {};
      for (const m of ms) { const fs = await Fotos.van(m.id); fotos[m.id] = { f: fs[0], n: fs.length }; }
      inhoud = `<div class="machines">${ms.map(m => machineKaart(m, fotos[m.id])).join('')}
        <button type="button" class="m-nieuw" data-k-machine><span>＋</span>Machine registreren</button></div>`;
    } else if (tab === 'werkbonnen') {
      const samen = [...wbs, ...ext.map(x => ({ ...x, _extern: true }))].sort((a, b) => String(b.datum + (b.nummer || '')).localeCompare(String(a.datum + (a.nummer || ''))));
      inhoud = `<div data-k-wbzone><div class="row" style="margin-bottom:12px"><span class="spacer"></span><button type="button" class="btn" data-k-extern title="Werkbon van een externe partner (bv. Eskens)">＋ Externe werkbon</button><button type="button" class="btn primary" data-k-wb>＋ Werkbon voor ${esc(k.naam)}</button></div>
        ${Extern.sleepKader(`Sleep hier de mail of de documenten van een externe partner (bv. Eskens) om ze bij ${k.naam} te bewaren`)}
        ${samen.length ? `<div class="list">${samen.map(w => w._extern ? Extern.item(w) : wbItem(w)).join('')}</div>` : '<div class="empty"><strong>Nog geen werkbonnen</strong>Maak de eerste werkbon met de knop hierboven.</div>'}</div>`;
    } else if (tab === 'tijdlijn') {
      const filter = App.ui.tlMachine && ms.some(m => m.id === App.ui.tlMachine) ? App.ui.tlMachine : '';
      const lijst = await Tijdlijn.items({ klantId: id, machineIds: filter ? [filter] : ms.map(m => m.id) });
      inhoud = `<div class="row tl-balk">
          <select data-tl-filter aria-label="Machine"><option value="">Alle machines</option>${ms.map(m => `<option value="${esc(m.id)}" ${m.id === filter ? 'selected' : ''}>${esc(machineLabel(m))}</option>`).join('')}</select>
          <span class="spacer"></span><button type="button" class="btn primary" data-k-incident>＋ Incident toevoegen</button></div>
        <div data-tl>${Tijdlijn.todoKaart(filter ? Tijdlijn.vanMachine(filter) : Tijdlijn.vanKlant(id), ctx.wbs, { metMachine: !filter, klantId: id, machineId: filter || null })}${Tijdlijn.html(lijst, { metMachine: !filter, leeg: '<strong>Nog geen historiek</strong>Voeg een incident toe (storing, onderhoud, vervangen onderdeel…). Werkbonnen en registraties komen er vanzelf bij.' })}</div>`;
    } else if (tab === 'info') {
      // The customer's row in "Opvolging onderhoud MYMX.xlsx" (js/klantinfo.js)
      inhoud = `<div data-ki>${await Klantinfo.html(k, App.ui.kiBewerk === id)}</div>`;
    } else if (tab === 'insights') {
      const keuze = gekoppeld.find(m => m.id === App.ui.insMachine) || gekoppeld[0];
      if (keuze?.driverMap) {
        inhoud = `${gekoppeld.length > 1 ? `<div class="filterchips" style="margin-bottom:10px">${gekoppeld.map(m => `<button type="button" class="fchip${m.id === keuze.id ? ' on' : ''}" data-ins-m="${esc(m.id)}">${esc(machineTitel(m))}${m.serienummer ? ' · ' + esc(m.serienummer) : ''}</button>`).join('')}</div>` : ''}
          <div class="ins-kop"><span class="small muted">Driverdatabase van <b>${esc(keuze.driverMap)}</b> · ${esc(machineLabel(keuze))}</span><span class="small muted" data-ins-status></span></div>
          <div data-ins-host></div>`;
      } else {
        const disp = ms.filter(m => soortVan(m) === 'dispenser');
        inhoud = `<div class="empty"><strong>Nog geen Driverdatabase gekoppeld</strong>
          ${Driver.alle().length ? (voorstellen.length ? `Op de share staan back-ups die bij deze klant lijken te horen. Kies welke dispenser erbij hoort:` : 'Er is op de share geen back-up gevonden met de naam van deze klant. Koppel ze bij de dispenser (tab Machines › dispenser › Overzicht).')
            : 'Open eerst <a href="#/dispensers">Dispenser Insights</a> en scan de share; machines met hetzelfde serienummer worden dan vanzelf gekoppeld.'}</div>
          ${voorstellen.length && disp.length ? `<div class="list" style="margin-top:12px">${voorstellen.map(d => `<div class="item"><span><span class="t">${esc(d.map)}</span><br><span class="s">${esc([d.beschrijving, d.serial && 'SN ' + d.serial].filter(Boolean).join(' · '))}</span></span>
            <span class="r"><select data-koppel-map="${esc(d.map)}"><option value="">Koppelen aan…</option>${disp.map(m => `<option value="${esc(m.id)}">${esc(machineLabel(m))}</option>`).join('')}</select></span></div>`).join('')}</div>` : ''}`;
      }
    }
    scherm(ctx, id, kop + `<div class="tab-inhoud">${inhoud}</div>`);

    const herteken = t => viewKlant(id, t || tab);
    if (tab !== 'info') App.ui.kiBewerk = '';
    if ($('[data-ki]')) Klantinfo.bind($('[data-ki]'), k, bewerk => { App.ui.kiBewerk = bewerk ? id : ''; herteken('info'); });
    $$('[data-k-wb]').forEach(b => b.addEventListener('click', () => nieuweWerkbon({ klant: k, machine: ms.length === 1 ? ms[0] : null })));
    $$('[data-k-incident]').forEach(b => b.addEventListener('click', () => Tijdlijn.openIncident({ klantId: id, machineId: App.ui.tlMachine && ms.some(m => m.id === App.ui.tlMachine) ? App.ui.tlMachine : (ms.length === 1 ? ms[0].id : null), onSaved: () => { location.hash === `${basis}/tijdlijn` ? herteken('tijdlijn') : (location.hash = `${basis}/tijdlijn`); } })));
    $$('[data-k-extern]').forEach(b => b.addEventListener('click', () => Extern.kies({ klantId: id })));
    Extern.dropZone($('[data-k-wbzone]'), { klantId: id });
    $$('[data-k-todo]').forEach(b => b.addEventListener('click', () => Tijdlijn.openIncident({ klantId: id, machineId: App.ui.tlMachine && ms.some(m => m.id === App.ui.tlMachine) ? App.ui.tlMachine : (ms.length === 1 ? ms[0].id : null), metTodo: true, onSaved: () => { location.hash === `${basis}/tijdlijn` ? herteken('tijdlijn') : (location.hash = `${basis}/tijdlijn`); } })));
    $$('[data-k-machine]').forEach(b => b.addEventListener('click', () => { b.closest('details')?.removeAttribute('open'); openMachineModal(id, null, mc => { location.hash = `#/machine/${mc.id}`; }); }));
    $('[data-k-edit]').addEventListener('click', e => { e.target.closest('details').removeAttribute('open'); openKlantModal(k, () => herteken()); });
    $('[data-k-del]').addEventListener('click', async e => {
      e.target.closest('details').removeAttribute('open');
      if (!confirm(`Klant ${k.naam}${ms.length ? ` en ${ms.length} machine(s)` : ''} verwijderen? Werkbonnen behouden hun gegevens.`)) return;
      for (const m of ms) { await Fotos.wisVan(m.id); await Store.del('machines', m.id); }
      await Store.del('klanten', id);
      await loadCache();
      location.hash = '#/klanten';
    });
    $('[data-tl-filter]')?.addEventListener('change', e => { App.ui.tlMachine = e.target.value; herteken('tijdlijn'); });
    if ($('[data-tl]')) Tijdlijn.bind($('[data-tl]'), () => herteken('tijdlijn'));
    $$('[data-ins-m]').forEach(b => b.addEventListener('click', () => { App.ui.insMachine = b.dataset.insM; herteken('insights'); }));
    $$('[data-koppel-map]').forEach(s => s.addEventListener('change', async () => {
      const m = machineById(s.value); if (!m) return;
      await Driver.koppel(m, s.dataset.koppelMap); toast(`${s.dataset.koppelMap} gekoppeld aan ${machineTitel(m)}`); herteken('insights');
    }));
    if ($('[data-ins-host]')) {
      const keuze = gekoppeld.find(m => m.id === App.ui.insMachine) || gekoppeld[0];
      Driver.embed($('[data-ins-host]'), { open: keuze.driverMap, modus: 'winkel', status: $('[data-ins-status]'), tab: App.ui.insTab || '' }); App.ui.insTab = '';
    }
  }

  function machineKaart(m, foto) {
    const s = soortVan(m);
    const laatst = [...Tijdlijn.vanMachine(m.id)].sort((a, b) => String(b.datum).localeCompare(String(a.datum)))[0];
    return `<a class="m-card" href="#/machine/${esc(m.id)}">
      <div class="m-foto">${foto?.f ? `<img src="${esc(Fotos.url(foto.f))}" alt="">${foto.n > 1 ? `<span class="cnt">${foto.n} foto's</span>` : ''}` : `<span class="m-geen">${s === 'dispenser' ? '🎨' : s === 'andere' ? '⚙️' : '🔄'}</span>`}</div>
      <div class="m-body">
        <div><div class="kop">${esc(SOORTEN[s])} · ${esc(m.merk || 'Merk onbekend')}</div><h3>${esc(m.type || 'Type onbekend')}</h3>${m.serienummer ? `<div class="small muted">SN ${esc(m.serienummer)}</div>` : ''}</div>
        <div class="chips-row">${staatChips(m)}${Driver.chip(m)}</div>
      </div>
      <div class="m-foot">${laatst ? `Laatste incident ${esc(fmtDate(laatst.datum))}: ${esc(laatst.titel)}` : m.gewijzigd ? 'Bijgewerkt ' + esc(fmtDate(m.gewijzigd)) : ''}</div>
    </a>`;
  }

  /* =========================================================================
     Machine
     ========================================================================= */
  async function viewMachine(id, tab = 'overzicht') {
    const m = machineById(id);
    if (!m) { location.hash = '#/klanten'; return; }
    const k = klantById(m.klantId);
    const ctx = await context();
    const s = soortVan(m);
    const d = Driver.vanMachine(m);
    const toonInsights = s === 'dispenser' || m.driverMap;
    if (tab === 'insights' && !toonInsights) tab = 'overzicht';
    const nInc = Tijdlijn.vanMachine(id).length;
    const todosM = Tijdlijn.openTodos(Tijdlijn.vanMachine(id), ctx.wbs);
    zetRecent(m.klantId);
    const basis = `#/machine/${esc(id)}`;
    const kop = `
      <a class="terug" href="#/klant/${esc(m.klantId)}/machines">← ${esc(k?.naam || 'Klant')}</a>
      <div class="kl-kop">
        <div class="kl-titel"><div><div class="kop-klein">${esc(SOORTEN[s])} · ${esc(m.merk || '')} · <a href="#/klant/${esc(m.klantId)}">${esc(k?.naam || '')}</a></div><h1>${esc(m.type || machineTitel(m))}</h1></div></div>
        <div class="actions">
          <button type="button" class="btn" data-m-incident>＋ Incident</button>
          <button type="button" class="btn primary" data-m-wb>＋ Werkbon</button>
          <details class="menu"><summary class="btn icon" aria-label="Meer acties">⋯</summary><div class="menu-lijst">
            <button type="button" data-m-edit>Gegevens / staat bijwerken</button>
            <button type="button" data-m-print>Machinefiche (PDF)</button></div></details>
        </div>
        <div class="kl-stats">${m.serienummer ? `<span>SN <b>${esc(m.serienummer)}</b></span>` : ''}${m.bouwjaar ? `<span>Bouwjaar <b>${esc(m.bouwjaar)}</b></span>` : ''}<span class="chips-row" style="margin:0">${staatChips(m)}${Driver.chip(m)}</span></div>
      </div>
      ${tabs(basis, tab, [['overzicht', 'Overzicht'], ['tijdlijn', `Tijdlijn &amp; to-do's${todosM.length ? ` <span class="n todo-n${todosM.some(x => x.status === 'telaat') ? ' laat' : ''}">📋 ${todosM.length}</span>` : nInc ? ` <span class="n">${nInc}</span>` : ''}`], toonInsights && ['insights', '⚙ Dispenser Insights']])}`;

    let inhoud = '', fotos = [];
    if (tab === 'overzicht') {
      fotos = await Fotos.van(id);
      const recent = (await Tijdlijn.items({ machineIds: [id] })).slice(0, 4);
      inhoud = `<div class="cols">
        <div>
          <section class="card"><h2>Gegevens</h2>
            <dl class="specs" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
              <div><dt>Merk / fabrikant</dt><dd>${esc(m.merk || '–')}</dd></div><div><dt>Type / model</dt><dd>${esc(m.type || '–')}</dd></div>
              <div><dt>Serienummer</dt><dd>${esc(m.serienummer || '–')}</dd></div><div><dt>Bouwjaar</dt><dd>${esc(m.bouwjaar || '–')}</dd></div>
              ${heeftCycli(s) ? `<div><dt>Aantal cycli</dt><dd>${Number.isFinite(m.cycli) ? fmtNum(m.cycli) : '–'}</dd></div>` : ''}
              ${STAAT_VELDEN[s].map(([v, l]) => `<div><dt>${esc(l)}</dt><dd>${chip(m[v])}</dd></div>`).join('')}
            </dl>
            ${m.opmerking ? `<p class="notice" style="margin-top:14px;white-space:pre-line">${esc(m.opmerking)}</p>` : ''}
            <div class="row" style="margin-top:12px"><button type="button" class="btn small" data-m-edit>Gegevens / staat bijwerken</button><span class="small muted">${m.gewijzigd ? 'Bijgewerkt ' + esc(fmtDateTime(m.gewijzigd)) : ''}${m.gewijzigdDoor ? ' door ' + esc(m.gewijzigdDoor) : ''}</span></div>
          </section>
          <section class="card" data-fotos><h2>Foto's <span class="step">${fotos.length}</span></h2>${Fotos.grid(fotos, { editable: true })}
            <p class="small muted" style="margin-top:8px">Neem een foto van de machine, het typeplaatje en ${s === 'dispenser' ? 'de nozzels' : 'de klemplaat'}.</p></section>
        </div>
        <div>
          ${Driver.kaart(m)}
          ${todosM.length ? todoBanner(todosM, `${basis}/tijdlijn`) : ''}
          <section class="card"><h2>Laatst op de tijdlijn <a class="btn small" href="${basis}/tijdlijn">Volledige tijdlijn</a></h2>
            <div data-tl>${Tijdlijn.html(recent, { leeg: 'Nog niets. Voeg een incident toe met ＋ Incident.' })}</div></section>
        </div></div>`;
    } else if (tab === 'tijdlijn') {
      const lijst = await Tijdlijn.items({ machineIds: [id] });
      inhoud = `<div class="row tl-balk"><span class="muted small">Alles wat met deze machine gebeurde, het nieuwste bovenaan.</span><span class="spacer"></span><button type="button" class="btn primary" data-m-incident>＋ Incident toevoegen</button></div>
        <div data-tl>${Tijdlijn.todoKaart(Tijdlijn.vanMachine(id), ctx.wbs, { klantId: m.klantId, machineId: id })}${Tijdlijn.html(lijst, { leeg: '<strong>Nog geen historiek</strong>Voeg een incident toe; werkbonnen, registraties en vervangingen uit de Driverdatabase komen er vanzelf bij.' })}</div>`;
    } else if (tab === 'insights') {
      inhoud = m.driverMap
        ? `<div class="ins-kop"><span class="small muted">Driverdatabase van <b>${esc(m.driverMap)}</b>${d ? ` · back-up ${esc(fmtDateTime(new Date(d.backup).toISOString()))}` : ''}</span><span class="small muted" data-ins-status></span></div><div data-ins-host></div>`
        : Driver.kaart(m);
    }
    scherm(ctx, m.klantId, kop + `<div class="tab-inhoud">${inhoud}</div>`);

    const herteken = t => viewMachine(id, t || tab);
    $$('[data-m-incident]').forEach(b => b.addEventListener('click', () => Tijdlijn.openIncident({ klantId: m.klantId, machineId: id, onSaved: () => { location.hash === `${basis}/tijdlijn` ? herteken('tijdlijn') : (location.hash = `${basis}/tijdlijn`); } })));
    $('[data-m-wb]').addEventListener('click', () => nieuweWerkbon({ klant: k, machine: m }));
    $$('[data-m-edit]').forEach(b => b.addEventListener('click', () => { b.closest('details')?.removeAttribute('open'); openMachineModal(m.klantId, m, () => herteken()); }));
    $('[data-m-print]').addEventListener('click', async e => {
      e.target.closest('details').removeAttribute('open');
      const wbs = (await DB.getAll('werkbonnen')).filter(w => w.machineId === id);
      Print.machine(m, k, await Fotos.van(id), wbs);
    });
    if ($('[data-tl]')) Tijdlijn.bind($('[data-tl]'), () => herteken('tijdlijn'));
    if ($('[data-driver]')) Driver.bindKaart($('[data-driver]'), m, () => herteken());
    if ($('[data-fotos]')) Fotos.bind($('[data-fotos]'), { ouderType: 'machine', ouderId: id, fotos, titel: machineTitel(m), onChange: async () => { m.gewijzigd = new Date().toISOString(); await Store.put('machines', m); herteken(); } });
    if ($('[data-ins-host]')) Driver.embed($('[data-ins-host]'), { open: m.driverMap, modus: 'winkel', status: $('[data-ins-status]'), tab: App.ui.insTab || '' }); App.ui.insTab = '';
  }

  return { viewKlanten, viewKlant, viewMachine, viewLijst, initZoek };
})();
