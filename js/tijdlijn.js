// Tijdlijn van een machine of klant: incidenten die je zelf per datum toevoegt, plus wat de app al weet
// (werkbonnen, registraties van de staat, vervangingen uit de Driverdatabase). Zo groeit de historiek vanzelf.
const Tijdlijn = (() => {
  const TYPES = [
    ['storing', 'Storing', '⚠️'], ['software', 'Software', '💻'], ['onderhoud', 'Onderhoud', '🔧'], ['onderdeel', 'Onderdeel vervangen', '🔩'],
    ['inspectie', 'Inspectie', '🔍'], ['melding', 'Klantmelding', '📞'], ['installatie', 'Installatie / verhuis', '📦'], ['opmerking', 'Opmerking', '📝'],
  ];
  const TYPE = Object.fromEntries(TYPES.map(([k, l, i]) => [k, { label: l, icoon: i }]));

  /* ---------- To-do bij een incident ---------- */
  // incident.todo = { actie, wat, wie, gepland: 'jjjj-mm-dd', klaar: iso | null, klaarDoor }
  // The status follows the linked werkbon: a werkbon in concept = "werkbon in opmaak", a finished werkbon = done.
  const ACTIES = [['interventie', 'Interventie ter plaatse', '🚐'], ['bellen', 'Klant terugbellen', '📞'], ['afstand', 'Op afstand oplossen', '🖥️'],
    ['onderdeel', 'Onderdeel bestellen', '📦'], ['andere', 'Andere', '📝']];
  const ACTIE = Object.fromEntries(ACTIES.map(([k, l, i]) => [k, { label: l, icoon: i }]));
  const STATUS = { telaat: 'Te laat', open: 'Open', gepland: 'Gepland', werkbon: 'Werkbon in opmaak', klaar: 'Afgehandeld' };
  const VOLGORDE = { telaat: 0, open: 1, gepland: 2, werkbon: 3, klaar: 4 };
  const wbPerId = wbs => wbs instanceof Map ? wbs : new Map((wbs || []).map(w => [w.id, w]));
  function todoStatus(i, wbs) {
    if (!i?.todo) return null;
    if (i.todo.klaar || i.externId) return 'klaar'; // done by hand, or by the visit of an external partner (js/extern.js)
    const w = i.werkbonId ? wbPerId(wbs).get(i.werkbonId) : null;
    if (w) return w.status === 'afgerond' ? 'klaar' : 'werkbon';
    if (i.todo.gepland) return i.todo.gepland < today() ? 'telaat' : 'gepland';
    return 'open';
  }
  // Open to-do's (not done) of a customer or machine, the most urgent first
  function openTodos(lijst, wbs) {
    const m = wbPerId(wbs);
    return lijst.map(i => ({ i, status: todoStatus(i, m), wb: i.werkbonId ? m.get(i.werkbonId) : null })).filter(x => x.status && x.status !== 'klaar')
      .sort((a, b) => VOLGORDE[a.status] - VOLGORDE[b.status] || String(a.i.todo.gepland || '9999').localeCompare(String(b.i.todo.gepland || '9999')) || String(a.i.datum).localeCompare(String(b.i.datum)));
  }

  let incidenten = [];
  async function laad() { incidenten = await DB.getAll('incidenten'); }
  const vanKlant = klantId => incidenten.filter(i => i.klantId === klantId);
  const vanMachine = machineId => incidenten.filter(i => i.machineId === machineId);
  const vanWerkbon = werkbonId => incidenten.filter(i => i.werkbonId === werkbonId);
  const recent = (n = 8) => [...incidenten].sort((a, b) => String(b.datum + b.aangemaakt).localeCompare(String(a.datum + a.aangemaakt))).slice(0, n);

  /* ---------- Items samenstellen ---------- */
  // machineIds: which machines; klantId: also customer-level incidents (without a machine)
  async function items({ klantId, machineIds }) {
    const ids = new Set(machineIds);
    let uit = [];
    const mNaam = id => { const m = machineById(id); return m ? `${SOORTEN[soortVan(m)]} ${machineTitel(m)}` : ''; };
    const alleWbs = await DB.getAll('werkbonnen'), wbMap = wbPerId(alleWbs);
    for (const i of incidenten) {
      if (!(ids.has(i.machineId) || (klantId && i.klantId === klantId && !i.machineId))) continue;
      const t = TYPE[i.type] || TYPE.opmerking;
      uit.push({ datum: i.datum, sort: i.datum + 'T12:00' + (i.aangemaakt || ''), soort: 'incident', icoon: t.icoon, kleur: i.type === 'storing' ? 'rood' : '',
        titel: i.titel || t.label, label: t.label, tekst: i.omschrijving, machine: i.machineId ? mNaam(i.machineId) : 'Algemeen', door: i.door, ref: i,
        todo: todoStatus(i, wbMap), wb: i.werkbonId ? wbMap.get(i.werkbonId) : null, mailBijl: await Mail.vanIncident(i.id) });
    }
    const wbs = alleWbs.filter(w => ids.has(w.machineId) || (klantId && w.klantId === klantId));
    // Werkbonnen of external service partners (e.g. Eskens)
    for (const x of Extern.alle()) {
      if (!(ids.has(x.machineId) || (klantId && x.klantId === klantId))) continue;
      uit.push({ datum: x.datum, sort: x.datum + 'T12:00', soort: 'extern', icoon: '🛠️', kleur: 'groen', titel: Extern.titel(x), label: `Extern · ${x.partner}`,
        tekst: Extern.samenvatting(x),
        machine: x.machineId ? mNaam(x.machineId) : '', door: x.partner, link: `#/extern/${x.id}` });
    }
    const logPerWb = new Map();
    for (const id of ids) for (const l of machineById(id)?.log || []) if (l.werkbonId) logPerWb.set(l.werkbonId, l);
    for (const w of wbs) {
      const l = logPerWb.get(w.id);
      uit.push({ datum: w.datum, sort: w.datum + 'T' + (w.starttijd || '12:00'), soort: 'werkbon', icoon: '🧾', kleur: w.status === 'afgerond' ? 'groen' : 'oranje',
        titel: `Werkbon ${w.nummer}`, label: w.interventie || 'Werkbon', tekst: [w.melding, (w.werkzaamheden || '').split('\n')[0]].filter(Boolean).join(' — '),
        machine: w.machineId ? mNaam(w.machineId) || (w.machine ? machineTitel(w.machine) : '') : '', door: w.monteur, link: `#/werkbon/${w.id}`,
        status: w.status === 'afgerond' ? (w.handtekening ? 'Ondertekend' : 'Afgerond') : 'Concept', waarden: l?.waarden,
        verberg: `w|${w.id}`, verborgen: !!w.tlVerborgen });
    }
    for (const id of ids) {
      const m = machineById(id);
      if (!m) continue;
      // Automatic points removed from the timeline by the user (they would come back otherwise)
      const weg = new Set(m.tlVerborgen || []);
      const verberg = sleutel => ({ verberg: `m|${id}|${sleutel}`, verborgen: weg.has(sleutel) });
      for (const l of m.log || []) {
        if (l.bron === 'werkbon') continue; // shown with its werkbon
        if (!Object.keys(l.waarden || {}).length) continue;
        uit.push({ datum: String(l.datum).slice(0, 10), sort: l.datum, soort: 'staat', icoon: '📋', titel: 'Conditie machine',
          label: 'Staat', machine: mNaam(id), door: l.door, waarden: l.waarden, ...verberg(`log:${l.id}`) });
      }
      // Piston replacements logged by the dispenser itself (Driverdatabase): kept on the machine, so they are shown
      // without the Insights having to be loaded or scanned first
      for (const [t, ch, notitie, door, type] of Driver.vervangingen(m)) {
        const iso = new Date(t).toISOString();
        uit.push({ datum: iso.slice(0, 10), sort: iso, soort: 'driver', icoon: '⚙️', titel: `${type === 142 ? 'Piston & tube' : 'Piston'} vervangen · kanaal ${ch}`,
          label: 'Driverdatabase', tekst: notitie, machine: mNaam(id), door, ...verberg(`driver:${t}:${ch}`) });
      }
      // Only for machines registered here: for imported ones that date is merely the day of the import
      if (m.aangemaakt && !m.werkbonAppId && !m.shakerId) uit.push({ datum: String(m.aangemaakt).slice(0, 10), sort: m.aangemaakt, soort: 'start', icoon: '➕', titel: 'Machine geregistreerd', label: 'Start', machine: mNaam(id), ...verberg('start') });
    }
    // Hidden points are left out; how many there are (and where) is kept for "Terugzetten"
    const verborgen = uit.filter(x => x.verborgen);
    uit = uit.filter(x => !x.verborgen).sort((a, b) => String(b.sort).localeCompare(String(a.sort)));
    uit.verborgen = verborgen.length;
    uit.herstel = [...new Set(verborgen.map(x => x.verberg.split('|').slice(0, 2).join('|')))].join(',');
    return uit;
  }

  // Remove a point: an incident is deleted; an automatic point is only taken off the timeline
  async function verwijderPunt(sleutel) {
    const [soort, id, ...rest] = sleutel.split('|');
    await Store.stilletjes(async () => {
      if (soort === 'w') {
        const w = await DB.get('werkbonnen', id);
        if (w) { w.tlVerborgen = true; await Store.put('werkbonnen', w); }
      } else {
        const m = machineById(id);
        if (m) { m.tlVerborgen = [...new Set([...(m.tlVerborgen || []), rest.join('|')])]; await Store.put('machines', m); }
      }
    });
    await loadCache();
  }
  async function zetTerug(lijst) {
    await Store.stilletjes(async () => {
      for (const s of lijst.split(',').filter(Boolean)) {
        const [soort, id] = s.split('|');
        if (soort === 'w') { const w = await DB.get('werkbonnen', id); if (w?.tlVerborgen) { delete w.tlVerborgen; await Store.put('werkbonnen', w); } }
        else { const m = machineById(id); if (m?.tlVerborgen?.length) { delete m.tlVerborgen; await Store.put('machines', m); } }
      }
    });
    await loadCache();
  }

  /* ---------- Weergave ---------- */
  const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
  const KORT = { staat: 'Staat', klemplaat: 'Klemplaat', nozzels: 'Nozzels', borstel: 'Borstel' };
  const waardenHtml = w => w ? `<div class="tl-chips">${Object.entries(w).map(([k, v]) => k === 'cycli' ? `<span>Cycli <b>${fmtNum(v)}</b></span>` : `<span>${KORT[k] || k} ${chip(v)}</span>`).join('')}</div>` : '';

  // One line with the to-do of an incident: action, what, who, when, status
  function todoRegel(i, status, wb) {
    const t = i.todo, a = ACTIE[t.actie] || ACTIE.andere;
    const delen = [t.wat, t.wie && '👤 ' + t.wie, t.gepland && `gepland ${fmtDate(t.gepland)}`,
      status === 'klaar' ? (t.klaar ? `afgehandeld ${fmtDate(t.klaar)}${t.klaarDoor ? ' door ' + t.klaarDoor : ''}` : i.externId ? `met ${Extern.alle().find(x => x.id === i.externId) ? Extern.titel(Extern.alle().find(x => x.id === i.externId)).replace(/^Werkbon/, 'werkbon') : 'een externe werkbon'}` : wb ? `met werkbon ${wb.nummer}` : '') : '',
      status === 'werkbon' && wb ? `werkbon ${wb.nummer} in opmaak` : ''].filter(Boolean);
    return `<div class="tl-todo st-${status}"><span class="todo-st">${esc(STATUS[status])}</span> <b>${a.icoon} ${esc(a.label)}</b>${delen.length ? ' · ' + delen.map(esc).join(' · ') : ''}</div>`;
  }

  // Card "Open to-do's" (customer or machine): opties { machineNaam: show the machine, nieuw: klantId for "+ To-do" }
  function todoKaart(lijst, wbs, { metMachine = false, klantId = null, machineId = null } = {}) {
    const open = openTodos(lijst, wbs);
    const knop = klantId ? `<button type="button" class="btn small" data-todo-nieuw="${esc(klantId)}" data-machine="${esc(machineId || '')}">＋ To-do</button>` : '';
    if (!open.length) return knop ? `<div class="todo-leeg"><span class="muted small">Geen open to-do's.</span>${knop}</div>` : '';
    return `<section class="card todo-kaart"><h2>Open to-do's <span class="step">${open.length}</span>${knop}</h2>
      <div class="todo-lijst">${open.map(({ i, status, wb }) => {
        const a = ACTIE[i.todo.actie] || ACTIE.andere, m = i.machineId ? machineById(i.machineId) : null;
        const info = [i.todo.wat, metMachine ? (m ? machineTitel(m) : 'Algemeen') : '', i.todo.wie && '👤 ' + i.todo.wie,
          i.todo.gepland ? `gepland ${fmtDate(i.todo.gepland)}` : 'nog niet gepland', `incident ${fmtDate(i.datum)}`].filter(Boolean);
        return `<div class="todo-rij st-${status}" data-mail-drop="${esc(i.id)}">
          <div class="todo-icoon" aria-hidden="true">${a.icoon}</div>
          <div class="todo-body"><div><span class="todo-st">${esc(STATUS[status])}</span> <b>${esc(a.label)}</b> — ${esc(i.titel)}</div><div class="s">${info.map(esc).join(' · ')}</div></div>
          <div class="todo-acties">${wb ? `<a class="btn small" href="#/werkbon/${esc(wb.id)}">Werkbon ${esc(wb.nummer)} openen</a>`
            : `<button type="button" class="btn small primary" data-tl-wb="${esc(i.id)}">→ Werkbon maken</button><button type="button" class="btn small" data-todo-koppel="${esc(i.id)}">Koppel aan werkbon</button><button type="button" class="btn small" data-todo-klaar="${esc(i.id)}" title="Afgehandeld zonder werkbon (bv. telefonisch opgelost)">✓ Afhandelen</button>`}
            ${(App.settings.mailOntvangers || []).some(o => o.naam === i.todo.wie) ? `<button type="button" class="btn small" data-ext-nieuw="${esc(i.id)}" title="De werkbon van ${esc(i.todo.wie)} inlezen (hun mail of documenten) en aan deze to-do koppelen">🛠️ Werkbon ${esc(i.todo.wie)}</button>` : ''}
            <button type="button" class="btn small" data-mail-start="${esc(i.id)}" title="Mail aan de klant of aan Eskens Service, met referentie ${esc(Mail.ref(i))}">✉️ Mail</button>
            <button type="button" class="btn small ghost" data-tl-edit="${esc(i.id)}">Bewerken</button></div>
        </div>`;
      }).join('')}</div></section>`;
  }

  // opties: { leeg, metMachine }
  function html(lijst, { leeg = 'Nog niets op de tijdlijn.', metMachine = false } = {}) {
    const herstel = lijst.verborgen ? `<p class="tl-verborgen">${lijst.verborgen} ${lijst.verborgen === 1 ? 'punt' : 'punten'} van de tijdlijn gehaald · <button type="button" class="link" data-tl-herstel="${esc(lijst.herstel)}">Terugzetten</button></p>` : '';
    if (!lijst.length) return `<div class="empty">${leeg}</div>${herstel}`;
    let maand = '';
    return `<ol class="tijdlijn">${lijst.map((x, i) => {
      const [j, m, d] = x.datum.split('-');
      const kop = `${MAANDEN[+m - 1]} ${j}`;
      const sep = kop !== maand ? `<li class="tl-maand">${maand = kop}</li>` : '';
      const weg = x.soort === 'incident' ? `<button type="button" class="link danger" data-tl-del="${esc(x.ref.id)}">Verwijderen</button>`
        : x.verberg ? `<button type="button" class="link danger" data-tl-verberg="${esc(x.verberg)}" data-soort="${esc(x.soort)}">Verwijderen</button>` : '';
      const acties = (x.soort === 'incident'
        ? `<button type="button" class="link" data-tl-edit="${esc(x.ref.id)}">Bewerken</button><button type="button" class="link" data-mail-start="${esc(x.ref.id)}" title="Mail aan de klant of aan Eskens Service, met referentie ${esc(Mail.ref(x.ref))}">✉️ Mail</button><button type="button" class="link" data-mail-koppel="${esc(x.ref.id)}" title="Kies de verzonden mail (.msg of .eml), of sleep ze uit Outlook op dit incident">📎 Mail koppelen</button>${x.ref.werkbonId ? `<a class="link" href="#/werkbon/${esc(x.ref.werkbonId)}">Werkbon${x.wb ? ' ' + esc(x.wb.nummer) : ''}</a>` : `<button type="button" class="link" data-tl-wb="${esc(x.ref.id)}">→ Werkbon maken</button><button type="button" class="link" data-todo-koppel="${esc(x.ref.id)}">Koppel aan werkbon</button>`}${x.todo && x.todo !== 'klaar' && x.todo !== 'werkbon' ? `<button type="button" class="link" data-todo-klaar="${esc(x.ref.id)}">✓ Afhandelen</button>` : ''}`
        : x.link ? `<a class="link" href="${x.link}">Openen</a>` : '') + weg;
      return `${sep}<li class="tl-item tl-${x.soort} ${x.kleur ? 'tl-' + x.kleur : ''}"${x.soort === 'incident' ? ` data-mail-drop="${esc(x.ref.id)}"` : ''}>
        <div class="tl-dag"><b>${+d}</b><span>${MAANDEN[+m - 1].slice(0, 3)}</span></div>
        <div class="tl-icoon" aria-hidden="true">${x.icoon}</div>
        <div class="tl-body">
          <div class="tl-kop"><b>${esc(x.titel)}</b>${x.status ? ` <span class="badge ${x.status === 'Concept' ? 'concept' : 'afgerond'}">${esc(x.status)}</span>` : ''}<span class="tl-label">${esc(x.label || '')}</span></div>
          ${x.tekst ? `<div class="tl-tekst">${esc(x.tekst)}</div>` : ''}
          ${x.todo ? todoRegel(x.ref, x.todo, x.wb) : ''}
          ${x.soort === 'incident' ? Mail.html(x.ref, x.mailBijl || []) + (x.ref.mails?.length ? '' : `<div class="tl-ref-code" title="Staat in het onderwerp van de mail">${esc(Mail.ref(x.ref))}</div>`) : ''}
          ${waardenHtml(x.waarden)}
          <div class="tl-voet">${[metMachine && x.machine ? esc(x.machine) : '', x.door ? esc(x.door) : ''].filter(Boolean).join(' · ')}${acties ? `<span class="tl-acties">${acties}</span>` : ''}</div>
        </div></li>`;
    }).join('')}</ol>${herstel}`;
  }

  // Wires up edit and "→ werkbon" buttons; nadien() redraws the screen
  function bind(root, nadien) {
    root.addEventListener('click', async e => {
      const ed = e.target.closest('[data-tl-edit]');
      if (ed) { const i = incidenten.find(x => x.id === ed.dataset.tlEdit); if (i) openIncident({ klantId: i.klantId, machineId: i.machineId, incident: i, onSaved: nadien }); return; }
      const wb = e.target.closest('[data-tl-wb]');
      if (wb) { const i = incidenten.find(x => x.id === wb.dataset.tlWb); if (i) werkbonVanIncident(i); return; }
      const kp = e.target.closest('[data-todo-koppel]');
      if (kp) { const i = incidenten.find(x => x.id === kp.dataset.todoKoppel); if (i) koppelWerkbon(i, nadien); return; }
      const kl = e.target.closest('[data-todo-klaar]');
      if (kl) {
        const i = incidenten.find(x => x.id === kl.dataset.todoKlaar);
        if (!i?.todo) return;
        i.todo = { ...i.todo, klaar: new Date().toISOString(), klaarDoor: ikBen() };
        await Store.put('incidenten', i); await laad();
        toast('To-do afgehandeld');
        return nadien();
      }
      const nw = e.target.closest('[data-todo-nieuw]');
      if (nw) return openIncident({ klantId: nw.dataset.todoNieuw, machineId: nw.dataset.machine || null, metTodo: true, onSaved: nadien });
      // Mail: start one in Outlook, link the sent one, open or unlink a linked one
      const ms = e.target.closest('[data-mail-start]');
      if (ms) { const i = incidenten.find(x => x.id === ms.dataset.mailStart); if (i) Mail.start(i, nadien); return; }
      const mk = e.target.closest('[data-mail-koppel]');
      if (mk) { const i = incidenten.find(x => x.id === mk.dataset.mailKoppel); if (i) Mail.kies(i, nadien); return; }
      const xn = e.target.closest('[data-ext-nieuw]');
      if (xn) { const i = incidenten.find(x => x.id === xn.dataset.extNieuw); if (i) Extern.kies({ klantId: i.klantId, incidentId: i.id }); return; }
      const mz = e.target.closest('[data-mail-zoek]');
      if (mz) return Mail.zoek(mz.dataset.mailZoek);
      const mo = e.target.closest('[data-mail-open]');
      if (mo) return Mail.open(mo.dataset.mailOpen);
      const mw = e.target.closest('[data-mail-weg]');
      if (mw) {
        if (!confirm('Deze mail loskoppelen van het incident? In Outlook blijft ze gewoon staan.')) return;
        await Store.del('fotos', mw.dataset.mailWeg);
        toast('Mail losgekoppeld');
        return nadien();
      }
      const del = e.target.closest('[data-tl-del]');
      if (del) {
        const i = incidenten.find(x => x.id === del.dataset.tlDel);
        if (!i || !confirm(`Incident "${i.titel}" van ${fmtDate(i.datum)} verwijderen? Dit kan niet ongedaan gemaakt worden.`)) return;
        await Store.del('incidenten', i.id);
        await laad();
        toast('Incident verwijderd');
        return nadien();
      }
      const vb = e.target.closest('[data-tl-verberg]');
      if (vb) {
        const wat = { werkbon: 'De werkbon zelf blijft bewaard bij Werkbonnen.', staat: 'De registratie en de huidige staat van de machine blijven bewaard.', driver: 'In de Driverdatabase zelf verandert niets.', start: '' }[vb.dataset.soort] || '';
        if (!confirm(`Dit punt van de tijdlijn halen? ${wat} Je kunt het terugzetten onderaan de tijdlijn.`)) return;
        await verwijderPunt(vb.dataset.tlVerberg);
        toast('Van de tijdlijn gehaald');
        return nadien();
      }
      const hs = e.target.closest('[data-tl-herstel]');
      if (hs) { await zetTerug(hs.dataset.tlHerstel); toast('Punten teruggezet'); return nadien(); }
    });
    // Drag a sent mail from Outlook (or a .msg / .eml file) onto an incident or to-do
    const zone = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files') ? e.target.closest('[data-mail-drop]') : null;
    root.addEventListener('dragover', e => { const z = zone(e); if (!z) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; root.querySelectorAll('.mail-over').forEach(x => x !== z && x.classList.remove('mail-over')); z.classList.add('mail-over'); });
    root.addEventListener('dragleave', e => { const z = e.target.closest?.('[data-mail-drop]'); if (z && !z.contains(e.relatedTarget)) z.classList.remove('mail-over'); });
    root.addEventListener('drop', e => {
      const z = zone(e); if (!z) return;
      e.preventDefault(); z.classList.remove('mail-over');
      const i = incidenten.find(x => x.id === z.dataset.mailDrop);
      if (!i) return;
      // A to-do for an external partner (e.g. Eskens Service): their mail becomes the external werkbon of this to-do
      const partner = i.todo && !i.externId && (App.settings.mailOntvangers || []).some(o => o.naam === i.todo.wie);
      if (partner && [...e.dataTransfer.files].some(Mail.isMail)) Extern.importeer(e.dataTransfer.files, { klantId: i.klantId, incidentId: i.id });
      else Mail.koppel(i, e.dataTransfer.files, nadien);
    });
  }

  async function werkbonVanIncident(i) {
    if (!ikBen()) return openAanmelden(() => werkbonVanIncident(i));
    await Promise.race([MapSync.sync(), new Promise(r => setTimeout(r, 5000))]);
    const wb = await newWerkbon({ klant: klantById(i.klantId), machine: machineById(i.machineId) });
    wb.melding = [i.titel || TYPE[i.type]?.label || '', i.todo?.wat].filter(Boolean).join(' — ');
    wb.bevindingen = i.omschrijving || '';
    // A planned intervention: the werkbon gets the planned date
    wb.datum = i.todo?.gepland && i.todo.gepland > today() ? i.todo.gepland : today();
    const types = App.settings.interventietypes;
    if (i.type === 'storing' && types.includes('Storing')) wb.interventie = 'Storing';
    else if (i.todo?.actie === 'interventie' && types.includes('Interventie')) wb.interventie = 'Interventie';
    await Store.put('werkbonnen', wb);
    i.werkbonId = wb.id;
    await Store.put('incidenten', i);
    await laad();
    location.hash = `#/werkbon/${wb.id}`;
  }

  // Link an existing werkbon of the customer to an incident (or unlink it)
  async function koppelWerkbon(i, nadien) {
    const wbs = (await DB.getAll('werkbonnen')).filter(w => w.klantId === i.klantId).sort((a, b) => String(b.datum + b.nummer).localeCompare(String(a.datum + a.nummer)));
    if (!wbs.length) { toast('Deze klant heeft nog geen werkbonnen. Kies "→ Werkbon maken".'); return; }
    const m = openModal({
      title: 'Koppel aan werkbon',
      body: `<p class="muted" style="margin:-4px 0 8px">${esc(i.titel)} · ${esc(fmtDate(i.datum))}</p>
        <label class="field"><span>Werkbon van ${esc(klantById(i.klantId)?.naam || '')}</span><select data-kw><option value="">— geen —</option>${wbs.map(w => `<option value="${esc(w.id)}" ${w.id === i.werkbonId ? 'selected' : ''}>${esc(w.nummer)} · ${esc(fmtDate(w.datum))} · ${esc(w.interventie || '')} · ${w.status === 'afgerond' ? 'afgerond' : 'concept'}</option>`).join('')}</select></label>
        ${i.todo ? '<p class="small muted">Is de werkbon afgerond, dan is de to-do vanzelf afgehandeld.</p>' : ''}`,
      foot: '<button type="button" class="btn" data-close>Annuleren</button><button type="button" class="btn primary" data-save>Koppelen</button>',
    });
    $('[data-save]', m.el).addEventListener('click', async () => {
      i.werkbonId = $('[data-kw]', m.el).value || null;
      await Store.put('incidenten', i); await laad();
      m.close();
      toast(i.werkbonId ? 'Gekoppeld aan de werkbon' : 'Koppeling verwijderd');
      nadien?.();
    });
  }

  /* ---------- Incident toevoegen of bewerken ---------- */
  // metTodo: open with the to-do part switched on ("＋ To-do")
  async function openIncident({ klantId, machineId = null, incident = null, onSaved, metTodo = false }) {
    const k = klantById(klantId);
    const ms = machinesOf(klantId);
    const wbs = (await DB.getAll('werkbonnen')).filter(w => w.klantId === klantId).sort((a, b) => String(b.datum).localeCompare(String(a.datum)));
    const x = incident ? clone(incident) : { id: uid(), klantId, machineId, datum: today(), type: 'storing', titel: '', omschrijving: '', werkbonId: null, door: ikBen(), aangemaakt: new Date().toISOString() };
    const t = x.todo || (metTodo ? { actie: 'interventie', wat: '', wie: '', gepland: '', klaar: null } : null);
    // Who does it: our own technicians, or an external service such as Eskens Service (the fixed mail recipients)
    const extern = (App.settings.mailOntvangers || []).map(o => o?.naam).filter(Boolean);
    const monteurs = [...new Set([...App.monteurs.filter(mt => mt.actief !== false).map(mt => mt.naam), ikBen()].filter(Boolean))].filter(n => !extern.includes(n));
    const andere = t?.wie && !monteurs.includes(t.wie) && !extern.includes(t.wie) ? [t.wie] : [];
    const opt = n => `<option ${n === t?.wie ? 'selected' : ''}>${esc(n)}</option>`;
    const eigen = [...monteurs, ...andere];
    const wieHtml = `${eigen.length ? `<optgroup label="Monteurs">${eigen.map(opt).join('')}</optgroup>` : ''}${extern.length ? `<optgroup label="Extern">${extern.map(opt).join('')}</optgroup>` : ''}`;
    const m = openModal({
      title: incident ? 'Incident bewerken' : metTodo ? 'To-do toevoegen' : 'Incident toevoegen',
      body: `<p class="muted" style="margin:-4px 0 0">${esc(k?.naam || '')}</p>
        <div class="grid two">
          <label class="field"><span>Datum *</span><input type="date" data-datum value="${esc(x.datum)}" max="${today()}"></label>
          <label class="field"><span>Machine</span><select data-machine><option value="">Algemeen (geen machine)</option>${ms.map(mc => `<option value="${esc(mc.id)}" ${mc.id === x.machineId ? 'selected' : ''}>${esc(machineLabel(mc))}</option>`).join('')}</select></label>
        </div>
        <fieldset class="seg"><legend>Soort</legend><div class="type-opts">${TYPES.map(([kk, l, ic]) => `<input type="radio" name="tl-type" id="tl-${kk}" value="${kk}" ${x.type === kk ? 'checked' : ''}><label for="tl-${kk}"><span aria-hidden="true">${ic}</span>${l}</label>`).join('')}</div></fieldset>
        <label class="field"><span>Wat gebeurde er? *</span><input data-titel value="${esc(x.titel)}" placeholder="bv. Klemplaat slipt, kanaal 8 lekt, machine verplaatst"></label>
        <label class="field"><span>Details</span><textarea data-omschrijving rows="3" placeholder="Wat werd vastgesteld of gedaan, door wie, welke onderdelen…">${esc(x.omschrijving)}</textarea></label>
        <fieldset class="seg todo-veld"><legend>To-do</legend>
          <label class="todo-aan"><input type="checkbox" data-todo-aan ${t ? 'checked' : ''}> Er moet nog iets gebeuren (bv. een interventie ter plaatse)</label>
          <div data-todo ${t ? '' : 'hidden'}>
            <div class="type-opts">${ACTIES.map(([kk, l, ic]) => `<input type="radio" name="tl-actie" id="tl-a-${kk}" value="${kk}" ${(t?.actie || 'interventie') === kk ? 'checked' : ''}><label for="tl-a-${kk}"><span aria-hidden="true">${ic}</span>${l}</label>`).join('')}</div>
            <label class="field"><span>Wat moet er gebeuren?</span><input data-todo-wat value="${esc(t?.wat || '')}" placeholder="bv. Pomp kanaal 8 vervangen, klant bellen voor afspraak"></label>
            <div class="grid two">
              <label class="field"><span>Wie</span><select data-todo-wie><option value="">— nog niet toegewezen —</option>${wieHtml}</select></label>
              <label class="field"><span>Gepland op</span><input type="date" data-todo-gepland value="${esc(t?.gepland || '')}"></label>
            </div>
            <label class="todo-aan"><input type="checkbox" data-todo-klaar ${t?.klaar ? 'checked' : ''}> Afgehandeld${t?.klaar ? ` (${esc(fmtDate(t.klaar))}${t.klaarDoor ? ' door ' + esc(t.klaarDoor) : ''})` : ''} <span class="muted small">— vanzelf zodra de gekoppelde werkbon afgerond is</span></label>
          </div>
        </fieldset>
        ${wbs.length ? `<label class="field"><span>Gekoppelde werkbon</span><select data-werkbon><option value="">— geen —</option>${wbs.map(w => `<option value="${esc(w.id)}" ${w.id === x.werkbonId ? 'selected' : ''}>${esc(w.nummer)} · ${esc(fmtDate(w.datum))} · ${esc(w.interventie || '')} · ${w.status === 'afgerond' ? 'afgerond' : 'concept'}</option>`).join('')}</select></label>` : ''}`,
      foot: `${incident ? '<button type="button" class="btn danger" data-del>Verwijderen</button><span class="spacer"></span>' : ''}<button type="button" class="btn" data-close>Annuleren</button><button type="button" class="btn primary" data-save>Bewaren</button>`,
    });
    $('[data-save]', m.el).addEventListener('click', async () => {
      x.datum = $('[data-datum]', m.el).value || today();
      x.machineId = $('[data-machine]', m.el).value || null;
      x.type = $('input[name="tl-type"]:checked', m.el)?.value || 'opmerking';
      x.titel = $('[data-titel]', m.el).value.trim();
      x.omschrijving = $('[data-omschrijving]', m.el).value.trim();
      const kw = $('[data-werkbon]', m.el);
      x.werkbonId = kw ? (kw.value || null) : (x.werkbonId || null);
      if ($('[data-todo-aan]', m.el).checked) {
        const klaar = $('[data-todo-klaar]', m.el).checked;
        x.todo = { actie: $('input[name="tl-actie"]:checked', m.el)?.value || 'interventie', wat: $('[data-todo-wat]', m.el).value.trim(),
          wie: $('[data-todo-wie]', m.el).value, gepland: $('[data-todo-gepland]', m.el).value || '',
          klaar: klaar ? (x.todo?.klaar || new Date().toISOString()) : null, klaarDoor: klaar ? (x.todo?.klaarDoor || ikBen()) : '' };
      } else delete x.todo;
      if (!x.titel) { toast('Beschrijf kort wat er gebeurde'); $('[data-titel]', m.el).focus(); return; }
      x.door ||= ikBen();
      await Store.put('incidenten', x);
      await laad();
      m.close();
      toast(incident ? 'Incident bijgewerkt' : x.todo ? 'Incident met to-do op de tijdlijn gezet' : 'Incident op de tijdlijn gezet');
      onSaved?.(x);
    });
    $('[data-todo-aan]', m.el).addEventListener('change', e => { $('[data-todo]', m.el).hidden = !e.target.checked; });
    $('[data-del]', m.el)?.addEventListener('click', async () => {
      if (!confirm('Dit incident van de tijdlijn verwijderen?')) return;
      await Store.del('incidenten', x.id);
      await laad();
      m.close();
      onSaved?.();
    });
    setTimeout(() => $('[data-titel]', m.el).focus(), 30);
  }

  return { TYPES, TYPE, ACTIES, ACTIE, STATUS, laad, vanKlant, vanMachine, vanWerkbon, recent, items, html, bind, openIncident, todoStatus, openTodos, todoKaart, koppelWerkbon, werkbonVanIncident };
})();
