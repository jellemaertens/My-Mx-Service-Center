// Opslag op het toestel (IndexedDB). Eigen database "boss-service": deze app deelt
// niets met de Shakerregistratie of de Werkbonnen-app.
const DB = (() => {
  const NAME = 'boss-service';
  const VERSION = 5;
  // fotos: one record per photo { id, ouderType: 'machine' | 'werkbon', ouderId, blob, bijschrift, datum }
  // incidenten: the timeline entries added per date { id, klantId, machineId, datum, type, titel, omschrijving, werkbonId, door }
  // extern: werkbonnen of an external service partner (e.g. Eskens), read from their mail (js/extern.js)
  const STORES = ['klanten', 'machines', 'onderdelen', 'werkbonnen', 'monteurs', 'settings', 'fotos', 'incidenten', 'extern'];
  // Only for the folder sync (js/sync.js), not in back-ups:
  // verwijderd: records deleted on this device that the shared folder still has to hear about
  // sync: the chosen folders (directory handles)
  // driverdata: the latest health of each dispenser backup on the Driverdatabase share (js/insights.js)
  const ALLE = [...STORES, 'verwijderd', 'sync', 'driverdata'];
  let dbPromise;

  function open() {
    dbPromise ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of ALLE) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
        const fotos = req.transaction.objectStore('fotos');
        if (!fotos.indexNames.contains('ouderId')) fotos.createIndex('ouderId', 'ouderId');
        const machines = req.transaction.objectStore('machines');
        if (!machines.indexNames.contains('klantId')) machines.createIndex('klantId', 'klantId');
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); location.reload(); };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Sluit de andere vensters van de app.'));
    });
    return dbPromise;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let result;
      Promise.resolve(fn(s)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  const req2p = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

  return {
    STORES,
    getAll: store => tx(store, 'readonly', s => req2p(s.getAll())),
    get: (store, id) => tx(store, 'readonly', s => req2p(s.get(id))),
    put: (store, obj) => tx(store, 'readwrite', s => { s.put(obj); return obj; }),
    del: (store, id) => tx(store, 'readwrite', s => { s.delete(id); }),
    clear: store => tx(store, 'readwrite', s => { s.clear(); }),
    bulkPut: (store, arr) => tx(store, 'readwrite', s => { for (const o of arr) s.put(o); return arr.length; }),
    bulkDel: (store, ids) => tx(store, 'readwrite', s => { for (const id of ids) s.delete(id); return ids.length; }),
    count: store => tx(store, 'readonly', s => req2p(s.count())),
    byIndex: (store, index, value) => tx(store, 'readonly', s => req2p(s.index(index).getAll(value))),
  };
})();
