// Écoute CAN : reçoit par USB les lignes de la carte (programme dans firmware/ecoute-can), les affiche
// et les enregistre. Rien n'est jamais envoyé à la carte, sauf pendant l'installation du programme.
// L'enregistrement est écrit au fur et à mesure dans l'ordinateur (IndexedDB) : une coupure ne le perd pas.
(() => {
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const deux = n => String(n).padStart(2, '0');
const heure = d => `${deux(d.getHours())}:${deux(d.getMinutes())}:${deux(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
const jour = d => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;

if (!('serial' in navigator)) {
  $('incompatible').classList.remove('hidden');
  $('btnCo').disabled = true;
  $('okDebranche').disabled = true;
}

// ---------- état ----------
let port = null, lecteur = null, voulu = false, occupe = false;
let programme = null, ouvertA = 0;      // version du programme reconnue sur la carte
let ids = new Map(), total = 0, direct = [], fige = false, aRedessiner = false;
let horloge = null;                     // { us, pc } : dernière heure connue de la carte
let perduesVues = null, perdues = 0;
let rec = null;                         // enregistrement en cours

const alerte = t => { $('alerte').textContent = t || ''; $('alerte').classList.toggle('hidden', !t); };

// ---------- connexion ----------
async function ouvrir(p) {
  if (port || occupe) return;
  occupe = true;
  try {
    await p.open({ baudRate: 115200, bufferSize: 1 << 18 });
  } catch (e) {
    occupe = false;
    alerte('La carte ne répond pas. Ferme les autres pages ou programmes qui l\'utilisent, puis débranche et rebranche l\'USB.');
    return;
  }
  occupe = false;
  port = p; voulu = true; programme = null; ouvertA = Date.now(); horloge = null; perduesVues = null;
  alerte('');
  $('eCarte').textContent = 'connectée';
  $('btnCo').textContent = 'Déconnecter';
  etatBoutons();
  lire(p);
}

async function lire(p) {
  const dec = new TextDecoder();
  let reste = '', premiere = true;
  try {
    while (p.readable && voulu) {
      lecteur = p.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await lecteur.read();
          if (done) break;
          reste += dec.decode(value, { stream: true });
          const l = reste.split('\n');
          reste = l.pop();
          if (reste.length > 4096) reste = '';           // pas notre programme
          if (premiere && l.length) { l.shift(); premiere = false; }   // début de ligne coupé
          const pc = new Date();
          for (const t of l) if (t) recevoir(t.replace('\r', ''), pc);
        }
      } finally { lecteur.releaseLock(); lecteur = null; }
    }
  } catch (e) { /* carte débranchée, ou erreur de lecture : traité juste après */ }
  try { await p.close(); } catch (e) {}
  if (port === p) port = null;
  $('eCarte').textContent = voulu ? 'débranchée' : 'non connectée';
  $('eBus').textContent = $('eGps').textContent = '-';
  $('btnCo').textContent = voulu ? 'Reconnecter la carte' : 'Connecter la carte';
  if (voulu) {
    alerte(rec ? 'Carte débranchée. L\'enregistrement est gardé et reprendra tout seul quand la carte reviendra.' : 'Carte débranchée.');
    noter('COUPURE', 'carte débranchée');
  }
  etatBoutons();
}

async function fermer() {
  voulu = false;
  if (lecteur) try { await lecteur.cancel(); } catch (e) {}
  for (let i = 0; port && i < 40; i++) await new Promise(r => setTimeout(r, 50));
}

$('btnCo').onclick = async () => {
  if (port) {
    if (rec && !confirm('Un enregistrement est en cours. L\'arrêter et déconnecter la carte ?')) return;
    if (rec) await arreter();
    await fermer();
    return;
  }
  let p;
  try { p = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }] }); } catch (e) { return; }
  await ouvrir(p);
};
// la carte revient après un mauvais contact : on la rouvre sans rien demander
if (navigator.serial) navigator.serial.addEventListener('connect', e => { if (voulu && !port) setTimeout(() => { if (voulu && !port) ouvrir(e.target); }, 500); });

// ---------- lecture des lignes ----------
const RE = {
  CAN: /^CAN,(\d+),([SE]),([0-9A-F]{3}|[0-9A-F]{8}),([DR]),([0-8]),((?:[0-9A-F]{2}){0,8})$/,
  GPS: /^GPS,(\d+),([01]),(-?[\d.]*),(-?[\d.]*),(\d*),([\d.]*),(\d*),(\d*),([\d.]*),([\d.]*),([\d.]*)$/,
  STAT: /^STAT,(\d+),(\d+),(cale|recherche),(\d+),(\d+),(\d+),(\d+)$/,
  ETAT: /^ETAT,(\d+),(demarrage|trouve|perdu)(?:,(\d+))?$/,
  INFO: /^INFO,(\d+),ecoute-can,([\w.]+)$/
};
const COLONNES = ['heure_pc', 'temps_carte_us', 'type', 'id', 'format', 'longueur', 'donnees',
  'latitude', 'longitude', 'date_gps', 'heure_gps', 'fix', 'satellites', 'hdop', 'vitesse_kmh', 'cap', 'texte'];

function recevoir(t, pc) {
  const type = t.slice(0, t.indexOf(','));
  const m = RE[type] && RE[type].exec(t);
  if (!m) {
    if (programme) ecrire(pc, '', 'ILLISIBLE', { texte: t.slice(0, 200) });
    return;
  }
  horloge = { us: +m[1], pc: pc.getTime() };
  if (type === 'CAN') {
    const [, us, f, id, dr, lg, h] = m, oct = h.match(/../g) || [];
    const cle = f + id;
    let x = ids.get(cle);
    if (!x) ids.set(cle, x = { id, f, n: 0, n0: 0, hz: 0, oct: [], chg: [] });
    x.chg = oct.map((o, i) => x.n > 0 && o !== x.oct[i]);
    x.n++; x.oct = oct; x.lg = lg; x.r = dr === 'R';
    total++;
    ecrire(pc, us, 'CAN', { id: '0x' + id, format: (f === 'S' ? '11 bits' : '29 bits') + (dr === 'R' ? ' demande' : ''), longueur: lg, donnees: oct.join(' ') });
    montrer(`${heure(pc)}  ${id.padStart(8)}  [${lg}]  ${dr === 'R' ? 'demande' : oct.join(' ')}`);
  } else if (type === 'GPS') {
    const [, us, ok, lat, lon, date, h, fix, sat, hdop, kmh, cap] = m;
    ecrire(pc, us, 'GPS', { latitude: lat, longitude: lon, date_gps: date, heure_gps: h, fix, satellites: sat, hdop, vitesse_kmh: kmh, cap, texte: ok === '1' ? '' : 'pas de position' });
    $('eGps').textContent = ok === '1' ? `${sat || '?'} satellites` : 'cherche les satellites';
    montrer(`${heure(pc)}  GPS       ${ok === '1' ? lat + ', ' + lon : 'pas de position'}`);
  } else if (type === 'STAT') {
    const [, us, kbit, etat, , err, perd, nmea] = m;
    $('eBus').textContent = etat === 'cale' ? `${kbit} kbit/s` : 'cherche le débit…';
    $('eErr').textContent = (+err).toLocaleString('fr-FR');
    const p = +perd;
    if (perduesVues !== null && p > perduesVues) perdues += p - perduesVues;
    perduesVues = p;
    $('ePerdues').textContent = perdues.toLocaleString('fr-FR');
    if (nmea === '0') $('eGps').textContent = 'rien reçu';
    ecrire(pc, us, 'STAT', { texte: `${etat === 'cale' ? 'débit' : 'essai'} ${kbit} kbit/s, erreurs ${err}, perdues ${perd}, trames GPS ${nmea}` });
  } else if (type === 'ETAT') {
    const t2 = { demarrage: 'démarrage de la carte', trouve: `débit trouvé : ${m[3]} kbit/s`, perdu: `débit perdu : ${m[3]} kbit/s` }[m[2]];
    if (m[2] === 'demarrage') perduesVues = null;
    ecrire(pc, m[1], 'ETAT', { texte: t2 });
    montrer(`${heure(pc)}  -- ${t2}`);
  } else if (type === 'INFO' && programme !== m[2]) {
    programme = m[2];
    $('eCarte').textContent = `écoute seule, version ${programme}`;
    alerte('');
    etatBoutons();
  }
  aRedessiner = true;
}

function montrer(t) {
  direct.push(t);
  if (direct.length > 400) direct.splice(0, 200);
}

// ---------- affichage, 4 fois par seconde ----------
let tHz = performance.now();
setInterval(() => {
  if (port && !programme && Date.now() - ouvertA > 5000)
    alerte('Programme d\'écoute non reconnu sur cette carte. Ne la branche pas au wagon : installe d\'abord le programme (en bas de la page).');
  if (rec) recEtat();
  const t = performance.now();
  if (t - tHz >= 1000) {
    for (const x of ids.values()) { x.hz = (x.n - x.n0) * 1000 / (t - tHz); x.n0 = x.n; }
    tHz = t; if (ids.size) aRedessiner = true;
  }
  if (!aRedessiner || document.hidden) return;
  aRedessiner = false;
  $('eTrames').textContent = total.toLocaleString('fr-FR');
  if (ids.size) $('ids').innerHTML = [...ids.values()].sort((a, b) => a.f === b.f ? (a.id < b.id ? -1 : 1) : (a.f === 'S' ? -1 : 1)).map(x =>
    `<tr><td>${x.id}</td><td>${x.f === 'S' ? '11 bits' : '29 bits'}</td><td>${x.n.toLocaleString('fr-FR')}</td><td>${x.hz.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}</td><td>${x.lg}</td><td>${x.r ? 'demande' : x.oct.map((o, i) => x.chg[i] ? `<i>${o}</i>` : o).join(' ')}</td></tr>`).join('');
  if (!fige) { const d = $('direct'); d.textContent = direct.slice(-200).join('\n'); d.scrollTop = d.scrollHeight; }
}, 250);

$('btnPause').onclick = () => { fige = !fige; $('btnPause').textContent = fige ? 'Reprendre' : 'Figer'; aRedessiner = true; };
$('btnZero').onclick = () => { ids = new Map(); total = 0; $('ids').innerHTML = '<tr><td colspan="6">Aucune trame reçue.</td></tr>'; aRedessiner = true; };

// ---------- enregistrement ----------
const bd = new Promise((ok, non) => {
  const r = indexedDB.open('ecouteCan', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('captures', { keyPath: 'id' }); r.result.createObjectStore('morceaux', { keyPath: ['id', 'n'] }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => non(r.error);
});
const op = async (mode, f) => {
  const t = (await bd).transaction(['captures', 'morceaux'], mode), r = f(t.objectStore('captures'), t.objectStore('morceaux'));
  return new Promise((ok, non) => { t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => non(t.error); });
};
const plage = id => IDBKeyRange.bound([id, 0], [id, Infinity]);

function ecrire(pc, us, type, v) {
  if (!rec) return;
  // une valeur saisie à la main ne doit pas être prise pour une formule par Excel
  const c = k => { let s = String(v[k] ?? ''); if (k === 'texte' && /^[=+\-@]/.test(s)) s = "'" + s; return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  rec.tampon.push([`${jour(pc)} ${heure(pc)}`, us, type, ...COLONNES.slice(3).map(c)].join(';'));
  if (type === 'CAN') rec.trames++;
}
function noter(type, texte) {
  const pc = new Date();
  const us = horloge && port ? Math.round(horloge.us + (pc.getTime() - horloge.pc) * 1000) : '';
  ecrire(pc, us, type, { texte });
}
let ecritures = Promise.resolve();
function vider() {
  if (!rec || !rec.tampon.length) return ecritures;
  const r = rec, texte = r.tampon.join('\r\n') + '\r\n', n = r.n++;
  r.tampon = [];
  r.octets += texte.length;
  ecritures = ecritures.then(() => op('readwrite', (c, m) => { m.put({ id: r.id, n, texte }); c.put({ id: r.id, trames: r.trames, octets: r.octets, fin: Date.now() }); }))
    .catch(() => { r.rate = true; alerte('L\'enregistrement n\'arrive plus à écrire sur cet ordinateur (disque plein ?). Arrête-le et télécharge le fichier maintenant.'); r.secours.push(texte); });
  return ecritures;
}
setInterval(vider, 2000);

function recEtat() {
  const s = Math.floor((Date.now() - rec.id) / 1000);
  $('recEtat').textContent = `En cours depuis ${Math.floor(s / 60)} min ${deux(s % 60)} s : ${rec.trames.toLocaleString('fr-FR')} trames`;
}
let verrou = null;
async function veille() { try { verrou = await navigator.wakeLock.request('screen'); } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && rec) veille(); });
addEventListener('beforeunload', e => { if (rec) { vider(); e.preventDefault(); } });

$('btnRec').onclick = async () => {
  if (rec) { await arreter(); return; }
  rec = { id: Date.now(), n: 0, trames: 0, octets: 0, tampon: [], secours: [] };
  rec.tampon.push('\ufeff' + COLONNES.join(';'));
  perdues = 0; plot = 1; $('btnPlot').textContent = 'Plot 1'; $('evts').innerHTML = '';
  noter('ETAT', `début, programme ${programme}`);
  veille();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  etatBoutons(); recEtat();
};
async function arreter() {
  noter('ETAT', 'fin');
  const r = rec;
  await vider();
  rec = null;
  if (verrou) { verrou.release().catch(() => {}); verrou = null; }
  $('recEtat').textContent = 'Enregistrement arrêté. Il reste sur cet ordinateur jusqu\'à ce que tu l\'effaces.';
  etatBoutons();
  await telecharger(r.id, r.secours);
  await listerCaptures();
}
async function telecharger(id, secours = []) {
  let m = [];
  try { m = await op('readonly', (c, mo) => mo.getAll(plage(id))); } catch (e) {}
  const d = new Date(id), a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([...m.map(x => x.texte), ...secours], { type: 'text/csv;charset=utf-8' }));
  a.download = `ecoute-can_${jour(d)}_${deux(d.getHours())}h${deux(d.getMinutes())}m${deux(d.getSeconds())}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function listerCaptures() {
  let l = [];
  try { l = await op('readonly', c => c.getAll()); } catch (e) { return; }
  $('captures').innerHTML = l.filter(x => !rec || x.id !== rec.id).reverse().map(x =>
    `<div class="ec-cap"><span>${new Date(x.id).toLocaleString('fr-FR')} : ${x.trames.toLocaleString('fr-FR')} trames, ${(x.octets / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo</span>
    <button class="small" data-tel="${x.id}">Télécharger le .csv</button><button class="small del" data-eff="${x.id}">Effacer</button></div>`).join('');
}
$('captures').onclick = async e => {
  const b = e.target.dataset;
  if (b.tel) await telecharger(+b.tel);
  if (b.eff && confirm('Effacer cet enregistrement de cet ordinateur ? Vérifie d\'abord que tu as bien le fichier .csv.')) {
    await op('readwrite', (c, m) => { c.delete(+b.eff); m.delete(plage(+b.eff)); });
    listerCaptures();
  }
};
listerCaptures();

// ---------- événements ----------
let plot = 1;
function evenement(t) {
  if (!rec || !t) return;
  noter('EVENEMENT', t);
  const li = document.createElement('li');
  li.textContent = `${heure(new Date()).slice(0, 8)} ${t}`;
  $('evts').prepend(li);
  while ($('evts').children.length > 8) $('evts').lastChild.remove();
  montrer(`${heure(new Date())}  ** ${t}`);
  aRedessiner = true;
}
$('fEvt').onsubmit = e => { e.preventDefault(); evenement($('evt').value.trim()); $('evt').value = ''; $('evt').focus(); };
document.querySelectorAll('[data-evt]').forEach(b => { b.onclick = () => evenement(b.dataset.evt); });
$('btnPlot').onclick = () => { evenement('plot ' + plot++); $('btnPlot').textContent = 'Plot ' + plot; };

function etatBoutons() {
  $('btnRec').disabled = !rec && !(port && programme);
  $('btnRec').textContent = rec ? 'Arrêter et télécharger' : 'Démarrer l\'enregistrement';
  $('btnRec').classList.toggle('on', !!rec);
  document.querySelectorAll('#fEvt input, #fEvt button').forEach(b => { b.disabled = !rec; });
  if (!rec && port && programme) $('recEtat').textContent = 'Prêt.';
  $('btnInst').disabled = !$('okDebranche').checked || !!rec;
}

// ---------- installation du programme ----------
$('okDebranche').onchange = etatBoutons;
$('btnInst').onclick = async () => {
  const dire = t => { $('instEtat').textContent = t; };
  let p;
  try { p = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }] }); } catch (e) { return; }
  $('btnInst').disabled = $('btnCo').disabled = true;
  alerte('');
  let tr = null;
  try {
    await fermer();
    occupe = true;
    dire('Préparation…');
    if (!window.ESPTOOL) await new Promise((ok, non) => { const s = document.createElement('script'); s.src = 'lib/esptool/esptool.min.js'; s.onload = ok; s.onerror = () => non(new Error('téléchargement')); document.head.append(s); });
    const rep = await fetch('firmware/ecoute-can.bin', { cache: 'no-store' });
    const data = new Uint8Array(await rep.arrayBuffer());
    if (!rep.ok || data[0] !== 0xE9) throw new Error('téléchargement');
    dire('Connexion à la carte…');
    tr = new ESPTOOL.Transport(p, false);
    const es = new ESPTOOL.ESPLoader({ transport: tr, baudrate: 115200, romBaudrate: 115200, terminal: { clean() {}, writeLine(t) { console.log(t); }, write() {} } });
    // esptool-js 0.8.1 lit la révision de l'ESP32-S3 à une adresse de l'ancien ESP32, ce qui bloque la puce.
    // Cette lecture ne sert qu'à l'affichage : on la retire. On vérifie aussi la puce avant d'aller plus loin.
    const detecter = es.detectChip.bind(es);
    es.detectChip = async (...a) => {
      await detecter(...a);
      if (!es.chip || es.chip.CHIP_NAME !== 'ESP32-S3') throw new Error('puce');
      es.chip.getChipRevision = undefined;
    };
    await es.main();
    $('instBarre').classList.remove('hidden');
    await es.writeFlash({ fileArray: [{ data, address: 0 }], flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep', eraseAll: false, compress: true,
      reportProgress: (i, fait, sur) => { const v = Math.round(100 * fait / sur); $('instBarre').value = v; dire(`Installation ${v} %. Ne débranche pas.`); } });
    await es.after('hard_reset');
    dire('Programme installé et vérifié. Débranche et rebranche l\'USB, puis clique sur « Connecter la carte ».');
  } catch (e) {
    console.error(e);
    dire(e.message === 'téléchargement' ? 'Le programme n\'a pas pu être téléchargé. Vérifie la connexion internet.'
      : e.message === 'puce' ? 'Ce n\'est pas la bonne carte : il faut un ESP32-S3. Rien n\'a été installé.'
      : 'L\'installation n\'a pas abouti. Essaie avec les boutons BOOT et RESET, comme indiqué dessous.');
  }
  if (tr) try { await tr.disconnect(); } catch (e) {}
  occupe = false;
  $('instBarre').classList.add('hidden');
  $('btnCo').disabled = false;
  etatBoutons();
};
etatBoutons();
})();
