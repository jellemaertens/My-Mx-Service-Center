// Afdrukbare A4-documenten in BOSS-huisstijl: werkbon, pro forma en machinefiche.
// Kies in het printvenster "Opslaan als PDF" om een PDF te bewaren of te mailen.
const Print = (() => {
  const LOGO_WIT = 'assets/boss-logo-wit.png';

  const CSS = `
    .p, .p * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .p { font: 9.5pt/1.35 "Mona Sans", Arial, Helvetica, sans-serif; font-feature-settings: "ss03"; color: #000; }
    .p table { border-collapse: separate; border-spacing: 0; }
    .p-head { display: flex; justify-content: space-between; align-items: center; gap: 8mm; padding: 4.5mm 6mm; border-radius: 1mm; background: #0D3932; color: #fff; }
    .p-logo { height: 13mm; width: auto; display: block; }
    .p-titleblock { text-align: right; }
    .p-title { font-size: 21pt; font-weight: 700; line-height: 1; }
    .p-nr { font-size: 12pt; font-weight: 700; color: #A1D377; margin-top: 2mm; }
    .p-sub { font-size: 8.5pt; margin-top: 1mm; opacity: .85; }
    .p-cards { display: grid; grid-template-columns: 1.15fr 1fr 1fr; gap: 3mm; margin-top: 3mm; }
    .p-cards.two { grid-template-columns: 1fr 1fr; }
    .p-card { background: #E2E7DC; border-radius: 1mm; padding: 2.5mm 3.5mm; break-inside: avoid; }
    .p-cap { font: 700 8pt/1.2 "Mona Sans", Arial, sans-serif; font-stretch: 87.5%; text-transform: uppercase; letter-spacing: .04em; color: #226E55; margin-bottom: 1.5mm; }
    .p-card th { text-align: left; font-weight: 700; padding: .4mm 2.5mm .4mm 0; white-space: nowrap; vertical-align: top; width: 1%; }
    .p-card td { padding: .4mm 0; vertical-align: top; }
    .p-name { font-weight: 700; font-size: 10.5pt; color: #0D3932; }
    .p-cause { background: #226E55; color: #fff; border-radius: 1mm; padding: 2.2mm 3.5mm; margin-top: 3mm; display: flex; gap: 6mm; align-items: baseline; }
    .p-cause .p-cap { color: #A1D377; margin: 0; }
    .p-sec { margin-top: 3mm; break-inside: avoid; }
    .p-sec-h { background: #E2E7DC; color: #0D3932; border-radius: 1mm; padding: 1.3mm 3.5mm; font-weight: 700; font-size: 10.5pt; }
    .p-sec-b { padding: 1.5mm 3.5mm 0; }
    .p-table { width: 100%; margin-top: 3mm; }
    .p-table th { background: #0D3932; color: #fff; text-align: left; padding: 1.6mm 3mm; font: 700 8pt/1.3 "Mona Sans", Arial, sans-serif; text-transform: uppercase; letter-spacing: .04em; }
    .p-table th:first-child { border-radius: 1mm 0 0 1mm; } .p-table th:last-child { border-radius: 0 1mm 1mm 0; }
    .p-table td { padding: 1.2mm 3mm; vertical-align: top; }
    .p-table tbody tr:nth-child(even) td { background: #EFF2EC; }
    .p-table tr { break-inside: avoid; }
    .p-table .r { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .p-table .code { color: #226E55; font-weight: 700; white-space: nowrap; }
    .p-tag { display: inline-block; margin-left: 2mm; padding: .2mm 1.6mm; border-radius: 1mm; background: #A1D377; color: #0D3932; font-weight: 700; font-size: 7.5pt; text-transform: uppercase; }
    .p-staat { display: inline-flex; align-items: center; gap: 1.5mm; font-weight: 700; }
    .p-dot { width: 2.6mm; height: 2.6mm; border-radius: 50%; display: inline-block; }
    .p-totals { margin: 3mm 0 0 auto; width: 76mm; break-inside: avoid; font-variant-numeric: tabular-nums; }
    .p-totals td { padding: 1.3mm 3mm; background: #E2E7DC; }
    .p-totals td:last-child { text-align: right; white-space: nowrap; }
    .p-totals .garantie td { color: #226E55; font-weight: 700; }
    .p-totals .g td { background: #0D3932; color: #fff; font-weight: 700; font-size: 11pt; padding: 2.4mm 3mm; }
    .p-totals .g td:last-child { color: #A1D377; }
    .p-bottom { break-inside: avoid; margin-top: 4mm; display: grid; grid-template-columns: 1fr 1.4fr; gap: 3mm; }
    .p-sigbox { background: #fff; border-radius: 1mm; height: 22mm; display: flex; align-items: center; justify-content: center; margin-top: 1mm; }
    .p-sigbox img { max-height: 20mm; max-width: 95%; display: block; }
    .p-unsigned { font-weight: 700; color: #0D3932; text-align: center; }
    .p-terms { font-size: 7.5pt; line-height: 1.35; color: #4F5E58; margin-top: 3mm; }
    .p-pf { background: #F7CC9D; color: #69372B; border-radius: 1mm; padding: 2.4mm 3.5mm; margin-top: 3mm; font-weight: 700; }
    .p-pf span { font-weight: 400; }
    .p-fotos-kop { break-before: page; margin-top: 0; }
    .p-foto-rij { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; margin-top: 3mm; break-inside: avoid; }
    .p-foto { margin: 0; background: #E2E7DC; border-radius: 1mm; padding: 2mm; }
    .p-foto-kader { height: 64mm; display: flex; align-items: center; justify-content: center; background: #fff; border-radius: 1mm; overflow: hidden; }
    .p-foto img { max-width: 100%; max-height: 64mm; display: block; }
    .p-footer { margin-top: 5mm; background: #0D3932; color: #fff; border-radius: 1mm; padding: 2.2mm 4mm; font-size: 7.5pt; text-align: center; break-inside: avoid; }
  `;
  const KLEUR = { goed: '#226E55', redelijk: '#86BB57', matig: '#DC8B7A', slecht: '#B74433' };
  const staat = v => v ? `<span class="p-staat"><span class="p-dot" style="background:${KLEUR[v] || '#999'}"></span>${esc(STAAT_LABEL[v] || v)}</span>` : '–';
  const lines = t => esc(t).replace(/\n/g, '<br>');
  const row = (l, v) => v ? `<tr><th>${l}</th><td>${v}</td></tr>` : '';
  const adres = k => esc(klantAdres(k)).replace(/\n/g, '<br>');

  function footer(b) {
    return [b.naam, [b.adres, [b.postcode, b.gemeente].filter(Boolean).join(' ')].filter(Boolean).join(', '), b.website, b.telefoon, b.email, b.btw && `BTW ${b.btw}`, b.iban && `IBAN ${b.iban}`]
      .filter(Boolean).map(esc).join(' &nbsp;|&nbsp; ');
  }
  const head = (b, titel, nummer, sub = '') => `<div class="p-head"><img class="p-logo" src="${LOGO_WIT}" alt="${esc(b.naam)}">
    <div class="p-titleblock"><div class="p-title">${esc(titel)}</div><div class="p-nr">${esc(nummer)}</div>${sub ? `<div class="p-sub">${esc(sub)}</div>` : ''}</div></div>`;
  const page = (b, inner) => `<style>${CSS}</style><div class="p">${inner}<div class="p-footer">${footer(b)}</div></div>`;

  function klantCard(wb) {
    const k = wb.klant || {};
    return `<div class="p-card"><div class="p-cap">Klant</div><div class="p-name">${esc(k.naam || '')}</div><div>${adres(k)}</div>
      <table>${row('Klantnr.', esc(k.nummer))}${row('Contact', esc(k.contact))}${row('Tel.', esc(k.telefoon))}${row('BTW', esc(k.btw))}</table></div>`;
  }
  function bezoekCard(wb) {
    return `<div class="p-card"><div class="p-cap">Bezoek</div><table>
      ${row('Datum', esc(fmtDate(wb.datum)))}${row('Tijd', esc([wb.starttijd, wb.eindtijd].filter(Boolean).join(' – ')))}${row('Monteur', esc(wb.monteur))}${row('Type', esc(wb.interventie))}${row('Ref./PO', esc(wb.referentie))}</table></div>`;
  }
  function machineCard(wb) {
    const m = wb.machine;
    const insp = wb.inspectie || {};
    const velden = m ? STAAT_VELDEN[soortVan(m)].filter(([v]) => insp[v]) : [];
    return `<div class="p-card"><div class="p-cap">Machine</div>${m ? `<table>
      ${row('Soort', esc(SOORTEN[soortVan(m)]))}${row('Merk', esc(m.merk))}${row('Type', esc(m.type))}${row('Serienr.', esc(m.serienummer))}${row('Bouwjaar', esc(m.bouwjaar || ''))}
      ${Number.isFinite(insp.cycli) ? row('Cycli', esc(fmtNum(insp.cycli))) : ''}
      ${velden.map(([v]) => row(KORT[v], staat(insp[v]))).join('')}</table>` : '<div>—</div>'}</div>`;
  }

  async function druk(html) {
    const root = $('#print-root');
    root.innerHTML = html;
    await document.fonts?.ready;
    await Promise.all($$('img', root).map(i => i.complete ? null : new Promise(r => { i.onload = i.onerror = r; })));
    window.print();
  }
  window.addEventListener('afterprint', () => { $('#print-root').innerHTML = ''; });

  function werkbon(wb, fotos = []) {
    const b = App.settings.bedrijf;
    const parts = onderdeelRegels(wb);
    const prest = prestatieRegels(wb);
    const fotoRijen = [];
    for (let i = 0; i < fotos.length; i += 2) fotoRijen.push(fotos.slice(i, i + 2));
    const html = page(b, `
      ${head(b, 'Werkbon', wb.nummer, wb.status === 'afgerond' ? 'Afgerond ' + fmtDateTime(wb.afgerondOp) : 'Concept')}
      <div class="p-cards">${klantCard(wb)}${bezoekCard(wb)}${machineCard(wb)}</div>
      ${wb.melding ? `<div class="p-cause"><div class="p-cap">Melding</div><div>${lines(wb.melding)}</div></div>` : ''}
      ${wb.bevindingen ? `<div class="p-sec"><div class="p-sec-h">Bevindingen</div><div class="p-sec-b">${lines(wb.bevindingen)}</div></div>` : ''}
      <div class="p-sec"><div class="p-sec-h">Uitgevoerde werkzaamheden</div><div class="p-sec-b">${lines(wb.werkzaamheden) || '—'}</div></div>
      ${parts.length ? `<table class="p-table"><thead><tr><th>Artikel</th><th>Omschrijving</th><th class="r">Aantal</th></tr></thead><tbody>
        ${parts.map(r => `<tr><td class="code">${esc(r.code || '—')}</td><td>${esc(r.omschrijving)}${r.garantie ? '<span class="p-tag">Garantie</span>' : ''}</td><td class="r">${fmtNum(r.aantal)}</td></tr>`).join('')}</tbody></table>` : ''}
      ${prest.length ? `<table class="p-table"><thead><tr><th>Prestatie</th><th class="r">Aantal</th></tr></thead><tbody>
        ${prest.map(r => `<tr><td>${esc(r.omschrijving)}${r.garantie ? '<span class="p-tag">Garantie</span>' : ''}</td><td class="r">${fmtNum(r.aantal)}${r.eenheid ? ' ' + r.eenheid : ''}</td></tr>`).join('')}</tbody></table>` : ''}
      <div class="p-bottom">
        <div class="p-card"><div class="p-cap">Monteur</div><div class="p-name">${esc(wb.monteur || '')}</div><div>${esc(b.naam)}</div></div>
        <div class="p-card"><div class="p-cap">Akkoord klant</div>
          ${wb.handtekening ? `<div class="p-sigbox"><img src="${wb.handtekening.beeld}" alt=""></div><div>${esc(wb.handtekening.naam)} · ${esc(fmtDateTime(wb.handtekening.datum))}</div>`
            : wb.nietOndertekend ? `<div class="p-sigbox"><div class="p-unsigned">Niet ondertekend: ${esc(wb.nietOndertekend)}</div></div>` : '<div class="p-sigbox"></div>'}
          <div class="p-terms">${esc(App.settings.voorwaarden)}</div></div>
      </div>
      ${fotos.length ? `<div class="p-sec p-fotos-kop"><div class="p-sec-h">Foto's bij werkbon ${esc(wb.nummer)}</div></div>
        ${fotoRijen.map(r => `<div class="p-foto-rij">${r.map((f, i) => `<figure class="p-foto"><div class="p-foto-kader"><img src="${esc(Fotos.url(f))}" alt=""></div>${f.bijschrift ? `<figcaption>${esc(f.bijschrift)}</figcaption>` : ''}</figure>`).join('')}</div>`).join('')}` : ''}`);
    return druk(html);
  }

  function proforma(wb) {
    const b = App.settings.bedrijf;
    const t = totals(wb);
    const regels = [...onderdeelRegels(wb), ...prestatieRegels(wb)];
    const html = page(b, `
      ${head(b, 'Pro forma', wb.nummer, 'Datum ' + fmtDate(wb.datum))}
      <div class="p-pf">Pro forma-factuur — <span>dit is geen factuur. De definitieve factuur volgt via de boekhouding.</span></div>
      <div class="p-cards">${klantCard(wb)}${bezoekCard(wb)}${machineCard(wb)}</div>
      <table class="p-table"><thead><tr><th>Code</th><th>Omschrijving</th><th class="r">Aantal</th><th class="r">Prijs</th><th class="r">Totaal</th></tr></thead><tbody>
        ${regels.map(r => `<tr><td class="code">${esc(r.code || '')}</td><td>${esc(r.omschrijving)}${r.garantie ? '<span class="p-tag">100% korting</span>' : ''}</td><td class="r">${fmtNum(r.aantal)}${r.eenheid === 'u' ? ' u' : ''}</td><td class="r">${fmtEur(r.prijs)}</td><td class="r">${fmtEur(r.totaal)}</td></tr>`).join('') || '<tr><td colspan="5">Geen regels</td></tr>'}
      </tbody></table>
      <table class="p-totals">
        <tr><td>Subtotaal</td><td>${fmtEur(t.bruto)}</td></tr>
        ${t.garantie ? `<tr class="garantie"><td>Korting (garantie)</td><td>− ${fmtEur(t.garantie)}</td></tr>` : ''}
        <tr><td>Totaal excl. BTW</td><td>${fmtEur(t.excl)}</td></tr>
        <tr><td>BTW ${fmtNum(parseNum(wb.btw))}%</td><td>${fmtEur(t.btw)}</td></tr>
        <tr class="g"><td>Totaal incl. BTW</td><td>${fmtEur(t.incl)}</td></tr>
      </table>`);
    return druk(html);
  }

  // Machine sheet: data, current condition, photos and history (only possible now both apps are one)
  function machine(m, k, fotos, wbs) {
    const b = App.settings.bedrijf;
    const s = soortVan(m);
    const log = [...(m.log || [])].sort((a, c) => String(c.datum).localeCompare(String(a.datum)));
    const fotoRijen = [];
    for (let i = 0; i < Math.min(fotos.length, 6); i += 2) fotoRijen.push(fotos.slice(i, i + 2));
    const html = page(b, `
      ${head(b, 'Machinefiche', machineTitel(m), SOORTEN[s] + (m.serienummer ? ' · SN ' + m.serienummer : ''))}
      <div class="p-cards two">
        <div class="p-card"><div class="p-cap">Klant</div><div class="p-name">${esc(k?.naam || '')}</div><div>${adres(k)}</div><table>${row('Klantnr.', esc(k?.nummer))}</table></div>
        <div class="p-card"><div class="p-cap">Machine</div><table>
          ${row('Soort', esc(SOORTEN[s]))}${row('Merk', esc(m.merk))}${row('Type', esc(m.type))}${row('Serienr.', esc(m.serienummer))}${row('Bouwjaar', esc(m.bouwjaar || ''))}
          ${heeftCycli(s) && Number.isFinite(m.cycli) ? row('Cycli', esc(fmtNum(m.cycli))) : ''}
          ${STAAT_VELDEN[s].map(([v, l]) => row(esc(l), staat(m[v]))).join('')}</table></div>
      </div>
      ${m.opmerking ? `<div class="p-sec"><div class="p-sec-h">Opmerking</div><div class="p-sec-b">${lines(m.opmerking)}</div></div>` : ''}
      <table class="p-table"><thead><tr><th>Datum</th><th>Wat</th><th>Door</th></tr></thead><tbody>
        ${log.map(l => `<tr><td>${esc(fmtDate(l.datum))}</td><td>${l.bron === 'werkbon' ? 'Werkbon ' + esc(l.nummer || '') : l.bron === 'import' ? 'Ingelezen' : 'Registratie'}${Object.entries(l.waarden || {}).map(([kk, v]) => ` · ${kk === 'cycli' ? 'cycli ' + esc(fmtNum(v)) : esc(KORT[kk] || kk) + ' ' + staat(v)}`).join('')}${l.samenvatting ? `<br><span style="color:#4F5E58">${esc(l.samenvatting)}</span>` : ''}</td><td>${esc(l.door || '')}</td></tr>`).join('')}
        ${wbs.filter(w => !log.some(l => l.werkbonId === w.id)).map(w => `<tr><td>${esc(fmtDate(w.datum))}</td><td>Werkbon ${esc(w.nummer)} (${esc(w.status)}) · ${esc(w.interventie || '')}</td><td>${esc(w.monteur || '')}</td></tr>`).join('')}
        ${!log.length && !wbs.length ? '<tr><td colspan="3">Nog geen historiek</td></tr>' : ''}
      </tbody></table>
      ${fotoRijen.map(r => `<div class="p-foto-rij">${r.map(f => `<figure class="p-foto"><div class="p-foto-kader"><img src="${esc(Fotos.url(f))}" alt=""></div></figure>`).join('')}</div>`).join('')}`);
    return druk(html);
  }

  return { werkbon, proforma, machine };
})();
