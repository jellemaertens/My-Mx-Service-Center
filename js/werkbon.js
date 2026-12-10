// Werkbonnen: lijst, invullen bij de klant, staat van de machine, handtekening en afronden.

/* ---------- Regels voor export en pro forma ---------- */
// Prestaties (uren, aanrijkost, brandstof, extra kosten) as uniform lines
function prestatieRegels(wb) {
  const t = App.settings.tarieven;
  const rows = [];
  if (parseNum(wb.werkuren)) rows.push({ code: t.codeUren, omschrijving: `Werkuren${wb.interventie ? ' ' + wb.interventie.toLowerCase() : ''}`, aantal: parseNum(wb.werkuren), eenheid: 'u', prijs: parseNum(wb.uurtarief), garantie: !!wb.werkurenGarantie });
  if (wb.aanrijkost.actief) rows.push({ code: t.codeVoorrij, omschrijving: 'Aanrijkost', aantal: 1, eenheid: '', prijs: parseNum(wb.aanrijkost.bedrag), garantie: !!wb.aanrijkost.garantie });
  if (wb.brandstoftoeslag.actief) rows.push({ code: t.codeBrandstof, omschrijving: 'Brandstoftoeslag', aantal: 1, eenheid: '', prijs: parseNum(wb.brandstoftoeslag.bedrag), garantie: false });
  for (const l of wb.extra) if (l.omschrijving || parseNum(l.prijs)) rows.push({ code: '', omschrijving: l.omschrijving, aantal: parseNum(l.aantal), eenheid: '', prijs: parseNum(l.prijs), garantie: false });
  return rows.map(r => ({ ...r, totaal: round2(r.aantal * r.prijs) }));
}
const onderdeelRegels = wb => wb.onderdelen.map(l => ({ code: l.artikelnr, omschrijving: l.omschrijving, aantal: parseNum(l.aantal), eenheid: 'st', prijs: parseNum(l.prijs), garantie: !!l.garantie, totaal: round2(parseNum(l.aantal) * parseNum(l.prijs)) }));

/* =========================================================================
   Lijst
   ========================================================================= */
async function nieuweWerkbon({ klant = null, machine = null } = {}) {
  if (!ikBen()) return openAanmelden(() => nieuweWerkbon({ klant, machine }));
  const start = async (k, m) => {
    // First fetch the newest numbers from the shared folder (max. 5 s), so all devices share one sequence
    await Promise.race([MapSync.sync(), new Promise(r => setTimeout(r, 5000))]);
    const wb = await newWerkbon({ klant: k, machine: m });
    await Store.put('werkbonnen', wb);
    location.hash = `#/werkbon/${wb.id}`;
  };
  if (klant) return start(klant, machine);
  pickKlant(k => { const ms = machinesOf(k.id); start(k, ms.length === 1 ? ms[0] : null); });
}

async function viewWerkbonnen() {
  const u = App.ui;
  // Our own werkbonnen and those of external service partners (js/extern.js), newest first
  await Extern.laad();
  const eigen = await DB.getAll('werkbonnen');
  const alle = [...eigen, ...Extern.alle().map(x => ({ ...x, _extern: true }))].sort((a, b) => String(b.datum + (b.nummer || '')).localeCompare(String(a.datum + (a.nummer || ''))));
  setView(`<div class="wb-pagina" data-wb-pagina>
    <div class="page-head"><h1>Werkbonnen</h1>
      <div class="actions"><button type="button" class="btn" data-csv>Exporteren (CSV)</button><button type="button" class="btn" data-extern title="Werkbon van een externe partner (bv. Eskens): sleep hun mail hierheen of kies ze">＋ Externe werkbon</button><button type="button" class="btn primary" data-new>＋ Nieuwe werkbon</button></div></div>
    <div class="toolbar">
      <input class="search" type="search" placeholder="Zoek op nummer, klant, machine, serienummer, monteur of partner" value="${esc(u.wbQ)}" data-q>
      <select data-filter aria-label="Status">${[['alle', 'Alle'], ['concept', 'Concept'], ['afgerond', 'Afgerond'], ['extern', 'Extern (partner)']].map(([v, l]) => `<option value="${v}" ${u.wbFilter === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div>
    ${Extern.sleepKader()}
    <p class="count" data-count></p>
    <div class="list" data-list></div></div>`);
  const zichtbaar = () => {
    const q = norm(u.wbQ.trim());
    return alle.filter(w => (u.wbFilter === 'alle' || (w._extern ? u.wbFilter === 'extern' : w.status === u.wbFilter))
      && (!q || q.split(/\s+/).every(x => norm(w._extern ? [w.nummer, w.order, w.partner, klantById(w.klantId)?.naam, w.po, w.factuur?.nummer].join(' ')
        : [w.nummer, w.klant?.naam, w.klant?.nummer, w.monteur, w.interventie, w.machine?.merk, w.machine?.type, w.machine?.serienummer].join(' ')).includes(x))));
  };
  const draw = () => {
    const list = zichtbaar();
    $('[data-count]').textContent = `${list.length} van ${alle.length} werkbonnen${Extern.alle().length ? ` (waarvan ${Extern.alle().length} extern)` : ''}`;
    $('[data-list]').innerHTML = list.map(w => w._extern ? Extern.item(w) : wbItem(w)).join('') || '<div class="empty">Geen werkbonnen gevonden.</div>';
  };
  $('[data-extern]').addEventListener('click', () => Extern.kies());
  Extern.dropZone($('[data-wb-pagina]'));
  draw();
  let t;
  $('[data-q]').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { u.wbQ = e.target.value; draw(); }, 120); });
  $('[data-filter]').addEventListener('change', e => { u.wbFilter = e.target.value; draw(); });
  $('[data-new]').addEventListener('click', () => nieuweWerkbon());
  $('[data-csv]').addEventListener('click', () => exportWerkbonnenCsv(zichtbaar().filter(w => !w._extern)));
}

// One line per article / prestatie, ready for invoicing
function exportWerkbonnenCsv(list) {
  const rows = [['Werkbon', 'Datum', 'Status', 'Monteur', 'Klantnummer', 'Klant', 'Interventie', 'Referentie', 'Soort machine', 'Machine', 'Serienummer', 'Code', 'Omschrijving', 'Aantal', 'Eenheidsprijs', 'Totaal', '100% korting']];
  for (const w of list) {
    const base = [w.nummer, fmtDate(w.datum), w.status, w.monteur, w.klant?.nummer, w.klant?.naam, w.interventie, w.referentie,
      w.machine ? SOORTEN[soortVan(w.machine)] : '', w.machine ? machineTitel(w.machine) : '', w.machine?.serienummer];
    for (const r of [...prestatieRegels(w), ...onderdeelRegels(w)]) rows.push([...base, r.code, r.omschrijving, csvNum(r.aantal), csvNum(r.prijs), csvNum(r.totaal), r.garantie ? 'ja' : '']);
  }
  download(`werkbonnen-${today()}.csv`, toCsv(rows), 'text/csv');
}

/* =========================================================================
   Werkbon invullen
   ========================================================================= */
let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  const el = $('#saved'); if (el) el.textContent = 'Bewaren…';
  saveTimer = setTimeout(saveNow, 500);
}
async function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  const wb = App.wb;
  if (!wb) return;
  wb.gewijzigd = new Date().toISOString();
  await Store.put('werkbonnen', wb);
  const el = $('#saved'); if (el) el.textContent = `Bewaard ${nowTime()}`;
}
async function flushSave() { if (saveTimer) await saveNow(); }

async function viewWerkbon(id) {
  const wb = await DB.get('werkbonnen', id);
  if (!wb) { setView('<div class="empty">Werkbon niet gevonden. <a href="#/werkbonnen">Terug</a></div>'); return; }
  wb.inspectie ??= {};
  App.wb = wb;
  renderWerkbon();
}

const sec = (id, title, step, inner) => `<section class="card" data-sec="${id}"><h2>${title}${step ? `<span class="step">Stap ${step}</span>` : ''}</h2>${inner}</section>`;

function renderWerkbon() {
  const wb = App.wb;
  const locked = wb.status === 'afgerond';
  setView(`<div id="wb">
    <div class="page-head">
      <div><a href="${wb.klantId && klantById(wb.klantId) ? `#/klant/${esc(wb.klantId)}/werkbonnen` : '#/werkbonnen'}" class="crumb">← ${esc(wb.klantId && klantById(wb.klantId) ? klantById(wb.klantId).naam : 'Werkbonnen')}</a><h1>Werkbon ${esc(wb.nummer)}</h1><div class="muted small">Aangemaakt ${esc(fmtDateTime(wb.aangemaakt))}${wb.monteur ? ' · ' + esc(wb.monteur) : ''}</div></div>
      <div class="actions"><button type="button" class="btn small" data-action="duplicate">Dupliceren</button><button type="button" class="btn small danger" data-action="delete">Verwijderen</button></div>
    </div>
    ${locked ? `<div class="locked"><span>✓ Deze werkbon is afgerond${wb.handtekening ? ` en ondertekend door <b>${esc(wb.handtekening.naam)}</b>` : ''}. Hij kan niet meer gewijzigd worden.</span><button type="button" class="btn small" data-action="reopen">Heropenen</button></div>` : ''}
    <fieldset id="wb-form" ${locked ? 'disabled' : ''} style="border:0;padding:0;margin:0;min-width:0">
      ${secKlant()}${secBezoek()}${secInspectie()}${secWerk()}
      <section class="card" data-sec="fotos"><h2>Foto's<span class="step">Stap 5</span></h2><div data-fotos-in><p class="muted">Laden…</p></div></section>
      ${secOnderdelen()}${secKosten()}
    </fieldset>
    ${secHandtekening()}
    <div class="status-bar"><div class="inner">
      <span class="badge ${esc(wb.status)}">${locked ? (wb.handtekening ? 'Ondertekend' : 'Afgerond') : 'Concept'}</span>
      <span class="small muted hide-sm" id="saved"></span><span class="spacer"></span>
      <button type="button" class="btn" data-action="proforma">Pro forma</button>
      <button type="button" class="btn primary" data-action="print">Werkbon<span class="hide-sm">&nbsp;afdrukken</span>&nbsp;(PDF)</button>
    </div></div></div>`);
  bindWerkbon();
  tekenFotos();
}

function secKlant() {
  const wb = App.wb;
  let html;
  if (wb.klant) {
    html = `<div class="picked"><div><div class="who-k">${esc(wb.klant.naam)}${wb.klant.nummer ? ` <span class="muted small">#${esc(wb.klant.nummer)}</span>` : ''}</div>
      <div class="addr">${esc(klantAdres(wb.klant))}</div>
      ${wb.klant.contact || wb.klant.telefoon ? `<div class="addr">${esc([wb.klant.contact, wb.klant.telefoon, wb.klant.email].filter(Boolean).join(' · '))}</div>` : ''}</div>
      <button type="button" class="btn small" data-action="pick-klant">Wijzig</button></div>`;
    const ms = wb.klantId ? machinesOf(wb.klantId) : [];
    const known = ms.some(m => m.id === wb.machineId);
    html += `<label class="field" style="margin-top:12px"><span>Machine</span><select data-machine>
      <option value="">— Geen machine —</option>
      ${ms.map(m => `<option value="${esc(m.id)}" ${m.id === wb.machineId ? 'selected' : ''}>${esc(machineLabel(m))}</option>`).join('')}
      ${wb.machine && !known ? `<option value="__snap" selected>${esc(machineLabel(wb.machine))} (niet meer in de lijst)</option>` : ''}
      <option value="__new">＋ Nieuwe machine registreren…</option></select></label>`;
  } else html = '<button type="button" class="btn primary" data-action="pick-klant" style="width:100%">Kies klant</button>';
  return sec('klant', 'Klant & machine', '1', html);
}

function secBezoek() {
  const wb = App.wb;
  const monteurs = App.monteurs.filter(m => m.actief !== false).map(m => m.naam);
  const opts = (list, cur) => `<option value="">—</option>` + (cur && !list.includes(cur) ? [cur, ...list] : list).map(v => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
  return sec('bezoek', 'Bezoek', '2', `<div class="grid">
    <label class="field"><span>Datum</span><input type="date" data-f="datum" value="${esc(wb.datum)}"></label>
    <label class="field"><span>Starttijd</span><input type="time" data-f="starttijd" value="${esc(wb.starttijd)}"></label>
    <label class="field"><span>Eindtijd</span><input type="time" data-f="eindtijd" value="${esc(wb.eindtijd)}"></label>
    <label class="field"><span>Monteur</span><select data-f="monteur">${opts(monteurs, wb.monteur)}</select></label>
    <label class="field"><span>Type interventie</span><select data-f="interventie">${opts(App.settings.interventietypes, wb.interventie)}</select></label>
    <label class="field"><span>Referentie klant / PO</span><input data-f="referentie" value="${esc(wb.referentie)}"></label></div>`);
}

// The link between both former apps: record the machine's condition during the visit
function secInspectie() {
  const wb = App.wb;
  const m = machineById(wb.machineId);
  if (!m) return sec('inspectie', 'Staat van de machine', '3', `<p class="muted" style="margin:0">${wb.klant ? 'Kies hierboven een machine om haar staat te registreren.' : 'Kies eerst een klant en machine.'}</p>`);
  const s = soortVan(m);
  const huidig = [...STAAT_VELDEN[s].map(([v]) => m[v] ? `${KORT[v]} ${STAAT_LABEL[m[v]].toLowerCase()}` : ''), heeftCycli(s) && Number.isFinite(m.cycli) ? `cycli ${fmtNum(m.cycli)}` : ''].filter(Boolean).join(' · ');
  const locked = wb.status === 'afgerond';
  return sec('inspectie', `Staat van de machine`, '3', `
    <p class="insp-note">${esc(SOORTEN[s])} <b>${esc(machineTitel(m))}</b>${m.serienummer ? ' · SN ' + esc(m.serienummer) : ''}.
      ${huidig ? `Laatst geregistreerd: ${esc(huidig)}${m.gewijzigd ? ` (${esc(fmtDate(m.gewijzigd))})` : ''}.` : 'Nog geen staat geregistreerd.'}
      ${locked ? '' : 'Wat je hier aanduidt, wordt bij het afronden in de machinedatabase bewaard.'}</p>
    <div class="insp-grid">
      ${STAAT_VELDEN[s].map(([v, l]) => `<fieldset class="seg"><legend>${l}</legend>${segHTML('insp-' + v, wb.inspectie[v], `data-insp="${v}"`)}</fieldset>`).join('')}
      ${heeftCycli(s) ? `<label class="field" style="max-width:260px"><span>Aantal cycli (stand van de teller)</span><input inputmode="numeric" data-insp-cycli value="${esc(wb.inspectie.cycli ?? '')}" placeholder="${esc(Number.isFinite(m.cycli) ? 'vorige: ' + m.cycli : '')}"></label>` : ''}
    </div>
    ${Driver.werkbonBlok(m, locked)}`);
}

function secWerk() {
  const wb = App.wb;
  // Incidents / to-do's this werkbon belongs to (linked on the timeline)
  const inc = Tijdlijn.vanWerkbon(wb.id);
  const incHtml = inc.length ? `<div class="wb-incident full">${inc.map(i => {
    const a = i.todo ? Tijdlijn.ACTIE[i.todo.actie] || Tijdlijn.ACTIE.andere : null;
    return `<div>📋 Hoort bij ${i.todo ? 'to-do' : 'incident'} van ${esc(fmtDate(i.datum))}: <b>${esc(i.titel)}</b>${a ? ` · ${a.icoon} ${esc(a.label)}${i.todo.wat ? ': ' + esc(i.todo.wat) : ''}` : ''}
      <a class="link" href="#/klant/${esc(i.klantId)}/tijdlijn">Tijdlijn</a></div>`;
  }).join('')}${inc.some(i => i.todo && !i.todo.klaar) ? `<div class="small muted">${wb.status === 'afgerond' ? 'De to-do is afgehandeld met deze werkbon.' : 'Rond je deze werkbon af, dan is de to-do vanzelf afgehandeld.'}</div>` : ''}</div>` : '';
  return sec('werk', 'Uitgevoerde werken', '4', `<div class="grid two">${incHtml}
    <label class="field full"><span>Melding / aanleiding</span><input data-f="melding" value="${esc(wb.melding)}" placeholder="Wat meldde de klant?"></label>
    <label class="field full"><span>Bevindingen</span><textarea data-f="bevindingen" rows="3" placeholder="Wat heb je vastgesteld?">${esc(wb.bevindingen)}</textarea></label>
    <label class="field full"><span>Uitgevoerde werkzaamheden *</span><textarea data-f="werkzaamheden" rows="5" placeholder="Beschrijf de uitgevoerde werken">${esc(wb.werkzaamheden)}</textarea></label></div>
    ${App.settings.snelteksten.length ? `<div class="row" style="margin-top:10px"><span class="label">Snel toevoegen:</span>${App.settings.snelteksten.map(t => `<button type="button" class="btn small" data-action="quick-text" data-text="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}`);
}

async function tekenFotos() {
  const wb = App.wb;
  const box = $('[data-fotos-in]');
  if (!box) return;
  const fotos = await Fotos.van(wb.id);
  if (App.wb !== wb) return;
  box.innerHTML = Fotos.grid(fotos, { editable: wb.status !== 'afgerond' }) + '<p class="small muted" style="margin-top:8px">Foto\'s komen op een aparte pagina van de werkbon-PDF.</p>';
  const fresh = box.cloneNode(true); box.replaceWith(fresh); // drop old listeners
  Fotos.bind(fresh, { ouderType: 'werkbon', ouderId: wb.id, fotos, titel: `Werkbon ${wb.nummer}`, onChange: tekenFotos });
}

const garantieCheck = (path, checked) => `<label><input type="checkbox" data-f="${path}" ${checked ? 'checked' : ''}> 100% korting</label>`;
const vrijePrijs = (path, prijs) => `<label>Prijs/st (pro forma) <input data-f="${path}" data-t="num" inputmode="decimal" value="${esc(numVal(prijs))}"></label>`;

function secOnderdelen() {
  const wb = App.wb;
  const rows = wb.onderdelen.map((l, i) => `<tr>
    <td><input data-f="onderdelen.${i}.omschrijving" value="${esc(l.omschrijving)}" aria-label="Omschrijving">
      ${l.artikelnr ? `<div class="code">${esc(l.artikelnr)}</div>` : ''}
      <div class="mini">${l.artikelnr ? '' : vrijePrijs(`onderdelen.${i}.prijs`, l.prijs)}${garantieCheck(`onderdelen.${i}.garantie`, l.garantie)}</div></td>
    <td class="w-qty"><input inputmode="decimal" data-f="onderdelen.${i}.aantal" data-t="num" value="${esc(numVal(l.aantal))}" aria-label="Aantal"></td>
    <td class="w-del"><button type="button" class="btn icon ghost" data-action="del-line" data-list="onderdelen" data-i="${i}" aria-label="Regel verwijderen">✕</button></td></tr>`).join('');
  return sec('onderdelen', 'Gebruikte onderdelen', '6', `
    ${wb.onderdelen.length ? `<table class="lines"><thead><tr><th>Omschrijving</th><th>Aantal</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted" style="margin:0">Nog geen onderdelen toegevoegd.</p>'}
    <div class="row" style="margin-top:12px"><button type="button" class="btn primary" data-action="pick-part">＋ Onderdeel uit lijst</button><button type="button" class="btn" data-action="add-free-part">＋ Vrije regel</button></div>`);
}

// Like the original werkbon: no prices on screen; amounts only on the pro forma
function secKosten() {
  const wb = App.wb;
  const auto = !wb.werkurenHandmatig && wb.eindtijd ? '<span class="small muted">berekend uit start- en eindtijd</span>' : '';
  const extra = wb.extra.map((l, i) => `<div class="cost-row">
    <div class="lbl"><input data-f="extra.${i}.omschrijving" value="${esc(l.omschrijving)}" placeholder="Omschrijving"><div class="mini">${vrijePrijs(`extra.${i}.prijs`, l.prijs)}</div></div>
    <label class="field"><span>Aantal</span><input inputmode="decimal" data-f="extra.${i}.aantal" data-t="num" value="${esc(numVal(l.aantal))}"></label>
    <button type="button" class="btn icon ghost" data-action="del-line" data-list="extra" data-i="${i}" aria-label="Regel verwijderen">✕</button></div>`).join('');
  return sec('kosten', 'Werkuren & kosten', '7', `
    <div class="cost-row"><div class="lbl"><b>Werkuren</b> ${auto}<div class="mini">${garantieCheck('werkurenGarantie', wb.werkurenGarantie)}</div></div>
      <label class="field"><span>Uren</span><input inputmode="decimal" data-f="werkuren" data-t="num" value="${esc(numVal(wb.werkuren))}"></label><span></span></div>
    <div class="cost-row"><div class="lbl"><label class="check"><input type="checkbox" data-f="aanrijkost.actief" ${wb.aanrijkost.actief ? 'checked' : ''}> <b>Aanrijkost</b></label><div class="mini">${garantieCheck('aanrijkost.garantie', wb.aanrijkost.garantie)}</div></div><span></span><span></span></div>
    <div class="cost-row"><label class="check lbl"><input type="checkbox" data-f="brandstoftoeslag.actief" ${wb.brandstoftoeslag.actief ? 'checked' : ''}> <b>Brandstoftoeslag</b></label><span></span><span></span></div>
    ${extra}
    <div class="row" style="margin-top:12px"><button type="button" class="btn" data-action="add-extra">＋ Extra kost</button></div>`);
}

function secHandtekening() {
  const wb = App.wb;
  let inner;
  if (wb.handtekening) inner = `<div class="sig-preview"><img src="${wb.handtekening.beeld}" alt="Handtekening van ${esc(wb.handtekening.naam)}"><div style="margin-top:8px"><b>${esc(wb.handtekening.naam)}</b> <span class="muted small">— ondertekend op ${esc(fmtDateTime(wb.handtekening.datum))}</span></div></div>`;
  else if (wb.status === 'afgerond') inner = `<div class="sig-preview">Niet ondertekend: <b>${esc(wb.nietOndertekend)}</b> <span class="muted small">(${esc(fmtDateTime(wb.afgerondOp))})</span></div>`;
  else inner = `<p class="muted" style="margin-bottom:12px">Laat de klant de werkbon nakijken en ondertekenen. Bij het afronden wordt de staat van de machine (stap 3) bijgewerkt in de machinedatabase.</p>
    <div class="row"><button type="button" class="btn success" data-action="sign" style="flex:1;min-width:220px">✍ Laat klant ondertekenen</button><button type="button" class="btn" data-action="finish-unsigned">Afronden zonder handtekening</button></div>`;
  return sec('handtekening', 'Akkoord klant', '8', inner);
}

function refreshSection(id) {
  const fns = { klant: secKlant, bezoek: secBezoek, inspectie: secInspectie, werk: secWerk, onderdelen: secOnderdelen, kosten: secKosten, handtekening: secHandtekening };
  const el = $(`[data-sec="${id}"]`);
  if (el) el.outerHTML = fns[id]();
}

function bindWerkbon() {
  const root = $('#wb');
  const wb = App.wb;
  root.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.inspCycli !== undefined) {
      const v = el.value.trim();
      wb.inspectie.cycli = v === '' ? undefined : Math.max(0, Math.round(parseNum(v)));
      return scheduleSave();
    }
    const path = el.dataset.f;
    if (!path || el.type === 'checkbox') return;
    setPath(wb, path, el.value);
    if (path === 'werkuren') wb.werkurenHandmatig = el.value.trim() !== '';
    if ((path === 'starttijd' || path === 'eindtijd') && !wb.werkurenHandmatig) {
      const h = hoursBetween(wb.starttijd, wb.eindtijd);
      if (h !== null) { wb.werkuren = h; const inp = $('[data-f="werkuren"]', root); if (inp) inp.value = numVal(h); }
    }
    scheduleSave();
  });
  root.addEventListener('change', async e => {
    const el = e.target;
    if (el.dataset.insp) { wb.inspectie[el.dataset.insp] = el.value; return scheduleSave(); }
    if (el.matches('[data-machine]')) return onMachineChange(el);
    if (el.dataset.f && el.type === 'checkbox') { setPath(wb, el.dataset.f, el.checked); scheduleSave(); }
    if (el.dataset.f && el.dataset.t === 'num') { setPath(wb, el.dataset.f, parseNum(el.value)); scheduleSave(); }
    if (el.dataset.f === 'monteur') scheduleSave();
  });
  root.addEventListener('click', async e => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    const a = b.dataset.action;
    if (a === 'pick-klant') return pickKlant(k => {
      wb.klantId = k.id; wb.klant = snapKlant(k);
      const ms = machinesOf(k.id);
      wb.machineId = ms.length === 1 ? ms[0].id : null; wb.machine = ms.length === 1 ? snapMachine(ms[0]) : null;
      wb.inspectie = {};
      refreshSection('klant'); refreshSection('inspectie'); scheduleSave();
    });
    if (a === 'quick-text') {
      const ta = $('[data-f="werkzaamheden"]', root);
      wb.werkzaamheden = (wb.werkzaamheden ? wb.werkzaamheden.replace(/\s*$/, '') + '\n' : '') + b.dataset.text;
      ta.value = wb.werkzaamheden;
      return scheduleSave();
    }
    if (a === 'pick-part') return openPicker({
      title: 'Kies een onderdeel', items: App.onderdelen, haystack: p => p.artikelnr + ' ' + p.omschrijving,
      render: p => `<span><span class="t">${esc(p.omschrijving)}</span><br><span class="s">${esc(p.artikelnr)}</span></span>`,
      onPick: p => {
        const bestaand = wb.onderdelen.find(l => l.artikelnr && l.artikelnr === p.artikelnr);
        if (bestaand) bestaand.aantal = parseNum(bestaand.aantal) + 1;
        else wb.onderdelen.push({ artikelnr: p.artikelnr, omschrijving: p.omschrijving, aantal: 1, prijs: parseNum(p.prijs), garantie: false });
        refreshSection('onderdelen'); scheduleSave();
      },
    });
    if (a === 'add-free-part') { wb.onderdelen.push({ artikelnr: '', omschrijving: '', aantal: 1, prijs: 0, garantie: false }); refreshSection('onderdelen'); scheduleSave(); return $$('[data-sec="onderdelen"] tbody tr').pop()?.querySelector('input')?.focus(); }
    if (a === 'add-extra') { wb.extra.push({ omschrijving: '', aantal: 1, prijs: 0 }); refreshSection('kosten'); scheduleSave(); return; }
    if (a === 'del-line') { wb[b.dataset.list].splice(+b.dataset.i, 1); refreshSection(b.dataset.list === 'extra' ? 'kosten' : 'onderdelen'); return scheduleSave(); }
    if (a === 'driver-bevindingen') {
      const d = Driver.vanMachine(machineById(wb.machineId));
      if (!d) return;
      const tekst = Driver.bevindingenTekst(d);
      if (!wb.bevindingen.includes(tekst)) wb.bevindingen = (wb.bevindingen ? wb.bevindingen.replace(/\s*$/, '') + '\n\n' : '') + tekst;
      refreshSection('werk'); scheduleSave(); toast('In bevindingen gezet');
      return;
    }
    if (a === 'sign') return openSignModal();
    if (a === 'finish-unsigned') return openUnsignedModal();
    if (a === 'reopen') {
      if (!confirm('Werkbon heropenen? De handtekening vervalt en de bijgewerkte staat van de machine wordt teruggezet.')) return;
      await undoInspectie(wb);
      Object.assign(wb, { status: 'concept', handtekening: null, nietOndertekend: '', afgerondOp: null });
      await saveNow(); return renderWerkbon();
    }
    if (a === 'print') { await saveNow(); return Print.werkbon(wb, await Fotos.van(wb.id)); }
    if (a === 'proforma') { await saveNow(); return Print.proforma(wb); }
    if (a === 'duplicate') {
      await saveNow();
      const nw = await newWerkbon({ klant: klantById(wb.klantId), machine: machineById(wb.machineId) });
      if (!nw.klant && wb.klant) nw.klant = clone(wb.klant);
      Object.assign(nw, { interventie: wb.interventie, melding: wb.melding, werkzaamheden: wb.werkzaamheden, onderdelen: clone(wb.onderdelen) });
      await Store.put('werkbonnen', nw);
      toast(`Kopie ${nw.nummer} gemaakt`);
      location.hash = `#/werkbon/${nw.id}`;
      return;
    }
    if (a === 'delete') {
      if (!confirm(`Werkbon ${wb.nummer} en zijn foto's verwijderen?`)) return;
      clearTimeout(saveTimer); saveTimer = null;
      await undoInspectie(wb);
      await Fotos.wisVan(wb.id);
      await Store.del('werkbonnen', wb.id);
      App.wb = null;
      toast('Werkbon verwijderd');
      location.hash = '#/werkbonnen';
    }
  });
}

function onMachineChange(select) {
  const wb = App.wb;
  const v = select.value;
  if (v === '__new') {
    select.value = wb.machineId || '';
    return openMachineModal(wb.klantId, null, mc => { wb.machineId = mc.id; wb.machine = snapMachine(mc); wb.inspectie = {}; refreshSection('klant'); refreshSection('inspectie'); scheduleSave(); });
  }
  if (v === '__snap') return;
  const m = machineById(v);
  wb.machineId = m?.id || null;
  wb.machine = m ? snapMachine(m) : null;
  wb.inspectie = {};
  refreshSection('inspectie');
  scheduleSave();
}

/* ---------- Afronden ---------- */
function validateForSigning(wb) {
  const fouten = [];
  if (!wb.klant) fouten.push('Kies een klant (stap 1).');
  if (!wb.werkzaamheden.trim()) fouten.push('Beschrijf de uitgevoerde werkzaamheden (stap 4).');
  if (fouten.length) { toast(fouten[0]); return false; }
  if (!wb.eindtijd) {
    wb.eindtijd = nowTime();
    if (!wb.werkurenHandmatig) wb.werkuren = hoursBetween(wb.starttijd, wb.eindtijd) ?? wb.werkuren;
  }
  return true;
}

async function afronden(wb, extra) {
  Object.assign(wb, extra, { status: 'afgerond', afgerondOp: new Date().toISOString() });
  await applyInspectie(wb);
  await saveNow();
  renderWerkbon();
  toast(`Werkbon ${wb.nummer} afgerond`);
}

// Writes the condition recorded on the werkbon onto the machine, with a history line
async function applyInspectie(wb) {
  const m = machineById(wb.machineId);
  if (!m) return;
  const waarden = {};
  for (const [v] of veldenVan(m)) if (wb.inspectie[v]) waarden[v] = wb.inspectie[v];
  if (heeftCycli(soortVan(m)) && Number.isFinite(wb.inspectie.cycli)) waarden.cycli = wb.inspectie.cycli;
  zetStaat(m, waarden, { bron: 'werkbon', werkbonId: wb.id, nummer: wb.nummer, samenvatting: [wb.interventie, (wb.werkzaamheden || '').split('\n')[0]].filter(Boolean).join(' · ') });
  m.gewijzigd = new Date().toISOString();
  m.gewijzigdDoor = wb.monteur || ikBen();
  await Store.put('machines', m);
  await loadCache();
}

// Reopening or deleting: remove the history line; restore the previous values if nothing changed since
async function undoInspectie(wb) {
  const m = machineById(wb.machineId);
  const i = m?.log?.findIndex(l => l.werkbonId === wb.id) ?? -1;
  if (i < 0) return;
  const l = m.log[i];
  if (i === m.log.length - 1) for (const [k, v] of Object.entries(l.waarden || {})) if (m[k] === v) m[k] = l.vorig?.[k] ?? null;
  m.log.splice(i, 1);
  await Store.put('machines', m);
  await loadCache();
}

function openSignModal() {
  const wb = App.wb;
  if (!validateForSigning(wb)) return;
  const m = openModal({
    title: `Werkbon ${wb.nummer} ondertekenen`, wide: true,
    body: `<div class="picked"><div><div class="who-k">${esc(wb.klant.naam)}</div>
        <div class="addr">${esc([fmtDate(wb.datum), `${wb.starttijd}–${wb.eindtijd}`, `${fmtNum(parseNum(wb.werkuren))} u`, wb.machine && machineTitel(wb.machine), `${wb.onderdelen.length} onderdeel/onderdelen`].filter(Boolean).join(' · '))}</div>
        <div class="addr" style="margin-top:6px">${esc(wb.werkzaamheden)}</div></div></div>
      <p class="small muted">${esc(App.settings.voorwaarden)}</p>
      <label class="field"><span>Naam van de klant *</span><input data-naam value="${esc(wb.klant.contact || '')}" autocomplete="off"></label>
      <div><canvas class="sig-pad" data-pad aria-label="Handtekeningveld"></canvas>
      <div class="row" style="margin-top:6px"><span class="small muted">Teken met vinger, pen of muis.</span><span class="spacer"></span><button type="button" class="btn small" data-clear>Wissen</button></div></div>`,
    foot: '<button type="button" class="btn" data-close>Annuleren</button><button type="button" class="btn success" data-ok disabled>Ondertekenen en afronden</button>',
    onClose: () => pad.destroy(),
  });
  const pad = new SignaturePad($('[data-pad]', m.el));
  const ok = $('[data-ok]', m.el);
  const check = () => { ok.disabled = pad.isEmpty() || !$('[data-naam]', m.el).value.trim(); };
  pad.onChange = check;
  $('[data-naam]', m.el).addEventListener('input', check);
  $('[data-clear]', m.el).addEventListener('click', () => pad.clear());
  ok.addEventListener('click', async () => {
    const beeld = pad.toDataURL();
    if (!beeld) return;
    const naam = $('[data-naam]', m.el).value.trim();
    m.close();
    await afronden(wb, { handtekening: { naam, beeld, datum: new Date().toISOString() }, nietOndertekend: '' });
  });
}

function openUnsignedModal() {
  const wb = App.wb;
  if (!validateForSigning(wb)) return;
  const redenen = ['Klant niet aanwezig', 'Klant wenst niet te tekenen', 'Interventie op afstand', 'Andere'];
  const m = openModal({
    title: 'Afronden zonder handtekening',
    body: `<fieldset class="seg"><legend>Reden</legend><div class="grid">${redenen.map((r, i) => `<label class="check"><input type="radio" name="reden" value="${esc(r)}" ${i === 0 ? 'checked' : ''}> ${esc(r)}</label>`).join('')}</div></fieldset>
      <label class="field"><span>Toelichting (optioneel)</span><input data-toel></label>`,
    foot: '<button type="button" class="btn" data-close>Annuleren</button><button type="button" class="btn primary" data-ok>Afronden</button>',
  });
  $('[data-ok]', m.el).addEventListener('click', async () => {
    const r = $('input[name=reden]:checked', m.el).value;
    const toel = $('[data-toel]', m.el).value.trim();
    m.close();
    await afronden(wb, { handtekening: null, nietOndertekend: [r, toel].filter(Boolean).join(': ') });
  });
}
