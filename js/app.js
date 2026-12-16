// BOSS Service: klanten, machines (registratie + staat) en werkbonnen in één app.
// Alles staat op dit toestel (IndexedDB, database "boss-service"); er is geen koppeling
// met de Shakerregistratie of de Werkbonnen-app. Gegevens daaruit kunnen eenmalig
// ingelezen worden via Instellingen › Gegevens importeren (enkel lezen van bestanden).

/* =========================================================================
   Vaste waarden
   ========================================================================= */
const STATEN = [['goed', 'Goed'], ['redelijk', 'Redelijk'], ['matig', 'Matig'], ['slecht', 'Slecht']];
const STAAT_LABEL = Object.fromEntries(STATEN);
const AANDACHT = new Set(['matig', 'slecht']);
const SOORTEN = { shaker: 'Shaker', mixer: 'Mixer', dispenser: 'Dispenser', andere: 'Andere' };
const SOORT_UITLEG = { shaker: 'Schudmachine', mixer: 'Mengmachine', dispenser: 'Doseermachine', andere: 'Andere machine' };
// Which condition fields belong to which kind of machine
const STAAT_VELDEN = {
  shaker: [['staat', 'Algemene staat'], ['klemplaat', 'Staat klemplaat']],
  mixer: [['staat', 'Algemene staat'], ['klemplaat', 'Staat klemplaat']],
  dispenser: [['staat', 'Algemene staat'], ['nozzels', 'Staat nozzels'], ['borstel', 'Staat borstel']],
  andere: [['staat', 'Algemene staat']],
};
const ALLE_STAAT_VELDEN = ['staat', 'klemplaat', 'nozzels', 'borstel'];
const soortVan = m => SOORTEN[m?.soort] ? m.soort : 'andere';
const heeftCycli = soort => soort === 'shaker' || soort === 'mixer';
const veldenVan = m => STAAT_VELDEN[soortVan(m)];
const heeftAandacht = m => veldenVan(m).some(([k]) => AANDACHT.has(m[k]));
const JAAR_NU = new Date().getFullYear();

const DEFAULT_SETTINGS = {
  id: 'app',
  bedrijf: {
    naam: 'NV BOSS paints', adres: 'Nijverheidstraat 81', postcode: '8791', gemeente: 'Beveren-Leie (Waregem)', land: 'België',
    website: 'corporate.bosspaints.be', telefoon: '+32 56 73 82 00', email: '', btw: '', iban: '',
  },
  tarieven: { uurtarief: 105.91, voorrijtarief: 195, brandstoftoeslag: 10, btw: 21, codeUren: 'REAC.UREN', codeVoorrij: 'VOORRIJTARIEF', codeBrandstof: 'BRANDSTOFTOESLAG' },
  nummering: { prefix: 'SV', volgend: 1 },
  mijnNaam: '',
  interventietypes: ['Storing', 'Onderhoud', 'Installatie', 'Pasta-gerelateerd', 'Gebruikersfout', 'Interventie', 'Inspectie'],
  snelteksten: [
    'Machine volledig gecontroleerd.', 'Circuit gevuld, ontlucht en gekalibreerd.', 'Alle circuits getest.',
    'Smeerpunten gesmeerd.', 'Klemplaat nagekeken.', 'Backup gemaakt.', 'Testdosering ok.', 'De machine is weer klaar voor gebruik.',
  ],
  merken: ['Fast & Fluid', 'Corob', 'Harbil', 'Santint', 'Collomix', 'Chameleon'],
  // Errors from the Driverdatabase shown as an alert on the start screen (code at the start of the error text)
  driverFoutCodes: ['E51', '4410'],
  driverFoutDagen: 7,
  // Besides the customer, a mail about an incident can go to these addresses (js/mail.js)
  mailOntvangers: [{ naam: 'Eskens Service', email: 'service@eskens.com' }],
  voorwaarden: 'Door te ondertekenen bevestigt de klant dat de hierboven beschreven werkzaamheden zijn uitgevoerd en dat de gebruikte onderdelen en gepresteerde uren correct zijn.',
};

const App = {
  settings: null, klanten: [], machines: [], onderdelen: [], monteurs: [],
  wb: null,
  ui: { klantQ: '', klantGroep: '', metMachines: false, machQ: '', machSoort: '', machAandacht: false, wbQ: '', wbFilter: 'alle', partQ: '' },
};

function mergeDeep(base, over) {
  const out = clone(base);
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) ? mergeDeep(out[k], v) : v;
  }
  return out;
}

async function loadCache() {
  [App.klanten, App.machines, App.onderdelen, App.monteurs] = await Promise.all([DB.getAll('klanten'), DB.getAll('machines'), DB.getAll('onderdelen'), DB.getAll('monteurs')]);
  const by = f => (a, b) => String(a[f] ?? '').localeCompare(String(b[f] ?? ''), 'nl');
  await Driver.laad();
  await Tijdlijn.laad();
  await Extern.laad();
  App.klanten.sort(by('naam'));
  App.onderdelen.sort(by('artikelnr'));
  App.monteurs.sort(by('naam'));
}
const saveSettings = () => DB.put('settings', App.settings);

/* ---------- Klanten en machines ---------- */
const klantById = id => App.klanten.find(k => k.id === id);
const machineById = id => App.machines.find(m => m.id === id);
const machinesOf = klantId => App.machines.filter(m => m.klantId === klantId).sort((a, b) => (soortVan(a) + machineTitel(a)).localeCompare(soortVan(b) + machineTitel(b), 'nl'));
const machineTitel = m => [m?.merk, m?.type].filter(Boolean).join(' ') || 'Machine';
const machineLabel = m => m ? `${SOORTEN[soortVan(m)]}: ${machineTitel(m)}${m.serienummer ? ' — SN ' + m.serienummer : ''}` : '';
const klantAdres = k => k ? [k.adres, [k.postcode, k.gemeente].filter(Boolean).join(' '), /^(BE|België|Belgie)?$/i.test(k.land || '') ? '' : k.land].filter(Boolean).join('\n') : '';
const snapKlant = k => ({ nummer: k.nummer || '', naam: k.naam, adres: k.adres || '', postcode: k.postcode || '', gemeente: k.gemeente || '', land: k.land || '', contact: k.contact || '', email: k.email || '', telefoon: [k.telefoon, k.gsm].filter(Boolean).join(' / '), btw: k.btw || '' });
const snapMachine = m => ({ soort: soortVan(m), merk: m.merk || '', type: m.type || '', serienummer: m.serienummer || '', bouwjaar: m.bouwjaar || null });
const ikBen = () => App.settings.mijnNaam || '';

function chip(v) { return v ? `<span class="chip"><span class="dot d-${esc(v)}"></span>${esc(STAAT_LABEL[v] || v)}</span>` : '<span class="muted">–</span>'; }
const legend = () => `<div class="legend">${STATEN.map(([v, l]) => `<span class="chip" style="font-weight:400"><span class="dot d-${v}"></span>${l}</span>`).join('')}</div>`;
const KORT = { staat: 'Staat', klemplaat: 'Klemplaat', nozzels: 'Nozzels', borstel: 'Borstel', cycli: 'Cycli' };
const staatChips = m => veldenVan(m).some(([k]) => m[k])
  ? veldenVan(m).map(([k]) => `<span>${KORT[k]} ${chip(m[k])}</span>`).join('')
  : '<span class="muted">Staat nog niet geregistreerd</span>';

/* =========================================================================
   Werkbon model
   ========================================================================= */
const splitNummer = nr => { const m = /^(.*)-(\d{4})-(\d+)$/.exec(nr || ''); return m ? { prefix: m[1], jaar: m[2], volg: +m[3] } : null; };
const maakNummer = (prefix, jaar, volg) => `${prefix}-${jaar}-${String(volg).padStart(4, '0')}`;

function prefixVoor(monteur) {
  const mt = App.monteurs.find(m => norm(m.naam) === norm(monteur));
  return mt?.prefix || App.settings.nummering.prefix || 'SV';
}

// One sequence per year for all werkbonnen on this device
async function nextNumber(monteur) {
  const jaar = String(JAAR_NU);
  const alle = await DB.getAll('werkbonnen');
  const hoogste = Math.max(0, ...alle.map(w => splitNummer(w.nummer)).filter(n => n && n.jaar === jaar).map(n => n.volg));
  const n = App.settings.nummering;
  const volg = Math.max(hoogste + 1, parseNum(n.volgend) || 1);
  n.volgend = volg + 1;
  await saveSettings();
  return maakNummer(prefixVoor(monteur), jaar, volg);
}

async function newWerkbon({ klant = null, machine = null } = {}) {
  const t = App.settings.tarieven;
  const now = new Date().toISOString();
  const monteur = ikBen();
  return {
    id: uid(), nummer: await nextNumber(monteur), status: 'concept',
    datum: today(), starttijd: nowTime(), eindtijd: '',
    monteur, interventie: App.settings.interventietypes[0] || '', referentie: '',
    klantId: klant?.id || null, klant: klant ? snapKlant(klant) : null,
    machineId: machine?.id || null, machine: machine ? snapMachine(machine) : null,
    // Condition of the machine as found during this visit; written to the machine when the werkbon is finished
    inspectie: {},
    melding: '', bevindingen: '', werkzaamheden: '',
    onderdelen: [],
    werkuren: 0, werkurenHandmatig: false, werkurenGarantie: false, uurtarief: t.uurtarief,
    aanrijkost: { actief: t.voorrijtarief > 0, bedrag: t.voorrijtarief, garantie: false },
    brandstoftoeslag: { actief: false, bedrag: t.brandstoftoeslag },
    extra: [], btw: t.btw,
    handtekening: null, nietOndertekend: '', afgerondOp: null,
    aangemaakt: now, gewijzigd: now,
  };
}

function totals(wb) {
  const lijn = l => parseNum(l.aantal) * parseNum(l.prijs);
  const onderdelen = sum(wb.onderdelen, lijn);
  const arbeid = parseNum(wb.werkuren) * parseNum(wb.uurtarief);
  const aanrij = wb.aanrijkost.actief ? parseNum(wb.aanrijkost.bedrag) : 0;
  const verplaatsing = aanrij + (wb.brandstoftoeslag.actief ? parseNum(wb.brandstoftoeslag.bedrag) : 0);
  const overige = sum(wb.extra, lijn);
  const garantie = sum(wb.onderdelen.filter(l => l.garantie), lijn) + (wb.werkurenGarantie ? arbeid : 0) + (wb.aanrijkost.garantie ? aanrij : 0);
  const bruto = round2(onderdelen + arbeid + verplaatsing + overige);
  const excl = round2(bruto - garantie);
  const btw = round2(excl * parseNum(wb.btw) / 100);
  return { onderdelen: round2(onderdelen), arbeid: round2(arbeid), verplaatsing: round2(verplaatsing), overige: round2(overige), bruto, garantie: round2(garantie), excl, btw, incl: round2(excl + btw) };
}

// Hours between two times, rounded up to the quarter
function hoursBetween(start, end) {
  if (!start || !end) return null;
  const [h1, m1] = start.split(':').map(Number);
  const [h2, m2] = end.split(':').map(Number);
  let min = (h2 * 60 + m2) - (h1 * 60 + m1);
  if (min < 0) min += 24 * 60;
  return Math.ceil(min / 15) / 4;
}

/* ---------- Staat van een machine bijwerken (registratie of werkbon) ---------- */
// Writes condition values onto the machine and keeps a history line with the previous values
function zetStaat(m, waarden, bron) {
  const vorig = {};
  const nieuw = {};
  for (const k of [...ALLE_STAAT_VELDEN, 'cycli']) {
    if (waarden[k] === undefined || waarden[k] === '' || waarden[k] === null) continue;
    if (m[k] === waarden[k]) continue;
    vorig[k] = m[k] ?? null;
    nieuw[k] = waarden[k];
    m[k] = waarden[k];
  }
  if (!Object.keys(nieuw).length && bron.bron !== 'werkbon') return false;
  m.log ??= [];
  m.log.push({ id: uid(), datum: new Date().toISOString(), door: ikBen(), ...bron, waarden: nieuw, vorig });
  return true;
}

/* =========================================================================
   Modale vensters
   ========================================================================= */
function openModal({ title, body, foot = '', wide = false, onClose }) {
  const el = document.createElement('div');
  el.className = 'modal';
  el.innerHTML = `<div class="modal-back" data-close></div>
    <div class="modal-box ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="x" data-close aria-label="Sluiten">×</button></div>
      <div class="modal-body">${body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
  $('#modal-root').appendChild(el);
  document.body.style.overflow = 'hidden';
  const key = e => { if (e.key === 'Escape' && $('#modal-root').lastElementChild === el) close(); };
  function close() {
    el.remove();
    document.removeEventListener('keydown', key);
    if (!$('#modal-root').children.length) document.body.style.overflow = '';
    onClose?.();
  }
  el.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', key);
  return { el, close };
}

// Searchable list to pick an item (klant, onderdeel, ...)
function openPicker({ title, items, render, haystack, onPick, extra = '' }) {
  const m = openModal({
    title, wide: true,
    body: `<input class="search" type="search" placeholder="Zoeken…" data-q autocomplete="off">${extra}<div class="list pick-list" data-list></div>`,
  });
  const list = $('[data-list]', m.el);
  const draw = q => {
    const nq = norm(q.trim());
    const hits = items.filter(it => !nq || nq.split(/\s+/).every(w => norm(haystack(it)).includes(w))).slice(0, 200);
    list.innerHTML = hits.map(it => `<button type="button" class="item" data-id="${esc(it.id)}">${render(it)}</button>`).join('') || '<div class="empty">Niets gevonden.</div>';
  };
  $('[data-q]', m.el).addEventListener('input', e => draw(e.target.value));
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    const it = items.find(x => String(x.id) === b.dataset.id);
    m.close();
    onPick(it);
  });
  draw('');
  setTimeout(() => $('[data-q]', m.el).focus(), 30);
  return m;
}

function pickKlant(onPick) {
  return openPicker({
    title: 'Kies een klant', items: App.klanten,
    haystack: k => [k.naam, k.nummer, k.gemeente, k.postcode, k.groep, ...machinesOf(k.id).map(m => m.serienummer)].join(' '),
    render: k => `<span><span class="t">${esc(k.naam)}</span><br><span class="s">${esc([k.gemeente, k.nummer && 'nr. ' + k.nummer].filter(Boolean).join(' · '))}</span></span><span class="r"><span class="n" title="Machines">${machinesOf(k.id).length}</span></span>`,
    extra: '<div class="row"><button type="button" class="btn small" data-new-klant>＋ Nieuwe klant</button></div>',
    onPick,
  }).el.querySelector('[data-new-klant]').addEventListener('click', e => {
    e.target.closest('.modal').remove();
    openKlantModal(null, onPick);
  });
}

// A new customer or machine only on a device that works with the shared data: one that never linked the shared folders
// does not have the existing customers, so a new one there is often a second copy of an existing customer.
function magNieuwAanmaken(wat) {
  const s = MapSync.state;
  if (MapSync.ondersteund && Object.keys(SYNC_MAPPEN).every(m => s.handles[m])) return true;
  alert(`Een nieuwe ${wat} aanmaken kan pas als dit toestel met de gedeelde gegevens werkt.\n\n${MapSync.nietKlaar()}\n\nZo werkt iedereen op dezelfde klanten en machines, zonder dubbels.`);
  return false;
}

function openKlantModal(klant, onSaved) {
  if (!klant && !magNieuwAanmaken('klant')) return;
  const k = klant ? clone(klant) : { id: uid(), nummer: '', naam: '', groep: '', adres: '', postcode: '', gemeente: '', land: 'BE', contact: '', email: '', telefoon: '', btw: '', openingsuren: '', sluitingsdag: '' };
  const f = (name, label, type = 'text', cls = '') => `<label class="field ${cls}"><span>${label}</span><input type="${type}" name="${name}" value="${esc(k[name])}"></label>`;
  const m = openModal({
    title: klant ? 'Klant bewerken' : 'Nieuwe klant',
    body: `<form class="grid two" data-form>
      ${f('naam', 'Naam *', 'text', 'full')}
      ${f('nummer', 'Klantnummer')}${f('groep', 'Klantgroep')}
      ${f('adres', 'Adres', 'text', 'full')}
      ${f('postcode', 'Postcode')}${f('gemeente', 'Gemeente')}${f('land', 'Land')}${f('btw', 'BTW-nummer')}
      ${f('contact', 'Contactpersoon', 'text', 'full')}${f('telefoon', 'Telefoon', 'tel')}${f('gsm', 'GSM', 'tel')}${f('email', 'E-mail', 'email', 'full')}
      ${f('openingsuren', 'Openingsuren')}${f('sluitingsdag', 'Sluitingsdag(en)')}
    </form>
    ${klant && Klantinfo.gekoppeld() ? '<p class="small muted" style="margin-top:10px">⇄ Adres, postcode, gemeente, telefoon, GSM, e-mail, openingsuren en sluitingsdag worden ook aangepast in het klantenbestand (Opvolging onderhoud MYMX.xlsx), als deze klant daar een rij heeft.</p>' : ''}`,
    foot: '<button type="button" class="btn" data-close>Annuleren</button><button type="button" class="btn primary" data-save>Bewaren</button>',
  });
  $('[data-save]', m.el).addEventListener('click', async () => {
    const form = $('[data-form]', m.el);
    for (const el of form.elements) if (el.name) k[el.name] = el.value.trim();
    if (!k.naam) { toast('Vul een naam in'); form.elements.naam.focus(); return; }
    await Store.put('klanten', k);
    await loadCache();
    m.close();
    // Write the changed customer data to the Excel row as well (Klant info)
    const ki = Klantinfo.gekoppeld() ? await Klantinfo.syncKlanten({ klantIds: [k.id] }) : null;
    toast(ki?.naarExcel ? 'Klant bewaard, ook in het klantenbestand (Excel)' : Klantinfo.syncFout && ki ? 'Klant bewaard; het klantenbestand kon niet aangepast worden' : 'Klant bewaard');
    onSaved?.(k);
  });
  setTimeout(() => $('[name=naam]', m.el).focus(), 30);
}

const segHTML = (name, cur, extra = '') => `<div class="seg-opts">${STATEN.map(([v, l]) => `<input type="radio" name="${name}" id="${name}-${v}" value="${v}" ${cur === v ? 'checked' : ''} ${extra}><label for="${name}-${v}"><span class="dot d-${v}"></span>${l}</label>`).join('')}</div>`;

// Register or edit a machine: kind, brand, type, serial, year, cycles, condition and remark
function openMachineModal(klantId, machine, onSaved) {
  if (!machine && !magNieuwAanmaken('machine')) return;
  const mc = machine ? clone(machine) : { id: uid(), klantId, soort: '', merk: '', type: '', serienummer: '', bouwjaar: null, cycli: null, opmerking: '', aangemaakt: new Date().toISOString() };
  const k = klantById(klantId);
  const m = openModal({
    title: machine ? 'Machine bewerken' : 'Machine registreren',
    body: `${k ? `<p class="muted" style="margin:-4px 0 0">${esc(k.naam)}</p>` : ''}
      <fieldset class="seg"><legend>Soort machine *</legend><div class="seg-opts soort">
        ${Object.entries(SOORTEN).map(([v, l]) => `<input type="radio" name="soort" id="soort-${v}" value="${v}" ${mc.soort === v ? 'checked' : ''}><label for="soort-${v}" style="flex-direction:column;gap:0"><b>${l}</b><span class="small muted">${SOORT_UITLEG[v]}</span></label>`).join('')}
      </div></fieldset>
      <div data-velden>
        <div class="grid two">
          <label class="field"><span>Merk / fabrikant *</span><input name="merk" list="dl-merk" value="${esc(mc.merk)}" autocomplete="off" placeholder="bv. Corob"></label>
          <label class="field"><span>Type / model *</span><input name="type" value="${esc(mc.type)}" autocomplete="off" placeholder="bv. HA 480"></label>
          <label class="field"><span>Serienummer</span><input name="serienummer" value="${esc(mc.serienummer)}" spellcheck="false" placeholder="Zie het typeplaatje"></label>
          <label class="field"><span>Bouwjaar</span><input name="bouwjaar" type="number" inputmode="numeric" min="1970" max="${JAAR_NU}" value="${esc(mc.bouwjaar ?? '')}"></label>
          <label class="field" data-cycli><span>Aantal cycli</span><input name="cycli" type="number" inputmode="numeric" min="0" value="${esc(mc.cycli ?? '')}" placeholder="Stand van de teller"></label>
        </div>
        <datalist id="dl-merk">${App.settings.merken.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
        <div class="insp-grid" data-staat style="margin-top:16px"></div>
        <label class="field" style="margin-top:16px"><span>Opmerking</span><textarea name="opmerking" rows="3" placeholder="bv. klemplaat slipt bij grote potten">${esc(mc.opmerking || '')}</textarea></label>
      </div>`,
    foot: `${machine ? '<button type="button" class="btn danger" data-del>Verwijderen</button><span class="spacer"></span>' : ''}<button type="button" class="btn" data-close>Annuleren</button><button type="button" class="btn primary" data-save>Bewaren</button>`,
  });
  const drawStaat = soort => {
    $('[data-velden]', m.el).hidden = !soort;
    if (!soort) return;
    $('[data-cycli]', m.el).hidden = !heeftCycli(soort);
    const huidig = Object.fromEntries(ALLE_STAAT_VELDEN.map(v => [v, $(`input[name="${v}"]:checked`, m.el)?.value ?? mc[v]]));
    $('[data-staat]', m.el).innerHTML = STAAT_VELDEN[soort].map(([v, l]) => `<fieldset class="seg"><legend>${l}</legend>${segHTML(v, huidig[v])}</fieldset>`).join('');
  };
  drawStaat(mc.soort);
  $$('input[name=soort]', m.el).forEach(r => r.addEventListener('change', () => { const eerste = $('[data-velden]', m.el).hidden; drawStaat(r.value); if (eerste) $('[name=merk]', m.el).focus(); }));
  $('[data-save]', m.el).addEventListener('click', async () => {
    const val = n => $(`[name="${n}"]`, m.el)?.value.trim() ?? '';
    const soort = $('input[name=soort]:checked', m.el)?.value;
    if (!soort) { toast('Kies de soort machine'); return; }
    if (!val('merk') || !val('type')) { toast('Vul merk en type in'); return; }
    const jaar = val('bouwjaar') ? Number(val('bouwjaar')) : null;
    if (jaar !== null && (!Number.isInteger(jaar) || jaar < 1970 || jaar > JAAR_NU)) { toast(`Geef een bouwjaar tussen 1970 en ${JAAR_NU}`); return; }
    const cycli = heeftCycli(soort) && val('cycli') !== '' ? Number(val('cycli')) : null;
    if (cycli !== null && (!Number.isInteger(cycli) || cycli < 0)) { toast('Aantal cycli: geef een geheel getal'); return; }
    Object.assign(mc, { soort, merk: val('merk'), type: val('type'), serienummer: val('serienummer'), bouwjaar: jaar, opmerking: val('opmerking') });
    const waarden = { cycli: cycli ?? undefined };
    for (const [v] of STAAT_VELDEN[soort]) waarden[v] = $(`input[name="${v}"]:checked`, m.el)?.value || undefined;
    zetStaat(mc, waarden, { bron: 'registratie' });
    mc.gewijzigd = new Date().toISOString();
    mc.gewijzigdDoor = ikBen();
    await Store.put('machines', mc);
    if (!App.settings.merken.some(x => norm(x) === norm(mc.merk))) { App.settings.merken.push(mc.merk); await saveSettings(); }
    await loadCache();
    m.close();
    toast(machine ? 'Machine bijgewerkt' : 'Machine geregistreerd');
    onSaved?.(mc);
  });
  $('[data-del]', m.el)?.addEventListener('click', async () => {
    if (!confirm('Machine en haar foto\'s verwijderen? Werkbonnen behouden hun gegevens.')) return;
    await Fotos.wisVan(mc.id);
    await Store.del('machines', mc.id);
    await loadCache();
    m.close();
    toast('Machine verwijderd');
    location.hash = `#/klant/${mc.klantId}`;
  });
}

function openOnderdeelModal(part, onSaved) {
  const p = part ? clone(part) : { id: '', artikelnr: '', omschrijving: '', prijs: 0, eenheid: 'st' };
  const m = openModal({
    title: part ? 'Onderdeel bewerken' : 'Nieuw onderdeel',
    body: `<form class="grid two" data-form>
      <label class="field"><span>Artikelnummer *</span><input name="artikelnr" value="${esc(p.artikelnr)}" ${part ? 'readonly' : ''}></label>
      <label class="field"><span>Eenheid</span><input name="eenheid" value="${esc(p.eenheid)}"></label>
      <label class="field full"><span>Omschrijving *</span><input name="omschrijving" value="${esc(p.omschrijving)}"></label>
      <label class="field"><span>Prijs (excl. BTW)</span><input name="prijs" inputmode="decimal" value="${esc(numVal(p.prijs))}"></label>
    </form>`,
    foot: `${part ? '<button type="button" class="btn danger" data-del>Verwijderen</button><span class="spacer"></span>' : ''}<button type="button" class="btn" data-close>Annuleren</button><button type="button" class="btn primary" data-save>Bewaren</button>`,
  });
  $('[data-save]', m.el).addEventListener('click', async () => {
    const f = $('[data-form]', m.el).elements;
    p.artikelnr = f.artikelnr.value.trim(); p.omschrijving = f.omschrijving.value.trim(); p.eenheid = f.eenheid.value.trim() || 'st'; p.prijs = parseNum(f.prijs.value);
    if (!p.artikelnr || !p.omschrijving) { toast('Vul artikelnummer en omschrijving in'); return; }
    p.id ||= p.artikelnr;
    await Store.put('onderdelen', p);
    await loadCache();
    m.close();
    toast('Onderdeel bewaard');
    onSaved?.(p);
  });
  $('[data-del]', m.el)?.addEventListener('click', async () => {
    if (!confirm('Onderdeel verwijderen?')) return;
    await Store.del('onderdelen', p.id);
    await loadCache();
    m.close();
    onSaved?.();
  });
}

/* =========================================================================
   Routering
   ========================================================================= */
const view = () => $('#view');
function setView(html) { view().classList.remove('vol'); view().innerHTML = html; window.scrollTo(0, 0); }
const routes = [
  [/^#?\/?$/, () => Klanten.viewKlanten(), 'overzicht'],
  [/^#\/klanten$/, () => Klanten.viewLijst(), 'klanten'],
  [/^#\/klant\/([^/]+)(?:\/(\w+))?$/, m => Klanten.viewKlant(m[1], m[2]), 'klanten'],
  [/^#\/machines$/, () => viewMachines(), 'machines'],
  [/^#\/machine\/([^/]+)(?:\/(\w+))?$/, m => Klanten.viewMachine(m[1], m[2]), 'klanten'],
  [/^#\/werkbonnen$/, () => viewWerkbonnen(), 'werkbonnen'],
  [/^#\/werkbon\/(.+)$/, m => viewWerkbon(m[1]), 'werkbonnen'],
  [/^#\/extern\/(.+)$/, m => Extern.view(m[1]), 'werkbonnen'],
  [/^#\/dispensers$/, () => Driver.viewDispensers(), 'dispensers'],
  [/^#\/dispensers\/(.+)$/, m => Driver.viewDispensers(decodeURIComponent(m[1])), 'dispensers'],
  [/^#\/onderdelen$/, () => viewOnderdelen(), 'meer'],
  [/^#\/instellingen$/, () => viewInstellingen(), 'meer'],
];
async function route() {
  if (typeof flushSave === 'function') await flushSave();
  App.wb = null;
  Fotos.vrijgeven();
  $('#modal-root').innerHTML = '';
  document.body.style.overflow = '';
  const h = location.hash || '#/';
  for (const [re, fn, nav] of routes) {
    const m = re.exec(h);
    if (m) {
      $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === nav));
      $('.meer')?.removeAttribute('open');
      return fn(m);
    }
  }
  location.hash = '#/';
}


function wbItem(w) {
  return `<a class="item" href="#/werkbon/${esc(w.id)}">
    <span><span class="t">${esc(w.nummer)} · ${esc(w.klant?.naam || 'Geen klant')}</span><br>
    <span class="s">${esc([fmtDate(w.datum), w.interventie, w.machine && machineTitel(w.machine), w.monteur].filter(Boolean).join(' · '))}</span></span>
    <span class="r"><span class="badge ${esc(w.status)}">${w.status === 'afgerond' ? (w.handtekening ? 'Ondertekend' : 'Afgerond') : 'Concept'}</span></span></a>`;
}
function machineItem(m) {
  const k = klantById(m.klantId);
  return `<a class="item stack" href="#/machine/${esc(m.id)}">
    <span><span class="t">${esc(k?.naam || 'Onbekende klant')}</span><br>
    <span class="s">${esc(SOORTEN[soortVan(m)])} · ${esc(machineTitel(m))}${m.serienummer ? ' · SN ' + esc(m.serienummer) : ''}</span>
    <span class="chips-row">${staatChips(m)}${Driver.chip(m)}</span></span></a>`;
}


/* =========================================================================
   Machines
   ========================================================================= */
async function viewMachines() {
  const u = App.ui;
  setView(`
    <div class="page-head"><div><h1>Machines</h1><p class="muted">Alle geregistreerde shakers, mixers en dispensers bij de klanten.</p></div>
      <div class="actions"><button type="button" class="btn" data-csv>Exporteren (CSV)</button><button type="button" class="btn primary" data-reg>＋ Machine registreren</button></div></div>
    <div class="toolbar">
      <input class="search" type="search" placeholder="Zoek op klant, merk, type of serienummer" value="${esc(u.machQ)}" data-q>
      <select data-soort aria-label="Soort"><option value="">Alle soorten</option>${Object.entries(SOORTEN).map(([v, l]) => `<option value="${v}" ${u.machSoort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" data-aandacht ${u.machAandacht ? 'checked' : ''}> Enkel aandacht nodig</label>
    </div>
    <div class="row" style="justify-content:space-between;margin-bottom:10px"><p class="count" data-count></p>${legend()}</div>
    <div class="list" data-list></div>`);
  const zichtbaar = () => {
    const q = norm(u.machQ.trim());
    return App.machines.filter(m => (!q || q.split(/\s+/).every(w => norm([klantById(m.klantId)?.naam, m.merk, m.type, m.serienummer, SOORTEN[soortVan(m)]].join(' ')).includes(w)))
      && (!u.machSoort || soortVan(m) === u.machSoort) && (!u.machAandacht || heeftAandacht(m)))
      .sort((a, b) => String(klantById(a.klantId)?.naam || '').localeCompare(String(klantById(b.klantId)?.naam || ''), 'nl'));
  };
  const draw = () => {
    const list = zichtbaar();
    $('[data-count]').textContent = list.length === App.machines.length ? `${list.length} machines` : `${list.length} van ${App.machines.length} machines`;
    $('[data-list]').innerHTML = list.slice(0, 500).map(machineItem).join('') || '<div class="empty">Geen machine gevonden.</div>';
  };
  draw();
  let t;
  $('[data-q]').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { u.machQ = e.target.value; draw(); }, 120); });
  $('[data-soort]').addEventListener('change', e => { u.machSoort = e.target.value; draw(); });
  $('[data-aandacht]').addEventListener('change', e => { u.machAandacht = e.target.checked; draw(); });
  $('[data-reg]').addEventListener('click', () => pickKlant(k => openMachineModal(k.id, null, mc => { location.hash = `#/machine/${mc.id}`; })));
  $('[data-csv]').addEventListener('click', () => exportMachinesCsv(zichtbaar()));
}

function exportMachinesCsv(list) {
  const rows = [['Klantnummer', 'Klant', 'Gemeente', 'Soort', 'Merk', 'Type', 'Serienummer', 'Bouwjaar', 'Aantal cycli', 'Algemene staat', 'Klemplaat', 'Nozzels', 'Borstel', 'Aandacht nodig', 'Opmerking', 'Laatst bijgewerkt']];
  for (const m of list) {
    const k = klantById(m.klantId) || {};
    rows.push([k.nummer, k.naam, k.gemeente, SOORTEN[soortVan(m)], m.merk, m.type, m.serienummer, m.bouwjaar ?? '', m.cycli ?? '',
      STAAT_LABEL[m.staat] || '', STAAT_LABEL[m.klemplaat] || '', STAAT_LABEL[m.nozzels] || '', STAAT_LABEL[m.borstel] || '', heeftAandacht(m) ? 'ja' : 'nee', m.opmerking, fmtDate(m.gewijzigd)]);
  }
  download(`machines-${today()}.csv`, toCsv(rows), 'text/csv');
}


/* =========================================================================
   Onderdelen
   ========================================================================= */
async function viewOnderdelen() {
  const u = App.ui;
  setView(`
    <div class="page-head"><h1>Onderdelen</h1>
      <div class="actions"><button type="button" class="btn" data-import>Importeren (CSV)</button><button type="button" class="btn primary" data-new>＋ Nieuw onderdeel</button></div></div>
    <div class="toolbar"><input class="search" type="search" placeholder="Zoek op artikelnummer of omschrijving" value="${esc(u.partQ)}" data-q></div>
    <p class="count" data-count></p>
    <div class="list" data-list></div>`);
  const draw = () => {
    const q = norm(u.partQ.trim());
    const list = App.onderdelen.filter(p => !q || q.split(/\s+/).every(w => norm(p.artikelnr + ' ' + p.omschrijving).includes(w)));
    $('[data-count]').textContent = `${list.length} van ${App.onderdelen.length} onderdelen`;
    $('[data-list]').innerHTML = list.slice(0, 300).map(p => `<button type="button" class="item" data-id="${esc(p.id)}"><span><span class="t">${esc(p.omschrijving)}</span><br><span class="s">${esc(p.artikelnr)}</span></span><span class="r num">${fmtEur(p.prijs)} / ${esc(p.eenheid || 'st')}</span></button>`).join('') || '<div class="empty">Geen onderdelen gevonden.</div>';
  };
  draw();
  let t;
  $('[data-q]').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { u.partQ = e.target.value; draw(); }, 120); });
  $('[data-list]').addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) openOnderdeelModal(App.onderdelen.find(p => p.id === b.dataset.id), () => viewOnderdelen()); });
  $('[data-new]').addEventListener('click', () => openOnderdeelModal(null, () => viewOnderdelen()));
  $('[data-import]').addEventListener('click', async () => {
    const reden = MapSync.nietKlaar();
    if (reden) { alert(`Inlezen kan nog niet.\n\n${reden}\n\nZo komt de onderdelenlijst in de gedeelde gegevens die iedereen ziet.`); return; }
    const [file] = await pickFiles({ accept: '.csv,text/csv' });
    if (!file) return;
    const n = await Import.onderdelenCsv(await readText(file));
    toast(n ? `${n} onderdelen ingelezen` : 'Geen onderdelen gevonden. Verwacht: kolommen artikelnr, omschrijving, prijs.');
    await loadCache();
    viewOnderdelen();
  });
}

/* =========================================================================
   Instellingen
   ========================================================================= */
async function viewInstellingen() {
  const s = App.settings;
  const counts = Object.fromEntries(await Promise.all(DB.STORES.filter(x => x !== 'settings').map(async st => [st, await DB.count(st)])));
  const f = (path, label, type = 'text', cls = '') => `<label class="field ${cls}"><span>${label}</span><input type="${type}" data-s="${path}" value="${esc(getPath(s, path))}" ${type === 'text' && /tarieven/.test(path) ? 'inputmode="decimal"' : ''}></label>`;
  const lijst = (key, label, hint) => `<label class="field full"><span>${label}</span><textarea rows="5" data-lijst="${key}">${esc(s[key].join('\n'))}</textarea><span class="small muted" style="font-weight:400">${hint}</span></label>`;
  setView(`
    <div class="page-head"><h1>Instellingen</h1></div>
    <div class="cols">
      <div>
        <section class="card"><h2>Monteurs</h2>
          <p class="small muted" style="margin-bottom:10px">Op dit toestel aangemeld als <b>${esc(ikBen() || '—')}</b>. Het voorvoegsel komt vooraan in het werkbonnummer (volgende: ${esc(maakNummer(prefixVoor(ikBen()), JAAR_NU, parseNum(s.nummering.volgend) || 1))}).</p>
          <div class="list">${App.monteurs.map(mt => `<button type="button" class="item" data-monteur="${esc(mt.id)}"><span><span class="t">${esc(mt.naam)}</span><br><span class="s">Voorvoegsel ${esc(mt.prefix)}${mt.actief === false ? ' · niet actief' : ''}</span></span><span class="r">${norm(mt.naam) === norm(ikBen()) ? '<span class="badge">Dit toestel</span>' : ''}</span></button>`).join('') || '<div class="empty">Nog geen monteurs.</div>'}</div>
          <div class="row" style="margin-top:10px"><button type="button" class="btn small" data-new-monteur>＋ Monteur</button><button type="button" class="btn small" data-wissel>Van monteur wisselen</button></div>
        </section>
        <section class="card"><h2>Werkbonnummer</h2>
          <div class="grid two">${f('nummering.prefix', 'Standaard voorvoegsel')}${f('nummering.volgend', 'Volgend volgnummer', 'number')}</div>
        </section>
        <section class="card"><h2>Bedrijfsgegevens (onderaan de werkbon)</h2>
          <div class="grid two">${f('bedrijf.naam', 'Naam', 'text', 'full')}${f('bedrijf.adres', 'Adres', 'text', 'full')}${f('bedrijf.postcode', 'Postcode')}${f('bedrijf.gemeente', 'Gemeente')}${f('bedrijf.land', 'Land')}${f('bedrijf.website', 'Website')}${f('bedrijf.telefoon', 'Telefoon')}${f('bedrijf.email', 'E-mail')}${f('bedrijf.btw', 'BTW-nummer')}${f('bedrijf.iban', 'IBAN')}</div>
        </section>
        <section class="card"><h2>Tarieven (excl. BTW)</h2>
          <div class="grid two">${f('tarieven.uurtarief', 'Uurtarief (€)')}${f('tarieven.voorrijtarief', 'Aanrijkost (€)')}${f('tarieven.brandstoftoeslag', 'Brandstoftoeslag (€)')}${f('tarieven.btw', 'BTW (%)')}</div>
        </section>
        <section class="card"><h2>Lijsten</h2>
          <div class="grid">${lijst('interventietypes', 'Types interventie', 'Eén per regel.')}${lijst('snelteksten', 'Snelteksten bij uitgevoerde werken', 'Eén per regel.')}${lijst('merken', 'Merken (keuzelijst bij machines)', 'Eén per regel.')}
          ${lijst('driverFoutCodes', 'Dispenser-foutmeldingen op het startscherm', 'Eén foutcode per regel (bv. E51, 4410). Komt een van deze fouten voor in de Driverdatabase, dan verschijnt er een melding op het startscherm, op welk kanaal ook.')}
          ${f('driverFoutDagen', 'Foutmeldingen van de laatste … dagen', 'number')}
          <label class="field full"><span>Voorwaarden bij de handtekening</span><textarea rows="3" data-s="voorwaarden">${esc(s.voorwaarden)}</textarea></label></div>
        </section>
      </div>
      <div>
        ${kaartMappen()}
        <section class="card"><h2>Gegevens op dit toestel</h2>
          <p class="small muted" style="margin-bottom:10px">${Object.values(MapSync.state.handles).some(Boolean) ? 'Alles staat op dit toestel én in de gedeelde mappen hierboven.' : 'Zonder gedeelde mappen staat alles enkel in deze browser op dit toestel.'} Maak regelmatig een back-up: wis je de browsergegevens, dan is wat nog niet in een gedeelde map staat weg.</p>
          <dl class="meta" style="margin-bottom:14px">
            <div><dt>Klanten</dt><dd>${fmtNum(counts.klanten)}</dd></div><div><dt>Machines</dt><dd>${fmtNum(counts.machines)}</dd></div>
            <div><dt>Werkbonnen</dt><dd>${fmtNum(counts.werkbonnen)}</dd></div><div><dt>Onderdelen</dt><dd>${fmtNum(counts.onderdelen)}</dd></div>
            <div><dt>Foto's</dt><dd>${fmtNum(counts.fotos)}</dd></div>
          </dl>
          <div class="row"><button type="button" class="btn primary" data-backup>Back-up downloaden</button><button type="button" class="btn" data-restore>Back-up terugzetten</button></div>
        </section>
        <section class="card"><h2>Gegevens importeren</h2>
          <p class="small muted" style="margin-bottom:12px">Lees eenmalig gegevens in uit de bestaande apps. De app <b>leest</b> enkel de bestanden die je kiest; aan de originele apps en hun bestanden verandert niets. Wat al bestaat (zelfde klantnummer, zelfde serienummer) wordt samengevoegd in plaats van dubbel toegevoegd.</p>
          <div class="list">
            <button type="button" class="item" data-imp-wb><span><span class="t">1. Back-up van de Werkbonnen-app</span><br><span class="s">Bestand <i>werkbonnen-backup-…json</i>: klanten, machines, onderdelen, monteurs, werkbonnen en foto's.</span></span></button>
            <button type="button" class="item" data-imp-shaker><span><span class="t">2. Map van de Shakerregistratie</span><br><span class="s">Kies de (gesynchroniseerde) map <i>Shakers en mengers klanten</i>: machines met staat en foto's, plus de klantenlijst.</span></span></button>
            <button type="button" class="item" data-imp-klanten><span><span class="t">Klantenlijst (CSV)</span><br><span class="s">Export uit het ERP met kolommen nummer, naam, adres, postcode, gemeente…</span></span></button>
          </div>
          <div data-imp-result style="margin-top:12px"></div>
        </section>
        <section class="card"><h2>Alles wissen</h2>
          <p class="small muted" style="margin-bottom:10px">Verwijdert alle klanten, machines, werkbonnen, onderdelen en foto's van <b>dit toestel</b>. Instellingen blijven behouden. Wat in een gedeelde map staat, blijft daar en komt bij de volgende synchronisatie terug op dit toestel.</p>
          <button type="button" class="btn danger" data-wis>Alle gegevens wissen…</button>
        </section>
      </div>
    </div>`);

  let t;
  $('.cols').addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.s) {
      const num = /^tarieven\.|nummering\.volgend|driverFoutDagen/.test(el.dataset.s);
      setPath(s, el.dataset.s, num ? parseNum(el.value) : el.value);
    } else if (el.dataset.lijst) s[el.dataset.lijst] = el.value.split('\n').map(x => x.trim()).filter(Boolean);
    else return;
    clearTimeout(t); t = setTimeout(() => { saveSettings(); toast('Instellingen bewaard'); }, 600);
  });
  $$('[data-map-kies]').forEach(b => b.addEventListener('click', async () => { if (await MapSync.kies(b.dataset.mapKies)) { await loadCache(); viewInstellingen(); } }));
  $$('[data-map-los]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Deze map ontkoppelen? De gegevens blijven op dit toestel en in de map staan, maar worden niet meer gesynchroniseerd.')) return;
    await MapSync.ontkoppel(b.dataset.mapLos); viewInstellingen();
  }));
  $('[data-map-toegang]')?.addEventListener('click', async () => { await MapSync.geefToegang(); viewInstellingen(); });
  $('[data-ki-inst-kies]')?.addEventListener('click', async () => { if (await Klantinfo.kies()) viewInstellingen(); });
  $('[data-ki-inst-los]')?.addEventListener('click', async () => { if (!confirm('Het klantenbestand ontkoppelen? Het bestand zelf blijft ongewijzigd.')) return; await Klantinfo.ontkoppel(); viewInstellingen(); });
  $('[data-map-nu]')?.addEventListener('click', async () => { await MapSync.sync(); await loadCache(); viewInstellingen(); toast('Gesynchroniseerd'); });
  $$('[data-monteur]').forEach(b => b.addEventListener('click', () => openMonteurModal(App.monteurs.find(x => x.id === b.dataset.monteur))));
  $('[data-new-monteur]').addEventListener('click', () => openMonteurModal(null));
  $('[data-wissel]').addEventListener('click', () => openAanmelden(() => viewInstellingen()));
  $('[data-backup]').addEventListener('click', () => Import.backupDownloaden());
  $('[data-restore]').addEventListener('click', async () => {
    const [file] = await pickFiles({ accept: '.json,application/json' });
    if (file && await Import.backupTerugzetten(file)) { await boot(); toast('Back-up teruggezet'); }
  });
  // Importing only into the shared data: otherwise this device makes its own copies of customers and machines
  const magInlezen = () => {
    const reden = MapSync.nietKlaar();
    if (reden) alert(`Inlezen kan nog niet.\n\n${reden}\n\nZo komt alles in de gedeelde gegevens die iedereen ziet, en ontstaan er geen dubbele klanten of machines.`);
    return !reden;
  };
  const toonResultaat = (titel, regels) => { $('[data-imp-result]').innerHTML = `<div class="notice"><b>${esc(titel)}</b><ul style="margin:6px 0 0;padding-left:18px">${regels.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>`; };
  $('[data-imp-wb]').addEventListener('click', async () => {
    if (!magInlezen()) return;
    const [file] = await pickFiles({ accept: '.json,application/json' });
    if (!file) return;
    try {
      const r = await Import.werkbonBackup(JSON.parse(await readText(file)));
      await loadCache();
      toonResultaat('Back-up van de Werkbonnen-app ingelezen', r);
    } catch (e) { toonResultaat('Inlezen mislukt', [e.message || String(e)]); }
  });
  $('[data-imp-shaker]').addEventListener('click', async () => {
    if (!magInlezen()) return;
    const files = await pickFiles({ directory: true });
    if (!files.length) return;
    $('[data-imp-result]').innerHTML = '<div class="notice">Bezig met inlezen…</div>';
    try {
      const r = await Import.shakerMap(files);
      await loadCache();
      toonResultaat('Map van de Shakerregistratie ingelezen', r);
    } catch (e) { toonResultaat('Inlezen mislukt', [e.message || String(e)]); }
  });
  $('[data-imp-klanten]').addEventListener('click', async () => {
    if (!magInlezen()) return;
    const [file] = await pickFiles({ accept: '.csv,text/csv' });
    if (!file) return;
    const r = await Import.klantenCsv(await readText(file));
    await loadCache();
    toonResultaat('Klantenlijst', r ? [`${r.nieuw} nieuwe klanten`, `${r.bijgewerkt} bestaande klanten bijgewerkt`] : ['Dit bestand is geen klantenlijst (kolom ‘naam’ ontbreekt).']);
  });
  $('[data-wis]').addEventListener('click', async () => {
    if (!confirm('Alle klanten, machines, werkbonnen, onderdelen en foto\'s van dit toestel wissen? Dit kan niet ongedaan gemaakt worden (tenzij je een back-up hebt).')) return;
    if (prompt('Typ WISSEN om te bevestigen') !== 'WISSEN') return;
    for (const st of DB.STORES) if (st !== 'settings' && st !== 'monteurs') await DB.clear(st);
    await loadCache();
    toast('Alle gegevens gewist');
    viewInstellingen();
  });
}

// Settings card: the shared folder for werkbonnen and the one for machines
function kaartMappen() {
  const st = MapSync.state;
  const s = MapSync.status();
  if (!MapSync.ondersteund) return `<section class="card"><h2>Gedeelde mappen</h2><p class="notice">Synchroniseren met een gedeelde map kan enkel in Microsoft Edge of Google Chrome op een pc of laptop. Op dit toestel blijft alles lokaal.</p></section>`;
  const rij = (map, info) => {
    const h = st.handles[map];
    return `<div class="map-rij">
      <div><div class="t" style="font-weight:700">${esc(info.titel)}</div>
        <div class="small muted">${h ? `📁 ${esc(h.name)}${st.toegang[map] ? '' : ' · <b>toegang nodig</b>'}` : 'Nog geen map gekozen'} · ${info.collecties.map(c => ({ werkbonnen: 'werkbonnen', onderdelen: 'onderdelen', monteurs: 'monteurs', fotos: "foto's", klanten: 'klanten', machines: 'machines', incidenten: 'tijdlijn', extern: 'externe werkbonnen' }[c])).join(', ')}</div>
        ${st.oud[map] ? `<div class="small" style="margin-top:3px">🔗 Gedeeld met de <b>${esc(OUDE_APPS[st.oud[map]])}</b>: wat je hier wijzigt, gaat ook naar die app, en wat daar wijzigt, komt hier binnen. De eigen bestanden van BOSS Service staan in de submap <i>${esc(DATA_SUBMAP)}</i>.</div>` : ''}</div>
      <div class="acts">${h ? `<button type="button" class="btn small" data-map-kies="${map}">Andere map</button><button type="button" class="btn small danger" data-map-los="${map}">Ontkoppelen</button>` : `<button type="button" class="btn small primary" data-map-kies="${map}">Map kiezen</button>`}</div>
      ${st.fout[map] ? `<div class="fout">⚠ ${esc(st.fout[map])}</div>` : ''}
    </div>`;
  };
  return `<section class="card"><h2>Gedeelde mappen</h2>
    <p class="small muted" style="margin-bottom:6px">Kies voor de werkbonnen en voor de machines elk een eigen map die met OneDrive gesynchroniseerd is (bv. een SharePoint-map met <b>Synchroniseren</b>). Collega's die dezelfde mappen kiezen, zien elkaars werk binnen een minuut. Je mag de bestaande mappen van de <b>Werkbonnen-app</b> (<i>Werkbonnen Boss</i>) en de <b>Shakerregistratie</b> (<i>Shakers en mengers klanten</i>) kiezen: dan werken de apps samen: wat je hier wijzigt, schrijft BOSS Service ook in hun bestanden (in hun eigen formaat), en wat daar wijzigt, komt hier binnen. Bij twee wijzigingen aan hetzelfde wint de laatste.</p>
    ${Object.entries(SYNC_MAPPEN).map(([map, info]) => rij(map, info)).join('')}
    ${Klantinfo.instellingen()}
    ${s.soort !== 'uit' ? `<div class="row" style="margin-top:10px">${MapSync.toegangNodig().length ? '<button type="button" class="btn primary" data-map-toegang>Toegang geven</button>' : '<button type="button" class="btn" data-map-nu>Nu synchroniseren</button>'}<span class="small muted">${esc(st.laatst ? 'Laatst gesynchroniseerd om ' + new Date(st.laatst).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' }) : '')}</span></div>` : ''}
  </section>`;
}

function openMonteurModal(mt) {
  const x = mt ? clone(mt) : { id: uid(), naam: '', prefix: '', actief: true };
  const m = openModal({
    title: mt ? 'Monteur bewerken' : 'Nieuwe monteur',
    body: `<div class="grid two">
      <label class="field full"><span>Naam *</span><input data-naam value="${esc(x.naam)}"></label>
      <label class="field"><span>Voorvoegsel werkbonnummer</span><input data-prefix value="${esc(x.prefix)}" placeholder="bv. JMT"></label>
      <label class="check" style="align-self:end"><input type="checkbox" data-actief ${x.actief !== false ? 'checked' : ''}> Actief</label></div>`,
    foot: `${mt ? '<button type="button" class="btn danger" data-del>Verwijderen</button><span class="spacer"></span>' : ''}<button type="button" class="btn" data-close>Annuleren</button><button type="button" class="btn primary" data-save>Bewaren</button>`,
  });
  $('[data-save]', m.el).addEventListener('click', async () => {
    x.naam = $('[data-naam]', m.el).value.trim();
    if (!x.naam) { toast('Vul een naam in'); return; }
    x.prefix = $('[data-prefix]', m.el).value.trim().toUpperCase() || initialen(x.naam);
    x.actief = $('[data-actief]', m.el).checked;
    await Store.put('monteurs', x);
    await loadCache();
    m.close();
    viewInstellingen();
  });
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!confirm('Monteur verwijderen?')) return; await Store.del('monteurs', x.id); await loadCache(); m.close(); viewInstellingen(); });
}
const initialen = naam => String(naam).split(/\s+/).filter(Boolean).map(w => w[0]).filter(c => /[a-z]/i.test(c)).join('').toUpperCase().slice(0, 3) || 'SV';

// Choose who is working on this device
function openAanmelden(onDone) {
  const actief = App.monteurs.filter(mt => mt.actief !== false);
  const m = openModal({
    title: 'Wie gebruikt dit toestel?',
    body: `${actief.length ? `<div class="list">${actief.map(mt => `<button type="button" class="item" data-naam="${esc(mt.naam)}"><span class="t">${esc(mt.naam)}</span><span class="r">${esc(mt.prefix)}</span></button>`).join('')}</div><p class="small muted">Of typ een nieuwe naam:</p>` : '<p class="muted">Typ je naam. Die komt op de werkbonnen en bij de machineregistraties.</p>'}
      <div class="row"><input class="inp" style="flex:1" data-nieuw placeholder="Voornaam Achternaam"><button type="button" class="btn primary" data-ok>Verder</button></div>`,
  });
  const kies = async naam => {
    naam = naam.trim();
    if (!naam) return;
    if (!App.monteurs.some(mt => norm(mt.naam) === norm(naam))) {
      // Fixed id from the name: signing in on a device that has not read the shared folders yet gives no second record
      await Store.put('monteurs', { id: vasteId('mt', norm(naam)), naam, prefix: initialen(naam), actief: true });
      await loadCache();
    }
    App.settings.mijnNaam = naam;
    await saveSettings();
    drawWho();
    m.close();
    onDone?.();
  };
  $$('[data-naam]', m.el).forEach(b => b.addEventListener('click', () => kies(b.dataset.naam)));
  $('[data-ok]', m.el).addEventListener('click', () => kies($('[data-nieuw]', m.el).value));
  $('[data-nieuw]', m.el).addEventListener('keydown', e => { if (e.key === 'Enter') kies(e.target.value); });
}
function drawWho() { $('#who').textContent = ikBen() ? `👤 ${ikBen()}` : 'Aanmelden'; }

/* =========================================================================
   Opstarten
   ========================================================================= */
async function boot() {
  App.settings = mergeDeep(DEFAULT_SETTINGS, await DB.get('settings', 'app'));
  await loadCache();
  drawWho();
  Klanten.initZoek();
  await MapSync.laad();
  await Klantinfo.laad();
  await Driver.bewaarBestaande();
  await route();
  if (!ikBen()) openAanmelden(() => route());
  await dubbelsOpruimen();
  MapSync.sync().then(() => dubbelsOpruimen()).finally(() => Klantinfo.syncTick());
}

// Customers made twice (from the Excel file before the shared customers were in): merge them into the existing customer
async function dubbelsOpruimen() {
  const n = await Klantinfo.voegDubbelsSamen().catch(e => { console.warn('Dubbele klanten', e); return 0; });
  // Technicians with the same name (e.g. signed in on two devices before they shared data): werkbonnen refer to the
  // name, so the extra records can go; the oldest one stays
  const mts = await DB.getAll('monteurs');
  const perNaam = new Map();
  for (const mt of mts.sort((a, b) => (a._t || 0) - (b._t || 0))) (perNaam.get(norm(mt.naam)) || perNaam.set(norm(mt.naam), []).get(norm(mt.naam))).push(mt);
  const weg = [...perNaam.values()].flatMap(l => l.slice(1));
  if (weg.length) {
    await Store.stilletjes(async () => { for (const mt of weg) await Store.del('monteurs', mt.id); });
    await loadCache();
  }
  if (!n) return;
  toast(`${n} dubbele ${n === 1 ? 'klant' : 'klanten'} samengevoegd`);
  if (!App.wb && !$('#modal-root').children.length && !insightsOpen()) await route();
}

// A page with Dispenser Insights in it (the Dispenser Insights page, or the tab of a customer or machine): drawing it
// again would load the tool again and read every backup anew. It is only drawn when it is opened, or with the tool's
// own "Scan again"; changes that come in meanwhile are kept and shown on the next page.
const insightsOpen = () => !!document.querySelector('#view iframe.insights');

// Changes from colleagues came in through the shared folders: show them, unless the user is busy
MapSync.onChange = async () => {
  await dubbelsOpruimen();
  await loadCache();
  const bezig = App.wb || $('#modal-root').children.length || document.activeElement?.matches('input, textarea, select') || insightsOpen();
  if (bezig) return;
  const y = window.scrollY;
  await route();
  window.scrollTo(0, y);
};

window.addEventListener('hashchange', route);
$('#who').addEventListener('click', () => openAanmelden(() => route()));
$('[data-wissel-monteur]').addEventListener('click', () => { $('.meer').removeAttribute('open'); openAanmelden(() => route()); });
// Close open menus (☰, ⋯) when clicking elsewhere
document.addEventListener('click', e => { for (const d of $$('details.meer[open], details.menu[open]')) if (!d.contains(e.target)) d.removeAttribute('open'); });
$('#sync').addEventListener('click', () => { if (MapSync.toegangNodig().length) MapSync.geefToegang(); else location.hash = '#/instellingen'; });
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
boot().catch(e => { view().innerHTML = `<div class="empty"><strong>De app kon niet starten</strong>${esc(e.message || e)}</div>`; });
