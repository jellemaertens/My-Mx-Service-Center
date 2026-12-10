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

  const TABS = [
    ['acties', 'Alles met een actie', r => r.acties.length],
    ['todo', "To-do's", r => r.acties.some(a => a.soort === 'todo')],
    ['onderhoud', 'Onderhoud te doen', r => r.x?.onderhoud === 'tedoen'],
    ['dispenser', 'Dispensers', r => r.acties.some(a => a.soort === 'dispenser')],
    ['machine', 'Machines', r => r.acties.some(a => a.soort === 'machine')],
    ['storing', 'Terugkerende storingen', r => r.acties.some(a => a.soort === 'storing')],
    ['werkbon', 'Open werkbonnen', r => r.acties.some(a => a.soort === 'werkbon')],
  ];

  /* ---------- Per klant: de open acties ---------- */
  // prio 1 = nu (rood), 2 = binnenkort (oranje), 3 = plannen (blauw), 4 = ter info (grijs)
  // To-do: te laat = 1, open (niet gepland) of gepland binnen 7 dagen = 2, later gepland = 3
  function rijen(ctx, ki) {
    const sinds90 = new Date(Date.now() - 90 * DAG).toISOString().slice(0, 10);
    return App.klanten.map(k => {
      const ms = machinesOf(k.id);
      const x = ki?.per.get(k.id) || null;
      const acties = [];
      const voeg = (soort, prio, tekst, href, titel = '') => acties.push({ soort, prio, tekst, href, titel });
      for (const m of ms) {
        const d = Driver.vanMachine(m), naar = `#/machine/${m.id}`;
        if (d) {
          const f = Driver.ongelezen(d);
          if (f.length) voeg('dispenser', 1, `⚠ ${[...new Set(f.map(g => g.code))].join('/')} · ${f.reduce((n, g) => n + g.n, 0)}× in ${Driver.foutDagen()} d`, `${naar}/insights`, f.map(g => `${g.code} ${g.tekst}`).join('\n'));
          const rood = (d.punten || []).filter(p => p.lvl === 'crit');
          if (rood.length) voeg('dispenser', 2, `⚙ ${rood.length === 1 ? Driver.nl(rood[0].tekst) : rood.length + ' rode punten'}`, `${naar}/insights`, rood.map(p => Driver.nl(p.tekst)).join('\n'));
          const oud = Driver.backupOud(d);
          if (oud > 14) voeg('dispenser', 4, `Back-up ${Math.floor(oud)} d oud`, `${naar}/insights`, 'De dispenser stuurde al lang geen back-up naar de Driverdatabase-share: staat de pc aan, werkt de taak nog?');
        }
        const slecht = veldenVan(m).filter(([kk]) => m[kk] === 'slecht'), matig = veldenVan(m).filter(([kk]) => m[kk] === 'matig');
        if (slecht.length) voeg('machine', 1, `${machineTitel(m)}: ${slecht.map(([, l]) => kort(l)).join(', ')} slecht`, naar);
        else if (matig.length) voeg('machine', 2, `${machineTitel(m)}: ${matig.map(([, l]) => kort(l)).join(', ')} matig`, naar);
      }
      // Open to-do's of incidents (one with a werkbon in progress is followed up through that werkbon)
      const binnenWeek = new Date(Date.now() + 7 * DAG).toISOString().slice(0, 10);
      for (const { i, status } of Tijdlijn.openTodos(Tijdlijn.vanKlant(k.id), ctx.wbs)) {
        if (status === 'werkbon') continue;
        const a = Tijdlijn.ACTIE[i.todo.actie] || Tijdlijn.ACTIE.andere;
        const prio = status === 'telaat' ? 1 : (status === 'open' || i.todo.gepland <= binnenWeek) ? 2 : 3;
        voeg('todo', prio, `${a.icoon} ${a.label}: ${i.titel}${i.todo.gepland ? ` · ${status === 'telaat' ? 'te laat, ' : ''}${fD(vanIso(i.todo.gepland))}` : ''}`,
          `#/klant/${k.id}/tijdlijn`, [i.todo.wat, i.todo.wie && 'Voor ' + i.todo.wie, status === 'open' ? 'Nog niet gepland' : ''].filter(Boolean).join('\n'));
      }
      const open = ctx.open.get(k.id);
      if (open) voeg('werkbon', 2, `🧾 ${open} ${open === 1 ? 'werkbon' : 'werkbonnen'} afronden`, `#/klant/${k.id}/werkbonnen`);
      const inc = Tijdlijn.vanKlant(k.id).filter(i => STORING.has(i.type) && i.datum >= sinds90).sort((a, b) => String(b.datum).localeCompare(String(a.datum)));
      if (inc.length >= 2) voeg('storing', 2, `↻ ${inc.length} storingen in 90 d`, `#/klant/${k.id}/tijdlijn`, inc.slice(0, 6).map(i => `${fmtDate(i.datum)} · ${i.titel}`).join('\n'));
      const laatsteOh = x?.laatsteOh?.datum || null;
      if (x?.onderhoud === 'tedoen') {
        const telaat = !laatsteOh || dagenSinds(laatsteOh) > 365;
        voeg('onderhoud', telaat ? 2 : 3, `🔧 Onderhoud ${ki.jaar}${laatsteOh ? ` · vorige ${fD(laatsteOh)}` : ' · nog geen vorig'}`, `#/klant/${k.id}/info`, telaat ? 'Het vorige onderhoud is langer dan een jaar geleden' : '');
      }
      // Last visit: the newest werkbon or maintenance date
      const bezoek = [vanIso(ctx.laatste.get(k.id)), x?.ohNuDatum, laatsteOh].filter(Boolean).sort((a, b) => b - a)[0] || null;
      if ((x ? x.actief : ms.length > 0) && bezoek && dagenSinds(bezoek) > 365 && x?.onderhoud !== 'tedoen') voeg('bezoek', 4, `Geen bezoek sinds ${maandenSinds(bezoek)} mnd`, `#/klant/${k.id}`);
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
  const chip = a => `<a class="ov-actie p${a.prio}" href="${esc(a.href)}"${a.titel ? ` title="${esc(a.titel)}"` : ''}>${esc(a.tekst)}</a>`;
  function rij(r, ki) {
    const k = r.k;
    return `<div class="ov-rij p${r.prio}">
      <a class="ov-klant" href="#/klant/${esc(k.id)}"><b>${esc(k.naam)}</b><span class="s">${esc([k.gemeente, k.nummer && 'nr. ' + k.nummer].filter(Boolean).join(' · '))}</span></a>
      <div class="ov-cel" data-label="Onderhoud ${ki?.jaar || ''}">${ohCel(r, ki)}</div>
      <div class="ov-cel" data-label="Laatste bezoek">${r.bezoek ? esc(fD(r.bezoek)) : '<span class="muted">–</span>'}</div>
      <div class="ov-acties">${r.acties.map(chip).join('') || '<span class="muted small">Niets te doen</span>'}</div>
    </div>`;
  }

  function lijst(alleRijen, ki) {
    const tab = TABS.find(t => t[0] === ui.tab) || TABS[0];
    let rs = alleRijen.filter(tab[2]);
    if (ui.tab === 'onderhoud') {
      // Oldest previous maintenance first (never first of all)
      rs.sort((a, b) => (a.x.laatsteOh?.datum || 0) - (b.x.laatsteOh?.datum || 0) || a.k.naam.localeCompare(b.k.naam));
    } else {
      const eerst = ui.tab === 'acties' ? null : ui.tab;
      const p = r => (eerst ? Math.min(...r.acties.filter(a => a.soort === eerst).map(a => a.prio)) : r.prio);
      rs.sort((a, b) => p(a) - p(b) || b.acties.length - a.acties.length || a.k.naam.localeCompare(b.k.naam));
    }
    const MAX = 40, meer = rs.length - MAX;
    const toon = ui.alles ? rs : rs.slice(0, MAX);
    const leeg = ui.tab === 'dispenser' && !Driver.alle().length ? 'Open <a href="#/dispensers">Dispenser Insights</a> en scan de Driverdatabase-share om de dispensers op te volgen.'
      : ui.tab === 'onderhoud' && !ki ? 'Koppel het klantenbestand om de onderhoudsplanning te zien.' : 'Niets te doen. 👍';
    return `<section class="card ov-werk">
      <h2>Opvolging <span class="step">per klant de volgende stap</span></h2>
      <div class="filterchips ov-tabs" role="tablist">${TABS.map(([v, l, f]) => { const n = alleRijen.filter(f).length; return `<button type="button" role="tab" class="fchip${v === ui.tab ? ' on' : ''}" aria-selected="${v === ui.tab}" data-ov-tab="${v}">${l} <span class="ov-n">${n}</span></button>`; }).join('')}</div>
      ${rs.length ? `<div class="ov-tabel${ui.alles ? ' alles' : ''}">
        <div class="ov-rij ov-kop" aria-hidden="true"><span>Klant</span><span>Onderhoud ${ki?.jaar || ''}</span><span>Laatste bezoek</span><span>Actie</span></div>
        ${toon.map(r => rij(r, ki)).join('')}
      </div>
      ${rs.length > 5 ? `<p class="${meer > 0 ? '' : 'ov-gsm'}" style="margin-top:10px"><button type="button" class="btn small" data-ov-alles>${ui.alles ? 'Minder tonen' : `Alle ${rs.length} tonen`}</button></p>` : ''}` : `<p class="muted">${leeg}</p>`}
      <p class="small muted ov-legende"><span class="ov-actie p1">nu</span><span class="ov-actie p2">binnenkort</span><span class="ov-actie p3">plannen</span><span class="ov-actie p4">ter info</span> Klik op een actie om er meteen naartoe te gaan.</p>
    </section>`;
  }

  function html(ctx, ki) {
    const rs = rijen(ctx, ki);
    return `${onderhoudKaart(ki)}${lijst(rs, ki)}`;
  }

  function bind(root, herteken) {
    root.querySelectorAll('[data-ov-tab]').forEach(b => b.addEventListener('click', () => {
      ui.tab = b.dataset.ovTab; ui.alles = false; herteken();
      if (b.closest('.ov-oh-kaart')) document.querySelector('.ov-werk')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    root.querySelector('[data-ov-alles]')?.addEventListener('click', () => { ui.alles = !ui.alles; herteken(); });
    // An error alert opens the Errors tab of the tool
    root.querySelectorAll('.ov-actie.p1[href*="/insights"]').forEach(a => a.addEventListener('click', () => { App.ui.insTab = 'errors'; }));
  }

  return { html, bind, rijen, get ui() { return ui; } };
})();
