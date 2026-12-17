// Stockage local des wagons et des coches (rien n'est envoyé sur internet).
// Les données sont rangées dans IndexedDB, qui accepte beaucoup plus que les 5 Mo
// du localStorage (photos de plaques, de plots, plans de ferme).
// Le reste de l'appli lit une copie en mémoire, chargée une fois au démarrage :
// memLoad() / memSave() et doneAll() / doneSave() restent donc instantanés.

const MKEY = 'optiwagon.wagons.v1';   // anciennes clés localStorage, gardées pour la migration
const DKEY = 'optiwagon.coches.v1';
const BASE = 'optiwagon', STORE = 'donnees', TUILES = 'tuiles';

let _wagons = {}, _coches = {}, _plans = {}, _db = null;

function _ouvrirBase() {
  return new Promise((res, rej) => {
    // version 2 : ajout du magasin des tuiles de la photo aérienne (carte hors réseau)
    const rq = indexedDB.open(BASE, 2);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(TUILES)) db.createObjectStore(TUILES);
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
function _lire(cle) {
  return new Promise((res, rej) => {
    const rq = _db.transaction(STORE).objectStore(STORE).get(cle);
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
function _ecrire(cle, val) {
  if (!_db) return;
  const tx = _db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).put(val, cle);
  tx.onerror = () => alert("Impossible d'enregistrer dans la mémoire de l'appareil : " + (tx.error && tx.error.message));
}
function _ancien(cle) { try { return JSON.parse(localStorage.getItem(cle)) || null; } catch (e) { return null; } }

// À appeler une fois au démarrage, avant tout affichage
async function stockageInit() {
  try {
    _db = await _ouvrirBase();
    let w = await _lire('wagons'), c = await _lire('coches');
    // premier lancement de cette version : on récupère ce qui était dans le localStorage
    if (w === undefined) { w = _ancien(MKEY) || {}; _ecrire('wagons', w); }
    if (c === undefined) { c = _ancien(DKEY) || {}; _ecrire('coches', c); }
    _wagons = w; _coches = c;
    _plans = (await _lire('plans')) || {};
  } catch (e) {
    // navigateur sans IndexedDB (rare) : on reste sur le localStorage comme avant
    _db = null;
    _wagons = _ancien(MKEY) || {}; _coches = _ancien(DKEY) || {};
  }
  // demande au navigateur de ne pas effacer ces données quand l'appareil manque de place
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
}

const _copie = o => JSON.parse(JSON.stringify(o));
function memLoad() { return _copie(_wagons); }
function memSave(m) {
  _wagons = _copie(m);
  if (_db) _ecrire('wagons', _wagons);
  else try { localStorage.setItem(MKEY, JSON.stringify(_wagons)); } catch (e) { alert("Mémoire du navigateur pleine : retire d'anciens wagons."); }
}
function doneAll() { return _copie(_coches); }
function doneSave(d) {
  _coches = _copie(d);
  if (_db) _ecrire('coches', _coches);
  else try { localStorage.setItem(DKEY, JSON.stringify(_coches)); } catch (e) {}
}

// Photos de plans de ferme (une image par plan, en JPEG réduit), gardées à part des wagons
// pour ne pas alourdir chaque lecture de la liste des wagons
function plansAll() { return _plans; }
function planSave(id, url) {
  _plans[id] = url;
  if (_db) _ecrire('plans', _plans);
}
function planDel(id) {
  delete _plans[id];
  if (_db) _ecrire('plans', _plans);
}

// Tuiles de la photo aérienne IGN, rangées sous la clé "z/x/y"
function _tx(mode) { return _db.transaction(TUILES, mode).objectStore(TUILES); }
function tuileLire(cle) {
  if (!_db) return Promise.resolve(null);
  return new Promise(res => {
    const rq = _tx('readonly').get(cle);
    rq.onsuccess = () => res(rq.result || null);
    rq.onerror = () => res(null);
  });
}
function tuileEcrire(cle, blob) {
  if (!_db) return Promise.resolve();
  return new Promise((res, rej) => {
    const tx = _db.transaction(TUILES, 'readwrite');
    tx.objectStore(TUILES).put(blob, cle);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
function tuilesCles() {
  if (!_db) return Promise.resolve([]);
  return new Promise(res => {
    const rq = _tx('readonly').getAllKeys();
    rq.onsuccess = () => res(rq.result || []);
    rq.onerror = () => res([]);
  });
}
function tuilesVider() {
  if (!_db) return Promise.resolve();
  return new Promise(res => { const tx = _db.transaction(TUILES, 'readwrite'); tx.objectStore(TUILES).clear(); tx.oncomplete = () => res(); tx.onerror = () => res(); });
}
