// Startscherm "Opvolging": per klant wat er moet gebeuren (de volgende stap), en de onderhoudsplanning van dit jaar
// uit het klantenbestand (Opvolging onderhoud MYMX.xlsx, kolommen OH <jaar>, Status, Servicecontract).
// Bronnen: machines (staat), Driverdatabase (foutmeldingen, rode punten, oude back-ups), werkbonnen (concepten,
// laatste bezoek), tijdlijn (terugkerende storingen) en Klant info (onderhoud).
const Opvolging = (() => {
  const ui = { tab: 'acties', alles: false };
  const DAG = 864e5;
  const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  const STORING = new Set(['storing', 'software', 'melding', 'onderdeel']);
  const dagenSinds = d => d ? Math.floor((Date.now() - +d) / DAG) : null;
  const vanIso = s => s ? new Date(String(s).slice(0, 10) + 'T12:00') : null;
  const fD = d => d ? `${d.getDate()}-${d.getMonth() + 1}-${d.getFullYear()}` : '';
  const maandenSinds = d => Math.round(dagenSinds(d) / 30.4);
  const kort = s => s.replace(/^(Staat|Algemene)\s+/i, '').toLowerCase();

  const heeft = soort => r => r.acties.some(a => a.soort === soort || a.ook === soort);
  const TABS = [
    ['acties', 'Alles met een actie', r => r.acties.length],
    ['todo', "To-do's", heeft('todo')],
    ['blijft', 'Blijft liggen (> 14 d)', heeft('blijft')],
    ['onderhoud', 'Onderhoud te doen', r => r.x?.onderhoud === 'tedoen'],
    ['piston', 'Piston binnenkort', heeft('piston')],
    ['backup', 'Geen back-up', heeft('backup')],
    ['dispenser', 'Dispenser-fouten', heeft('dispenser')],
    ['machine', 'Machines', heeft('machine')],
    ['storing', 'Terugkerende storingen', heeft('storing')],
    ['werkbon', 'Open werkbonnen', heeft('werkbon')],
  ];
  const PISTON_DAGEN = 60; // a piston that reaches its replacement point within this many days
  const BLIJFT_DAGEN = 14; // an open point older than this "stays behind"
  // Shaker/mixer conditions that are not followed up on the overview
  const NIET_OPVOLGEN = /klemplaat/i;

  /* ---------- Per klant: de open acties ---------- */
  // prio 1 = nu (rood), 2 = binnenkort (oranje), 3 = plannen (blauw), 4 = ter info (grijs)
  // To-do: te laat = 1, open (niet gepland) of gepland binnen 7 dagen = 2, later gepland = 3
  function rijen(ctx, ki) {
    const sinds90 = new Date(Date.now() - 90 * DAG).toISOString().slice(0, 10);
    return App.klanten.map(k => {
      const ms = machinesOf(k.id);
      const x = ki?.per.get(k.id) || null;
      const acties = [];
      // kort: the short label in the compact list (the full text is in the tooltip)
      const voeg = (soort, prio, tekst, href, titel = '', ook = '', kortLabel = '') => acties.push({ soort, prio, tekst, href, titel, ook, kort: kortLabel || tekst });
      for (const m of ms) {
        const d = Driver.vanMachine(m), naar = `#/machine/${m.id}`;
        if (d) {
          const f = Driver.ongelezen(d);
          if (f.length) voeg('dispenser', 1, `⚠ ${[...new Set(f.map(g => g.code))].join('/')} · ${f.reduce((n, g) => n + g.n, 0)}× in ${Driver.foutDagen()} d`, `${naar}/insights`, f.map(g => `${g.code} ${g.tekst}`).join('\n'), '', `⚠ fout ${[...new Set(f.map(g => g.code))].join('/')}`);
          const rood = (d.punten || []).filter(p => p.lvl === 'crit' && !/piston/i.test(p.tekst));
          if (rood.length) voeg('dispenser', 2, `⚙ ${rood.length === 1 ? Driver.nl(rood[0].tekst) : rood.length + ' rode punten'}`, `${naar}/insights`, rood.map(p => Driver.nl(p.tekst)).join('\n'), '', `⚙ ${rood.length} rood punt${rood.length > 1 ? 'en' : ''}`);
          // (1) The next piston to replace, when it reaches its replacement point within PISTON_DAGEN days (or is past it)
          const pst = d.cijfers?.piston;
          if (pst && (pst.status === 'over' || (pst.dagen != null && pst.dagen <= PISTON_DAGEN))) {
            const over = pst.status === 'over' || pst.dagen <= 0;
            const prio = over || pst.dagen <= 14 ? 1 : pst.dagen <= 30 ? 2 : 3;
            voeg('piston', prio, `🔩 Piston kanaal ${pst.n}${pst.col ? ' ' + pst.col : ''}: ${over ? 'vervangpunt voorbij' : `vervangen binnen ±${Math.max(1, Math.round(pst.dagen))} d`}`, `${naar}/insights`,
              `${machineTitel(m)}\nStand ${Math.round(pst.stand ?? 0).toLocaleString('nl-BE')} van ${Math.round(pst.grens ?? 0).toLocaleString('nl-BE')}. Plan de vervanging samen met het onderhoud.`,
              '', `🔩 piston k${pst.n} ${over ? 'voorbij' : `±${Math.max(1, Math.round(pst.dagen))} d`}`);
          }
          // (3) No backup received for more than 14 days: no errors or piston wear are seen either
          const oud = Driver.backupOud(d);
          if (oud > 14) voeg('backup', oud > 60 ? 1 : 2, `📡 Geen back-up sinds ${Math.floor(oud)} d`, `${naar}/insights`,
            `${machineTitel(m)}: de dispenser stuurde sinds ${fD(new Date(d.backup))} geen back-up meer naar de Driverdatabase-share. Staat de pc aan, werkt de geplande taak nog, is de share bereikbaar?`,
            '', `📡 ${Math.floor(oud)} d geen back-up`);
        }
        const opvolgen = veldenVan(m).filter(([, l]) => !NIET_OPVOLGEN.test(l));
        const slecht = opvolgen.filter(([kk]) => m[kk] === 'slecht'), matig = opvolgen.filter(([kk]) => m[kk] === 'matig');
        const mk = m.type || machineTitel(m);
        if (slecht.length) voeg('machine', 1, `${machineTitel(m)}: ${slecht.map(([, l]) => kort(l)).join(', ')} slecht`, naar, '', '', `${mk}: slecht`);
        else if (matig.length) voeg('machine', 2, `${machineTitel(m)}: ${matig.map(([, l]) => kort(l)).join(', ')} matig`, naar, '', '', `${mk}: matig`);
      }
      // Open to-do's of incidents (one with a werkbon in progress is followed up through that werkbon)
      const binnenWeek = new Date(Date.now() + 7 * DAG).toISOString().slice(0, 10);
      for (const { i, status } of Tijdlijn.openTodos(Tijdlijn.vanKlant(k.id), ctx.wbs)) {
        if (status === 'werkbon') continue;
        const a = Tijdlijn.ACTIE[i.todo.actie] || Tijdlijn.ACTIE.andere;
        // (10) Stays behind: too late, or open (not planned) for more than BLIJFT_DAGEN days
        const openSinds = dagenSinds(vanIso(String(i.aangemaakt || i.datum || '').slice(0, 10)));
        const blijft = status === 'telaat' || (status === 'open' && openSinds > BLIJFT_DAGEN);
        const prio = status === 'telaat' || blijft ? 1 : (status === 'open' || i.todo.gepland <= binnenWeek) ? 2 : 3;
        const wanneer = i.todo.gepland ? ` · ${status === 'telaat' ? 'te laat, ' : ''}${fD(vanIso(i.todo.gepland))}` : blijft ? ` · open sinds ${openSinds} d` : '';
        voeg('todo', prio, `${a.icoon} ${a.label}: ${i.titel}${wanneer}`,
          `#/klant/${k.id}/tijdlijn`, [i.todo.wat, i.todo.wie && 'Voor ' + i.todo.wie, status === 'open' ? 'Nog niet gepland' : ''].filter(Boolean).join('\n'), blijft ? 'blijft' : '',
          `${a.icoon} ${status === 'telaat' ? 'te laat' : blijft ? `${openSinds} d open` : a.label.toLowerCase()}`);
      }
      const open = ctx.open.get(k.id);
      if (open) {
        // (10) A werkbon in concept for more than BLIJFT_DAGEN days
        const oudste = ctx.wbs.filter(w => w.klantId === k.id && w.status !== 'afgerond').map(w => dagenSinds(vanIso(w.datum))).filter(n => n != null).sort((a, b) => b - a)[0];
        const blijft = oudste > BLIJFT_DAGEN;
        voeg('werkbon', blijft ? 1 : 2, `🧾 ${open} ${open === 1 ? 'werkbon' : 'werkbonnen'} afronden${blijft ? ` · open sinds ${oudste} d` : ''}`, `#/klant/${k.id}/werkbonnen`, '', blijft ? 'blijft' : '', `🧾 ${open} afronden`);
      }
      const inc = Tijdlijn.vanKlant(k.id).filter(i => STORING.has(i.type) && i.datum >= sinds90).sort((a, b) => String(b.datum).localeCompare(String(a.datum)));
      if (inc.length >= 2) voeg('storing', 2, `↻ ${inc.length} storingen in 90 d`, `#/klant/${k.id}/tijdlijn`, inc.slice(0, 6).map(i => `${fmtDate(i.datum)} · ${i.titel}`).join('\n'), '', `↻ ${inc.length} storingen`);
      const laatsteOh = x?.laatsteOh?.datum || null;
      if (x?.onderhoud === 'tedoen') {
        const telaat = !laatsteOh || dagenSinds(laatsteOh) > 365;
        voeg('onderhoud', telaat ? 2 : 3, `🔧 Onderhoud ${ki.jaar}${laatsteOh ? ` · vorige ${fD(laatsteOh)}` : ' · nog geen vorig'}`, `#/klant/${k.id}/info`, telaat ? 'Het vorige onderhoud is langer dan een jaar geleden' : '', '', '🔧 onderhoud');
      }
      // Last visit: the newest werkbon or maintenance date
      const bezoek = [vanIso(ctx.laatste.get(k.id)), x?.ohNuDatum, laatsteOh].filter(Boolean).sort((a, b) => b - a)[0] || null;
      if ((x ? x.actief : ms.length > 0) && bezoek && dagenSinds(bezoek) > 365 && x?.onderhoud !== 'tedoen') voeg('bezoek', 4, `Geen bezoek sinds ${maandenSinds(bezoek)} mnd`, `#/klant/${k.id}`, '', '', `${maandenSinds(bezoek)} mnd geen bezoek`);
      acties.sort((a, b) => a.prio - b.prio);
      return { k, ms, x, acties, bezoek, prio: acties[0]?.prio ?? 9 };
    });
  }

  /* ---------- Onderhoudsplanning ---------- */
  function onderhoudKaart(ki) {
    if (!ki) return `<section class="card ov-oh-kaart"><h2>Onderhoud ${new Date().getFullYear()}</h2>
      <p class="muted">Koppel het klantenbestand <b>Opvolging onderhoud MYMX.xlsx</b> (Instellingen › Gedeelde mappen › Klantenbestand) om hier te zien welke klanten dit jaar nog onderhoud nodig hebben.</p>
      <p><a class="btn" href="#/instellingen">Naar Instellingen</a></p></section>`;
    // Count each row (site) once, also when two BOSS customers share it (M1/M2)
    const perSite = new Map();
    for (const x of ki.per.values()) perSite.set(x.site, x);
    const v = [...perSite.values()];
    const gedaan = v.filter(x => x.onderhoud === 'gedaan'), tedoen = v.filter(x => x.onderhoud === 'tedoen'), geen = v.filter(x => x.onderhoud === 'geen');
    const nodig = gedaan.length + tedoen.length;
    const pct = nodig ? Math.round(gedaan.length / nodig * 100) : 0;
    const telaat = tedoen.filter(x => !x.laatsteOh?.datum || dagenSinds(x.laatsteOh.datum) > 365).length;
    const nu = new Date(), maand = nu.getFullYear() === ki.jaar ? nu.getMonth() : 11;
    const perMaand = Array(12).fill(0);
    for (const x of gedaan) if (x.ohNuDatum && x.ohNuDatum.getFullYear() === ki.jaar) perMaand[x.ohNuDatum.getMonth()]++;
    const max = Math.max(1, ...perMaand);
    const rest = 12 - maand; // months left including this one
    const tempo = rest > 0 && tedoen.length ? Math.ceil(tedoen.length / rest) : 0;
    if (!ki.heeftOhNu) return `<section class="card ov-oh-kaart"><h2>Onderhoud ${ki.jaar}</h2><p class="muted">In ${esc(ki.bestand)} staat nog geen kolom <b>OH ${ki.jaar}</b>.</p></section>`;
    return `<section class="card ov-oh-kaart">
      <h2>Onderhoud ${ki.jaar} <span class="step">actieve klanten met servicecontract</span></h2>
      <div class="ov-oh">
        <div class="ov-oh-cijfers">
          <div class="ov-groot"><b>${gedaan.length}</b> van ${nodig} gedaan <span class="muted">(${pct}%)</span></div>
          <div class="ov-balk" role="img" aria-label="${pct}% gedaan"><span style="width:${pct}%"></span></div>
          <ul class="ov-oh-lijst">
            <li><button type="button" class="linkbtn" data-ov-tab="onderhoud"><b>${tedoen.length}</b> nog te doen</button>${telaat ? ` · <b>${telaat}</b> daarvan is het vorige onderhoud langer dan een jaar geleden` : ''}</li>
            ${tempo && rest > 1 ? `<li>Nodig tempo: <b>±${tempo}</b> per maand tot eind december</li>` : tempo ? `<li>Nog <b>${Math.max(0, 31 - nu.getDate())}</b> dagen tot het einde van het jaar</li>` : ''}
            ${geen.length ? `<li class="muted">${geen.length} met "geen onderhoud" voor ${ki.jaar}</li>` : ''}
          </ul>
        </div>
        <div class="ov-maanden" aria-label="Onderhouden per maand in ${ki.jaar}">
          ${perMaand.map((n, i) => `<div class="ov-maand${i === maand ? ' nu' : ''}${i > maand ? ' later' : ''}" title="${MAANDEN[i]} ${ki.jaar}: ${n} onderhoud${n === 1 ? '' : 'en'}"><span class="ov-mn">${n || ''}</span><span class="b" style="height:${Math.round(n / max * 100)}%"></span><span class="m">${MAANDEN[i]}</span></div>`).join('')}
        </div>
      </div>
    </section>`;
  }

  /* ---------- (8) Onderhoud te doen per regio ---------- */
  // Region from the postcode: the Belgian provinces (4 digits), the Netherlands ("1234 AB"), else the municipality
  const PROVINCIES = [[1000, 1299, 'Brussel'], [1300, 1499, 'Waals-Brabant'], [1500, 1999, 'Vlaams-Brabant'], [2000, 2999, 'Antwerpen'],
    [3000, 3499, 'Vlaams-Brabant'], [3500, 3999, 'Limburg'], [4000, 4999, 'Luik'], [5000, 5999, 'Namen'], [6000, 6599, 'Henegouwen'],
    [6600, 6999, 'Luxemburg'], [7000, 7999, 'Henegouwen'], [8000, 8999, 'West-Vlaanderen'], [9000, 9999, 'Oost-Vlaanderen']];
  function regioVan(k) {
    const pc = String(k.postcode || '').trim(), land = norm(k.land || '');
    if (/^\d{4}\s*[a-z]{2}$/i.test(pc) || /^(nl|nederland)/.test(land)) return 'Nederland';
    if (land && !/^(be|belgie|belgique|belgium)/.test(land)) return { us: 'Verenigde Staten', usa: 'Verenigde Staten', fr: 'Frankrijk', de: 'Duitsland', lu: 'Groothertogdom Luxemburg', uk: 'Verenigd Koninkrijk', gb: 'Verenigd Koninkrijk' }[land] || k.land;
    const n = +(pc.match(/\d{4}/) || [0])[0];
    return (PROVINCIES.find(([a, b]) => n >= a && n <= b) || [0, 0, k.gemeente || 'Onbekend'])[2];
  }
  const adresVan = k => [k.adres, [k.postcode, k.gemeente].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  // A route in Google Maps through the shops (at most 10 stops per link: the limit of a Maps link)
  const routeLinks = ks => {
    const adressen = ks.map(adresVan).filter(Boolean), uit = [];
    for (let i = 0; i < adressen.length; i += 10) {
      const deel = adressen.slice(i, i + 10), bestemming = deel.pop();
      uit.push(`https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(bestemming)}${deel.length ? `&waypoints=${encodeURIComponent(deel.join('|'))}` : ''}`);
    }
    return uit;
  };
  function regioBlok(rs) {
    // One stop per shop (M1/M2 of the same site share the address)
    const perRegio = new Map();
    for (const r of rs) {
      const regio = regioVan(r.k);
      const l = perRegio.get(regio) || perRegio.set(regio, []).get(regio);
      if (!l.some(x => norm(adresVan(x.k)) === norm(adresVan(r.k)) && adresVan(r.k))) l.push(r);
    }
    const regios = [...perRegio.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    if (!regios.length) return '';
    return `<div class="ov-regios">
      <div class="small muted ov-regios-uitleg">Onderhoud te doen per regio: combineer de bezoeken in één rit. De route opent in Google Maps (de volgorde kun je daar nog slepen).</div>
      ${regios.map(([regio, l]) => {
        l.sort((a, b) => String(a.k.postcode || '').localeCompare(String(b.k.postcode || '')) || a.k.naam.localeCompare(b.k.naam));
        const links = routeLinks(l.map(r => r.k));
        return `<div class="ov-regio">
          <div class="ov-regio-kop"><b>${esc(regio)}</b> <span class="ov-n">${l.length}</span>
            ${links.map((u, i) => `<a class="btn small" href="${esc(u)}" target="_blank" rel="noopener">Route${links.length > 1 ? ' ' + (i + 1) : ''} ↗</a>`).join('')}</div>
          <div class="ov-regio-klanten">${l.map(r => `<a href="#/klant/${esc(r.k.id)}/info" title="${esc(adresVan(r.k))}${r.x?.laatsteOh ? ' · vorige ' + esc(r.x.laatsteOh.waarde) : ''}">${esc(r.k.naam)}<span class="s">${esc(r.k.gemeente || '')}</span></a>`).join('')}</div>
        </div>`;
      }).join('')}
    </div>`;
  }

  /* ---------- Werklijst ---------- */
  function ohCel(r, ki) {
    const x = r.x;
    if (!ki) return '<span class="muted">–</span>';
    if (!x) return '<span class="muted" title="Geen rij in het klantenbestand">geen rij</span>';
    if (x.onderhoud === 'gedaan') return `<span class="ov-ok">✓ ${esc(x.ohNu)}</span>`;
    if (x.onderhoud === 'geen') return `<span class="muted">${esc(x.ohNu)}</span>`;
    if (x.onderhoud === 'tedoen') return `<span class="ov-tedoen">te doen</span>${x.laatsteOh ? `<span class="s">vorige ${esc(x.laatsteOh.waarde)}</span>` : ''}`;
    return `<span class="muted">${x.actief ? 'geen contract' : esc(x.status || '–').toLowerCase()}</span>`;
  }
  // A short label per action (the full text and the explanation in the tooltip)
  const chip = a => `<a class="ov-actie p${a.prio}" data-soort="${a.soort}" href="${esc(a.href)}" title="${esc([a.tekst, a.titel].filter(Boolean).join('\n'))}">${esc(a.kort || a.tekst)}</a>`;
  // Maintenance of this year in a few words, for the second line of a row
  const ohKort = (r, ki) => !ki || !r.x ? '' : r.x.onderhoud === 'gedaan' ? `onderhoud ✓ ${r.x.ohNu}` : r.x.onderhoud === 'tedoen' ? `onderhoud te doen${r.x.laatsteOh ? ` (vorige ${r.x.laatsteOh.waarde})` : ''}` : r.x.onderhoud === 'geen' ? r.x.ohNu : '';
  function rij(r, ki) {
    const k = r.k;
    const sub = [k.gemeente, ohKort(r, ki), r.bezoek ? `bezoek ${fD(r.bezoek)}` : ''].filter(Boolean).join(' · ');
    return `<div class="ov-rij ov2-rij p${r.prio}" data-ov-klant="${esc(k.id)}">
      <span class="ov2-dot" aria-hidden="true"></span>
      <a class="ov-klant" href="#/klant/${esc(k.id)}"><b>${esc(k.naam)}</b><span class="s">${esc(sub)}</span></a>
      <div class="ov-acties">${r.acties.map(chip).join('') || '<span class="muted small">Niets te doen</span>'}</div>
    </div>`;
  }

  /* ---------- Tegels (optie A) ---------- */
  function ohCijfers(ki) {
    if (!ki?.heeftOhNu) return null;
    const perSite = new Map();
    for (const x of ki.per.values()) perSite.set(x.site, x);
    const v = [...perSite.values()];
    const gedaan = v.filter(x => x.onderhoud === 'gedaan').length, tedoen = v.filter(x => x.onderhoud === 'tedoen').length;
    return { gedaan, tedoen, nodig: gedaan + tedoen, pct: gedaan + tedoen ? Math.round(gedaan / (gedaan + tedoen) * 100) : 0 };
  }
  const TEGELS = [
    ['dispenser', 'Dispenser-fouten', '⚠', 'rood'], ['piston', 'Piston binnenkort', '🔩', 'rood'], ['blijft', 'Blijft liggen', '⏳', 'rood'],
    ['backup', 'Geen back-up', '📡', 'oranje'], ['todo', "To-do's", '📋', 'blauw'],
  ];
  function tegels(alleRijen, ki) {
    const n = v => alleRijen.filter(TABS.find(t => t[0] === v)[2]).length;
    const oh = ohCijfers(ki), R = 19, omtrek = 2 * Math.PI * R;
    const tegel = (v, inhoud, extra = '') => `<button type="button" class="ov-tegel${ui.tab === v ? ' on' : ''}${extra}" data-ov-tab="${v}" aria-pressed="${ui.tab === v}">${inhoud}</button>`;
    return `<div class="ov-tegels">
      ${tegel('onderhoud', oh ? `<svg class="ov-ring" viewBox="0 0 46 46" aria-hidden="true"><circle cx="23" cy="23" r="${R}"/><circle class="v" cx="23" cy="23" r="${R}" stroke-dasharray="${(oh.pct / 100 * omtrek).toFixed(1)} ${omtrek.toFixed(1)}"/></svg>
        <span class="ov-tegel-t"><span class="k">Onderhoud ${ki.jaar}</span><span class="v">${oh.pct}%</span><span class="s">${oh.gedaan} van ${oh.nodig} · <b>${oh.tedoen}</b> te doen</span></span>`
        : `<span class="ov-tegel-t"><span class="k">Onderhoud te doen</span><span class="v">${n('onderhoud')}</span></span>`, ' breed')}
      ${TEGELS.map(([v, l, icoon, kleur]) => { const x = n(v); return tegel(v, `<span class="ov-tegel-t"><span class="k">${icoon} ${l}</span><span class="v">${x}</span></span>`, x ? ` ${kleur}` : ' rustig'); }).join('')}
    </div>`;
  }

  /* ---------- Kaart (optie C) ---------- */
  // Leaflet (OpenStreetMap) is loaded only when the overview is shown; without internet the list still works
  let leafletLaden = null, kaart = null;
  const laadLeaflet = () => window.L ? Promise.resolve(window.L) : (leafletLaden ||= new Promise((ok, nok) => {
    const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', integrity: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=', crossOrigin: '' });
    const js = Object.assign(document.createElement('script'), { src: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', integrity: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=', crossOrigin: '' });
    js.onload = () => ok(window.L); js.onerror = () => { leafletLaden = null; nok(new Error('Leaflet niet geladen')); };
    document.head.append(css, js);
  }));
  const PIN_KLEUR = { 1: '#B74433', 2: '#E8A15A', 3: '#378ADD', 4: '#888780', 9: '#86BB57' };
  const pinHtml = r => `<b>${esc(r.k.naam)}</b><br><span class="small muted">${esc(adresVan(r.k))}</span>
    ${r.acties.length ? `<div class="ov-acties" style="margin-top:6px">${r.acties.slice(0, 4).map(chip).join('')}</div>` : '<div class="small muted" style="margin-top:4px">Niets te doen</div>'}
    <div style="margin-top:6px"><a href="#/klant/${esc(r.k.id)}">Klant openen</a></div>`;
  let kaartRijen = [];
  async function tekenKaart(host) {
    if (kaart) { kaart.stop(); kaart.off(); kaart.remove(); kaart = null; }
    let L;
    try { L = await laadLeaflet(); } catch { host.innerHTML = '<div class="empty small">De kaart kon niet geladen worden. Is er internet?</div>'; return; }
    if (!host.isConnected) return;
    // (no zoom animations: the map is drawn again when the filter changes, also in the middle of zooming)
    kaart = L.map(host, { scrollWheelZoom: false, zoomControl: true, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView([50.85, 4.4], 8);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(kaart);
    kaart._pins = L.layerGroup().addTo(kaart);
    const punten = [];
    // Low priority first, so the urgent pins lie on top
    for (const r of [...kaartRijen].sort((a, b) => b.prio - a.prio)) { const p = pin(L, r); if (p) punten.push(p); }
    const binnen = punten.filter(([la, lo]) => la > 49 && la < 54 && lo > 2 && lo < 8); // Belgium and the south of the Netherlands
    if (binnen.length) kaart.fitBounds(binnen, { padding: [24, 24], maxZoom: 12, animate: false });
  }
  function pin(L, r) {
    const g = r.k.geo;
    if (!kaart || !g?.lat) return null;
    L.circleMarker([g.lat, g.lon], { radius: r.prio <= 2 ? 8 : 6, color: '#fff', weight: 1.5, fillColor: PIN_KLEUR[r.prio] || PIN_KLEUR[9], fillOpacity: .95 })
      .bindPopup(pinHtml(r), { maxWidth: 320, autoPan: false }).addTo(kaart._pins);
    return [g.lat, g.lon];
  }

  /* ---------- Adressen omzetten in coördinaten ---------- */
  // Once per address, with OpenStreetMap (Nominatim: at most one question per second). The coordinates are kept on the
  // customer (geo: { lat, lon, adres }) and shared through the machines folder, so every address is looked up only once
  // for everyone; a changed address is looked up again. Only on a device that works with the shared data.
  let geoBezig = false;
  const wacht = ms => new Promise(r => setTimeout(r, ms));
  const landCode = k => { const l = norm(k.land || ''); return regioVan(k) === 'Nederland' ? 'nl' : !l || /^(be|belg)/.test(l) ? 'be' : /^(us|usa)$/.test(l) ? 'us' : /^[a-z]{2}$/.test(l) ? l : ''; };
  async function zoekAdres(q, land) {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}${land ? '&countrycodes=' + land : ''}`, { headers: { 'Accept-Language': 'nl' } });
    if (!r.ok) throw new Error('Nominatim ' + r.status);
    return (await r.json())[0] || null;
  }
  async function geocodeer(status, { ookZonderGedeeld = false } = {}) {
    if (geoBezig || (!ookZonderGedeeld && MapSync.nietKlaar())) return 0;
    const teDoen = App.klanten.filter(k => adresVan(k) && (!k.geo || k.geo.adres !== adresVan(k)));
    if (!teDoen.length) return 0;
    geoBezig = true;
    let n = 0;
    try {
      for (const k of teDoen) {
        if (status?.isConnected) status.textContent = `adressen op de kaart zetten… ${n + 1} van ${teDoen.length}`;
        const land = landCode(k);
        let res = await zoekAdres(adresVan(k), land), ruw = false;
        // Without what follows the house number ("Engels wandeling 2 A13/A14", "Kerkstraat 5 bus 3"), else the municipality
        const kaal = String(k.adres || '').replace(/^(.*?\d+)\s*[a-z]?\b[\s,/-].*$/i, '$1').trim();
        if (!res && kaal && kaal !== String(k.adres).trim()) { await wacht(1100); res = await zoekAdres(adresVan({ ...k, adres: kaal }), land); }
        if (!res) { await wacht(1100); res = await zoekAdres([k.postcode, k.gemeente].filter(Boolean).join(' '), land); ruw = !!res; }
        const geo = res ? { lat: +res.lat, lon: +res.lon, adres: adresVan(k), ...(ruw ? { gemeente: true } : {}) } : { adres: adresVan(k), nietGevonden: true };
        const rec = await DB.get('klanten', k.id);
        if (rec) { rec.geo = geo; await Store.stilletjes(() => Store.put('klanten', rec)); Object.assign(k, { geo, _t: rec._t }); }
        const r = kaartRijen.find(x => x.k.id === k.id);
        if (r && window.L) pin(window.L, r);
        n++;
        await wacht(1100);
      }
    } catch (e) { console.warn('Adressen op de kaart', e); }
    finally { geoBezig = false; if (status?.isConnected) status.textContent = kaartStatus(); }
    return n;
  }
  const kaartStatus = () => { const met = kaartRijen.filter(r => r.k.geo?.lat).length; return `${met} van ${kaartRijen.length} op de kaart`; };

  function lijst(alleRijen, ki) {
    const tab = TABS.find(t => t[0] === ui.tab) || TABS[0];
    let rs = alleRijen.filter(tab[2]);
    if (ui.tab === 'onderhoud') {
      // Oldest previous maintenance first (never first of all)
      rs.sort((a, b) => (a.x.laatsteOh?.datum || 0) - (b.x.laatsteOh?.datum || 0) || a.k.naam.localeCompare(b.k.naam));
    } else {
      const eerst = ui.tab === 'acties' ? null : ui.tab;
      const p = r => (eerst ? Math.min(...r.acties.filter(a => a.soort === eerst || a.ook === eerst).map(a => a.prio)) : r.prio);
      rs.sort((a, b) => p(a) - p(b) || b.acties.length - a.acties.length || a.k.naam.localeCompare(b.k.naam));
    }
    const MAX = 40, meer = rs.length - MAX;
    const toon = ui.alles ? rs : rs.slice(0, MAX);
    const leeg = ['dispenser', 'piston', 'backup'].includes(ui.tab) && !Driver.alle().length ? 'Open <a href="#/dispensers">Dispenser Insights</a> en scan de Driverdatabase-share om de dispensers op te volgen.'
      : ui.tab === 'onderhoud' && !ki ? 'Koppel het klantenbestand om de onderhoudsplanning te zien.' : 'Niets te doen. 👍';
    // The map shows the customers of the chosen filter; with "Alles met een actie" every customer (green: nothing to do)
    kaartRijen = (ui.tab === 'acties' ? alleRijen : rs).filter(r => adresVan(r.k));
    const titel = TABS.find(t => t[0] === ui.tab)?.[1] || '';
    const overige = TABS.filter(([v]) => ['acties', 'machine', 'storing', 'werkbon', 'onderhoud'].includes(v));
    return `<div class="ov2">
      <section class="card ov-kaart-kaart">
        <h2>Kaart <span class="step" data-ov-geo>${kaartStatus()}</span></h2>
        <div class="ov-map" data-ov-map></div>
        <p class="small muted ov-legende"><span class="ov-pin" style="background:${PIN_KLEUR[1]}"></span>nu <span class="ov-pin" style="background:${PIN_KLEUR[2]}"></span>binnenkort <span class="ov-pin" style="background:${PIN_KLEUR[3]}"></span>plannen <span class="ov-pin" style="background:${PIN_KLEUR[4]}"></span>ter info <span class="ov-pin" style="background:${PIN_KLEUR[9]}"></span>niets te doen · klik op een pin</p>
      </section>
      <section class="card ov-werk">
        <h2>${esc(titel)} <span class="ov-n">${rs.length}</span></h2>
        <div class="filterchips ov-tabs ov-klein">${overige.map(([v, l, f]) => `<button type="button" class="fchip${v === ui.tab ? ' on' : ''}" data-ov-tab="${v}">${l} <span class="ov-n">${alleRijen.filter(f).length}</span></button>`).join('')}</div>
        ${ui.tab === 'onderhoud' ? regioBlok(rs) : ''}
        ${rs.length ? `<div class="ov-tabel ov2-tabel${ui.alles ? ' alles' : ''}">${toon.map(r => rij(r, ki)).join('')}</div>
        ${rs.length > 5 && (meer > 0 || ui.alles) ? `<p style="margin-top:10px"><button type="button" class="btn small" data-ov-alles>${ui.alles ? 'Minder tonen' : `Alle ${rs.length} tonen`}</button></p>` : ''}` : `<p class="muted">${leeg}</p>`}
      </section>
    </div>`;
  }

  function html(ctx, ki) {
    const rs = rijen(ctx, ki);
    return `${tegels(rs, ki)}${lijst(rs, ki)}${onderhoudKaart(ki)}`;
  }

  function bind(root, herteken) {
    root.querySelectorAll('[data-ov-tab]').forEach(b => b.addEventListener('click', () => {
      // a tile or filter that is already on goes back to everything
      ui.tab = ui.tab === b.dataset.ovTab && b.classList.contains('ov-tegel') ? 'acties' : b.dataset.ovTab; ui.alles = false; herteken();
      if (b.closest('.ov-oh-kaart')) document.querySelector('.ov-werk')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    root.querySelector('[data-ov-alles]')?.addEventListener('click', () => { ui.alles = !ui.alles; herteken(); });
    // An error alert opens the Errors tab of the tool
    root.querySelectorAll('.ov-actie.p1[data-soort="dispenser"]').forEach(a => a.addEventListener('click', () => { App.ui.insTab = 'errors'; }));
    // Hovering a customer in the list opens its pin on the map
    root.querySelectorAll('[data-ov-klant]').forEach(el => el.addEventListener('mouseenter', () => {
      if (!kaart) return;
      kaart._pins.eachLayer(p => { const ll = p.getLatLng(), g = App.klanten.find(k => k.id === el.dataset.ovKlant)?.geo; if (g && ll.lat === g.lat && ll.lng === g.lon) p.openPopup(); });
    }));
    const host = root.querySelector('[data-ov-map]');
    if (host) tekenKaart(host).then(() => geocodeer(root.querySelector('[data-ov-geo]')));
  }

  return { html, bind, rijen, geocodeer, get ui() { return ui; } };
})();
