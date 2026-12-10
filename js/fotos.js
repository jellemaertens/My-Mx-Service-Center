// Foto's van machines en werkbonnen: opslaan, tonen, camera en fotoviewer.
const Fotos = (() => {
  const urls = new Map(); // foto id -> object URL (vrijgegeven bij het wisselen van scherm)

  const van = async ouderId => (await DB.byIndex('fotos', 'ouderId', ouderId)).sort((a, b) => String(a.datum).localeCompare(String(b.datum)));
  const url = f => { if (!f?.blob) return ''; if (!urls.has(f.id)) urls.set(f.id, URL.createObjectURL(f.blob)); return urls.get(f.id); };
  function vrijgeven() { for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); }

  async function bewaar(ouderType, ouderId, blobs) {
    const nu = Date.now();
    const recs = blobs.map((blob, i) => ({ id: uid(), ouderType, ouderId, blob, bijschrift: '', datum: new Date(nu + i).toISOString() }));
    await Store.bulkPut('fotos', recs);
    return recs;
  }
  async function wisVan(ouderId) { const fs = await van(ouderId); await Store.bulkDel('fotos', fs.map(f => f.id)); }

  // Grid with thumbnails; editable adds remove buttons and "add" tiles
  function grid(fotos, { editable = false } = {}) {
    const tiles = fotos.map((f, i) => `<div class="ph-wrap" style="position:relative">
        <button type="button" class="ph" data-foto-view="${i}" aria-label="Foto ${i + 1} bekijken"><img src="${esc(url(f))}" alt="${esc(f.bijschrift || `Foto ${i + 1}`)}"></button>
        ${editable ? `<button type="button" class="rm" data-foto-rm="${esc(f.id)}" aria-label="Foto ${i + 1} verwijderen" style="position:absolute;top:4px;right:4px;width:30px;height:30px;border:0;border-radius:4px;background:rgba(13,57,50,.85);color:#fff;cursor:pointer">×</button>` : ''}
      </div>`).join('');
    const add = editable ? `${CAMERA ? '<button type="button" class="ph-add" data-foto-cam>📷 Foto nemen</button>' : ''}<button type="button" class="ph-add" data-foto-add>＋ Foto's toevoegen</button>` : '';
    return tiles || add ? `<div class="ph-grid">${tiles}${add}</div>` : '<p class="muted" style="margin:0">Geen foto\'s.</p>';
  }

  // Wires up a grid inside root. onChange is called after photos were added or removed.
  function bind(root, { ouderType, ouderId, fotos, titel, onChange }) {
    root.addEventListener('click', async e => {
      const v = e.target.closest('[data-foto-view]');
      if (v) return viewer(fotos, +v.dataset.fotoView, titel);
      const rm = e.target.closest('[data-foto-rm]');
      if (rm) {
        if (!confirm('Deze foto verwijderen?')) return;
        await Store.del('fotos', rm.dataset.fotoRm);
        return onChange?.();
      }
      if (e.target.closest('[data-foto-add]')) {
        const files = await pickFiles({ accept: 'image/*', multiple: true });
        if (!files.length) return;
        const blobs = [];
        for (const f of files) { try { blobs.push(await verkleinFoto(f)); } catch { toast('Dit fotoformaat wordt niet ondersteund. Gebruik JPG of PNG.'); } }
        if (blobs.length) { await bewaar(ouderType, ouderId, blobs); toast(blobs.length === 1 ? 'Foto toegevoegd' : `${blobs.length} foto's toegevoegd`); onChange?.(); }
        return;
      }
      if (e.target.closest('[data-foto-cam]')) {
        const blobs = await camera();
        if (blobs.length) { await bewaar(ouderType, ouderId, blobs); onChange?.(); }
      }
    });
  }

  /* ---------- Fotoviewer ---------- */
  function viewer(fotos, start, titel = '') {
    if (!fotos.length) return;
    let i = start;
    const el = document.createElement('div');
    el.className = 'lightbox';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = `<div class="lb-top"><span data-cap></span><button type="button" class="lb-btn" data-x aria-label="Sluiten">×</button></div>
      <div class="lb-img"><img alt=""></div>
      <div class="lb-nav"><button type="button" class="lb-btn" data-prev aria-label="Vorige foto">←</button><button type="button" class="lb-btn" data-next aria-label="Volgende foto">→</button></div>`;
    document.body.appendChild(el);
    const show = () => {
      $('img', el).src = url(fotos[i]);
      $('[data-cap]', el).textContent = `${titel ? titel + ' · ' : ''}foto ${i + 1} van ${fotos.length}`;
      $('[data-prev]', el).disabled = i === 0;
      $('[data-next]', el).disabled = i === fotos.length - 1;
    };
    const close = () => { el.remove(); document.removeEventListener('keydown', key); };
    const key = e => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowLeft' && i > 0) { i--; show(); }
      else if (e.key === 'ArrowRight' && i < fotos.length - 1) { i++; show(); }
    };
    el.addEventListener('click', e => {
      if (e.target.closest('[data-x]') || e.target.classList.contains('lb-img')) return close();
      if (e.target.closest('[data-prev]') && i > 0) { i--; show(); }
      if (e.target.closest('[data-next]') && i < fotos.length - 1) { i++; show(); }
    });
    document.addEventListener('keydown', key);
    show();
    $('[data-x]', el).focus();
  }

  /* ---------- Camera van dit toestel ---------- */
  const CAMERA = !!navigator.mediaDevices?.getUserMedia;
  const ACHTER = /back|rear|achter|arri[eè]re|environment|world/i;
  const CAM_KEY = 'boss-service.camera';

  // Resolves with the photos taken (Blobs); empty when cancelled
  function camera() {
    return new Promise(resolve => {
      const genomen = [];
      let stream = null, devices = [], index = 0;
      const el = document.createElement('div');
      el.className = 'cam';
      el.innerHTML = `<div class="cam-top"><span data-teller>Richt de camera</span><button type="button" class="cam-btn" data-wissel hidden>Andere camera</button></div>
        <div class="cam-view"><video autoplay playsinline muted></video><p class="cam-msg" hidden></p></div>
        <div class="cam-bar"><button type="button" class="cam-btn" data-stop>Annuleren</button><button type="button" class="cam-shoot" data-shoot disabled>Foto nemen</button><button type="button" class="cam-btn" data-klaar>Klaar</button></div>`;
      document.body.appendChild(el);
      const video = $('video', el), msg = $('.cam-msg', el);

      const vraag = id => navigator.mediaDevices.getUserMedia({
        video: id ? { deviceId: { exact: id }, width: { ideal: 1920 }, height: { ideal: 1080 } } : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      const stop = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; };
      async function start(id) {
        stop();
        $('[data-shoot]', el).disabled = true;
        msg.hidden = true; video.hidden = false;
        try {
          const onthouden = localStorage.getItem(CAM_KEY) || '';
          if (id) stream = await vraag(id);
          else { try { stream = await vraag(onthouden || null); } catch (e) { if (!onthouden) throw e; localStorage.removeItem(CAM_KEY); stream = await vraag(null); } }
          devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
          let set = stream.getVideoTracks()[0]?.getSettings() || {};
          if (!id && !onthouden && set.facingMode !== 'environment') {
            const achter = devices.find(d => ACHTER.test(d.label));
            if (achter && achter.deviceId !== set.deviceId) { stop(); stream = await vraag(achter.deviceId); set = stream.getVideoTracks()[0]?.getSettings() || {}; }
          }
          if (!el.isConnected) return stop();
          video.srcObject = stream;
          await video.play().catch(() => {});
          $('[data-shoot]', el).disabled = false;
          index = Math.max(0, devices.findIndex(d => d.deviceId === set.deviceId));
          if (id) localStorage.setItem(CAM_KEY, id);
          $('[data-wissel]', el).hidden = devices.length < 2;
        } catch (e) {
          video.hidden = true; msg.hidden = false;
          msg.textContent = e?.name === 'NotAllowedError' ? 'De camera is geblokkeerd. Sta de camera toe via het slotje in de adresbalk en probeer opnieuw.'
            : e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError' ? 'Er is geen camera gevonden. Voeg foto\'s toe via ‘Foto\'s toevoegen’.'
            : e?.name === 'NotReadableError' ? 'De camera wordt al door een ander programma gebruikt (bv. Teams). Sluit dat en probeer opnieuw.'
            : 'De camera kon niet gestart worden. Voeg foto\'s toe via ‘Foto\'s toevoegen’.';
        }
      }
      async function shoot() {
        if (!stream || !video.videoWidth) return;
        const s = Math.min(1, FOTO_MAX / Math.max(video.videoWidth, video.videoHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(video.videoWidth * s); c.height = Math.round(video.videoHeight * s);
        c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
        if (!blob) return;
        genomen.push(blob);
        $('[data-teller]', el).textContent = genomen.length === 1 ? '1 foto genomen' : `${genomen.length} foto's genomen`;
      }
      const close = result => { stop(); el.remove(); document.removeEventListener('keydown', key); resolve(result); };
      const key = e => { if (e.key === 'Escape') close([]); else if ((e.key === ' ' || e.key === 'Enter') && e.target === document.body) { e.preventDefault(); shoot(); } };
      document.addEventListener('keydown', key);
      $('[data-shoot]', el).addEventListener('click', shoot);
      $('[data-klaar]', el).addEventListener('click', () => close(genomen));
      $('[data-stop]', el).addEventListener('click', () => close([]));
      $('[data-wissel]', el).addEventListener('click', () => { if (devices.length > 1) { index = (index + 1) % devices.length; start(devices[index].deviceId); } });
      start();
    });
  }

  return { van, url, vrijgeven, bewaar, wisVan, grid, bind, viewer, camera };
})();
