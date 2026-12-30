// QR code d'un wagon : la ferme, les noms des circuits et les fils dessinés sur PC, à scanner
// avec l'appli du téléphone. Pas de serveur : tout est dans le QR code lui-même.
// Les réglages n'y sont pas : ils viennent toujours de la sauvegarde .ims lue sur le wagon.
//
// Format : texte "OW1:i/n:SERIE:morceau". Les morceaux mis bout à bout donnent du JSON compressé
// (deflate) puis écrit en base64url. Un wagon avec beaucoup de fils donne plusieurs QR codes.

const QR_TAILLE = 650;          // caractères par QR code : reste lisible imprimé ou à l'écran
const QR_MAX = 4;               // au-delà, on passe par le fichier

const b64url = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function flux(u8, t) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(t)).arrayBuffer()); }

// Données du wagon mémorisé "id" : seulement ce que le téléphone ne peut pas lire sur le wagon
function qrDonnees(id) {
  const w = memLoad()[id], mt = (w && w.meta) || {}, k = {};
  for (const n in mt.carte || {}) {
    const c = mt.carte[n], fil = c.fil || [];
    if ((c.fond && c.fond !== 'ign') || fil.length < 2) continue;   // un plan importé ne tient pas dans un QR code
    // coordonnées en millionièmes de degré (~10 cm), chaque point en écart avec le précédent
    const p = [], v = [];
    let la = 0, lo = 0;
    fil.forEach((x, i) => {
      const a = Math.round(x[0] * 1e6), b = Math.round(x[1] * 1e6);
      p.push(a - la, b - lo); la = a; lo = b;
      if (x[2]) v.push(i);
    });
    k[n] = { p };
    if (v.length) k[n].v = v;
    if (c.decal) k[n].o = Math.round(c.decal * 100);
  }
  return { v: 1, s: id, f: mt.ferme || '', c: mt.conc || '', n: mt.circuits || {}, k,
    t: Math.round((mt.carteMaj || Date.now()) / 60000) };
}
async function qrTextes(id) {
  const brut = await flux(new TextEncoder().encode(JSON.stringify(qrDonnees(id))), new CompressionStream('deflate-raw'));
  const txt = b64url(brut), nb = Math.max(1, Math.ceil(txt.length / QR_TAILLE)), out = [];
  for (let i = 0; i < nb; i++) out.push(`OW1:${i + 1}/${nb}:${id}:` + txt.slice(i * QR_TAILLE, (i + 1) * QR_TAILLE));
  return out;
}
// Image PNG d'un QR code (carré, avec la marge blanche réglementaire)
function qrImage(texte, px) {
  const q = qrcode(0, 'M');
  q.addData(texte, 'Byte'); q.make();
  const n = q.getModuleCount(), m = 4, cv = document.createElement('canvas');
  const k = Math.max(2, Math.floor((px || 600) / (n + 2 * m)));
  cv.width = cv.height = k * (n + 2 * m);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) ctx.fillRect((c + m) * k, (r + m) * k, k, k);
  return cv.toDataURL('image/png');
}

// ---------- PC : envoyer le wagon au téléphone, au choix QR code ou fichier ----------
async function choixEnvoi() {
  const box = document.getElementById('qrBox'), nbQr = Object.keys(qrDonnees(serial).k).length;
  const nbCodes = (await qrTextes(serial)).length;
  // trop de circuits pour 4 QR codes : directement le fichier
  if (nbCodes > QR_MAX) {
    alert(`Ce wagon a trop de circuits dessinés pour passer par QR code (il en faudrait ${nbCodes}). Je crée le fichier du wagon : envoie-le sur le téléphone par mail ou WhatsApp et ouvre-le dans l'appli.`);
    fichierWagon(serial);
    return;
  }
  box.innerHTML = `<div class="qrin"><h2>Envoyer le wagon ${esc(serial)} au téléphone</h2>
    <div class="envoi">
      <button id="evQr"><b>QR code${nbCodes > 1 ? ` (${nbCodes} codes)` : ''}</b><span>À scanner avec l'appli. Contient la ferme, le nom des circuits et les circuits dessinés. Rien à envoyer, peut s'imprimer et se coller sur le wagon.</span></button>
      <button id="evFic"><b>Fichier</b><span>Un fichier à t'envoyer par mail ou WhatsApp, à ouvrir dans l'appli (« Fichier de sauvegarde », « Ouvrir un fichier »). Contient tout le wagon : réglages, circuits dessinés, photo de la plaque.</span></button>
    </div>
    <div class="qrb"><button id="qrClose">Fermer</button></div></div>`;
  box.classList.remove('hidden');
  document.getElementById('qrClose').onclick = () => box.classList.add('hidden');
  document.getElementById('evQr').onclick = () => {
    if (!nbQr && !confirm('Aucun circuit n\'est encore dessiné sur la photo aérienne : le QR code ne donnera que la ferme et le nom des circuits. Continuer ?')) return;
    montrerQr();
  };
  document.getElementById('evFic').onclick = () => { box.classList.add('hidden'); fichierWagon(serial); };
}
// Fichier de sauvegarde d'un seul wagon, au même format que la sauvegarde complète
async function fichierWagon(id) {
  const m = memLoad(), w = m[id];
  if (!w) return;
  const plans = {}, tous = plansAll();
  for (const p in (w.meta && w.meta.plans) || {}) if (tous[p]) plans[p] = tous[p];
  const data = { app: 'optiwagon', v: 2, date: Date.now(), wagons: { [id]: w }, coches: {}, plans };
  const fe = ((w.meta && w.meta.ferme) || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim();
  const d = new Date().toISOString().slice(0, 10);
  await enregistrer(`Wagon ${fe ? fe + ' ' : ''}${id} ${d}.json`, new Blob([JSON.stringify(data)], { type: 'application/json' }));
}

// ---------- PC : fenêtre avec le ou les QR codes du wagon ----------
async function montrerQr() {
  const tx = await qrTextes(serial), mt = meta();
  const nbFils = Object.keys(qrDonnees(serial).k).length;
  const box = document.getElementById('qrBox');
  box.innerHTML = `<div class="qrin"><h2>QR code du wagon ${esc(serial)}${mt.ferme ? ' - ' + esc(mt.ferme) : ''}</h2>
    <p>Dans l'appli du téléphone, page d'accueil, touche « Scanner le QR code d'un wagon »${tx.length > 1 ? ` et scanne les ${tx.length} codes, dans n'importe quel ordre` : ''}.
    Le téléphone récupère la ferme, le nom des circuits et ${nbFils ? `le tracé de ${nbFils} circuit${nbFils > 1 ? 's' : ''}` : 'aucun tracé (aucun circuit dessiné sur la photo aérienne)'}.
    Les réglages viennent ensuite de la sauvegarde .ims du wagon.</p>
    <div class="qrs">${tx.map((t, i) => `<figure><img src="${qrImage(t, 600)}" alt="QR code ${i + 1}">${tx.length > 1 ? `<figcaption>${i + 1} / ${tx.length}</figcaption>` : ''}</figure>`).join('')}</div>
    <p class="qrd">Circuits dessinés le ${new Date(qrDonnees(serial).t * 60000).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}. Si tu modifies un circuit, refais le QR code.</p>
    <div class="qrb"><button id="qrPrint">Imprimer</button><button id="qrClose">Fermer</button></div></div>`;
  box.classList.remove('hidden');
  document.getElementById('qrClose').onclick = () => box.classList.add('hidden');
  document.getElementById('qrPrint').onclick = () => window.print();
}

// ---------- téléphone : lecture par la caméra ----------
let qrFlux = null, qrMorceaux = {}, qrBoucle = 0;
async function scannerQr() {
  const box = document.getElementById('qrScan');
  qrMorceaux = {};
  box.innerHTML = `<video playsinline muted></video><div class="qrcadre"></div>
    <div class="qrbas"><div id="qrEtat">Vise le QR code du wagon.</div><button id="qrStop">Annuler</button></div>`;
  box.classList.remove('hidden');
  document.getElementById('qrStop').onclick = arreterScan;
  const video = box.querySelector('video');
  try {
    qrFlux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
  } catch (e) {
    arreterScan();
    alert(e && e.name === 'NotAllowedError' ? "Autorise l'appareil photo pour cette appli, puis recommence." : "Impossible d'ouvrir l'appareil photo.");
    return;
  }
  video.srcObject = qrFlux;
  await video.play().catch(() => {});
  const detecteur = 'BarcodeDetector' in window ? await BarcodeDetector.getSupportedFormats().then(f => f.includes('qr_code') ? new BarcodeDetector({ formats: ['qr_code'] }) : null).catch(() => null) : null;
  const cv = document.createElement('canvas'), ctx = cv.getContext('2d', { willReadFrequently: true });
  const tour = ++qrBoucle;
  const lire = async () => {
    if (tour !== qrBoucle || !qrFlux) return;
    let txt = null;
    if (video.readyState >= 2) {
      try {
        if (detecteur) { const r = await detecteur.detect(video); if (r.length) txt = r[0].rawValue; }
        else {
          const k = Math.min(1, 800 / video.videoWidth);
          cv.width = Math.round(video.videoWidth * k); cv.height = Math.round(video.videoHeight * k);
          ctx.drawImage(video, 0, 0, cv.width, cv.height);
          const r = jsQR(ctx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
          if (r) txt = r.data;
        }
      } catch (e) {}
    }
    if (txt) await morceauLu(txt);
    if (tour === qrBoucle && qrFlux) setTimeout(lire, 120);
  };
  lire();
}
function arreterScan() {
  qrBoucle++;
  if (qrFlux) qrFlux.getTracks().forEach(t => t.stop());
  qrFlux = null;
  const box = document.getElementById('qrScan');
  box.classList.add('hidden'); box.innerHTML = '';
}
async function morceauLu(txt) {
  const m = txt.match(/^OW1:(\d+)\/(\d+):([^:]+):(.+)$/);
  const etat = document.getElementById('qrEtat');
  if (!m) { if (etat) etat.textContent = "Ce QR code ne vient pas de l'outil OptiWagon."; return; }
  const [, i, nb, id, part] = m;
  if (qrMorceaux.id && qrMorceaux.id !== id) qrMorceaux = {};
  if (!qrMorceaux.id) { qrMorceaux = { id, nb: +nb, parts: {} }; }
  if (qrMorceaux.parts[i]) return;
  qrMorceaux.parts[i] = part;
  if (navigator.vibrate) navigator.vibrate(120);
  const lus = Object.keys(qrMorceaux.parts).length;
  if (lus < qrMorceaux.nb) { etat.textContent = `Code ${lus} / ${qrMorceaux.nb} lu. Scanne le suivant.`; return; }
  const txtComplet = Array.from({ length: qrMorceaux.nb }, (_, k) => qrMorceaux.parts[k + 1]).join('');
  arreterScan();
  try {
    const d = JSON.parse(new TextDecoder().decode(await flux(deB64url(txtComplet), new DecompressionStream('deflate-raw'))));
    appliquerQr(d);
  } catch (e) { alert('QR code illisible ou incomplet. Recommence.'); }
}
// Ajoute la ferme et les fils du QR code au wagon mémorisé (créé s'il n'existe pas encore)
function appliquerQr(d) {
  const m = memLoad(), t = d.t * 60000;
  let w = m[d.s];
  const quand = x => new Date(x).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  if (w && w.meta && w.meta.carteMaj && w.meta.carteMaj > t + 60000
    && !confirm(`Ce téléphone a des circuits plus récents pour le wagon ${d.s} (${quand(w.meta.carteMaj)}) que ce QR code (${quand(t)}). Les remplacer quand même ?`)) return;
  if (!w) w = m[d.s] = { meta: {}, at: Date.now(), saves: [] };
  const mt = w.meta = w.meta || {};
  if (d.f) mt.ferme = d.f;
  if (d.c) mt.conc = d.c;
  mt.circuits = { ...(mt.circuits || {}), ...d.n };
  mt.carte = mt.carte || {};
  for (const n in d.k) {
    const x = d.k[n], vif = new Set(x.v || []), fil = [];
    let la = 0, lo = 0;
    for (let i = 0; i + 1 < x.p.length; i += 2) {
      la += x.p[i]; lo += x.p[i + 1];
      const pt = [la / 1e6, lo / 1e6];
      if (vif.has(fil.length)) pt.push(1);
      fil.push(pt);
    }
    mt.carte[n] = { fond: 'ign', fil };
    if (x.o) mt.carte[n].decal = x.o / 100;
  }
  mt.carteMaj = t;
  w.at = Date.now();
  memSave(m);
  renderMemo();
  const nb = Object.keys(d.k).length;
  alert(`Wagon ${d.s}${d.f ? ' (' + d.f + ')' : ''} : ${nb} circuit${nb > 1 ? 's' : ''} récupéré${nb > 1 ? 's' : ''}.`
    + (w.saves.length ? ' Touche « Ouvrir » sur ce wagon pour voir la carte.' : ' Ouvre maintenant la sauvegarde .ims de ce wagon pour voir les réglages et les plots sur la carte.'));
}

// ---------- accueil : lien vers l'autre version ----------
const URL_WEB = 'https://svtzswjkyz-droid.github.io/Wagon/';
const URL_APK = 'https://github.com/svtzswjkyz-droid/Wagon/releases/download/apk/OptiWagon.apk';
const URL_APK_COURT = 'https://svtzswjkyz-droid.github.io/Wagon/apk';
(function liens() {
  const box = document.getElementById('liens');
  if (window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform()) {
    // appli Android : adresse de la version PC, à s'envoyer
    box.innerHTML = `<div><b>Version PC</b> (dessin des circuits, PDF) : <span class="url">${URL_WEB.replace('https://', '')}</span>
      <br><small>Les mises à jour de l'appli se téléchargent avec Google Chrome : garde-le installé sur le téléphone.</small></div>
      <button id="lienEnv">Envoyer le lien</button>`;
    document.getElementById('lienEnv').onclick = () => {
      const S = Capacitor.Plugins.Share;
      if (S) S.share({ title: 'OptiWagon version PC', url: URL_WEB }).catch(() => {});
    };
  } else {
    // site : téléchargement de l'appli Android (QR code sur PC pour le faire depuis le téléphone)
    box.innerHTML = `<div><b>Appli Android</b> (scan NFC, tour guidé) : <a href="${URL_APK}">télécharger l'APK</a>
      <br><small>${peutEditer ? 'ou scanne ce code avec le téléphone. ' : ''}À ouvrir avec Google Chrome.</small></div>
      ${peutEditer ? `<img src="${qrImage(URL_APK_COURT, 240)}" alt="QR code de téléchargement de l'appli">` : ''}`;
    // écoute du bus CAN : PC avec Chrome seulement (Web Serial)
    if ('serial' in navigator && !/Android/i.test(navigator.userAgent)) box.insertAdjacentHTML('beforebegin', '<div class="liens"><div><b>Écoute CAN</b> (enregistrer ce qui passe sur le bus du wagon) : <a href="ecoute.html">ouvrir la page</a></div></div>');
  }
})();
