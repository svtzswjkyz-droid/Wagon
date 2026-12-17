// Carte des circuits : fond photo aérienne IGN (Géoplateforme, sans clé) ou photo d'un plan,
// trajet du wagon tracé à la main, plots posés selon la distance enregistrée dans la sauvegarde.
// Tout reste sur l'appareil : trajets et positions dans le wagon mémorisé (meta.carte),
// photos de plans et tuiles IGN dans IndexedDB.

// Distance enregistrée dans un plot (champ dist de ims.js) = distance jusqu'au plot suivant, en cm
// (vérifié sur le terrain le 17/12/2026).
const UNITE_M = 0.01;

const IGN_URL = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS'
  + '&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
const IGN_ZMAX = 19;            // au-delà, l'IGN ne fournit plus d'image : on agrandit celles du 19
const COUL = ['#1F3FA6', '#c0392b', '#1e8449', '#8e44ad', '#d68910', '#16a085', '#d35400', '#2c3e50', '#e84393'];
const coul = n => COUL[(n - 1) % COUL.length];

let vue = 'table';              // 'table' ou 'carte'
let carte = null, carteFond = null, calque = null, fondCalque = null;
let mode = null;                // null, 'trace' (ajout de points au trajet) ou 'deplace' (plots déplaçables)
let dejaCadre = '', dernierSuivant = null, popupOuvert = null;
let marqueurs = {};            // 'circuit/plot' -> marqueur, pour passer d'un plot au voisin
let gps = null, gpsCalque = null, gpsVu = false;

const $ = id => document.getElementById(id);

// ---------- données de carte du wagon ----------
function cData() { return meta().carte || {}; }
function cCircuit(n) { return cData()[n] || {}; }
function setCircuit(n, fn) {
  setMeta(x => { x.carte = x.carte || {}; x.carte[n] = x.carte[n] || {}; fn(x.carte[n]); });
}
// Chaque circuit a son fond, la photo aérienne IGN par défaut
function fondDe(n) { const c = cCircuit(n); return c.fond || 'ign'; }
const estPlan = f => f.startsWith('plan:');
const planInfos = () => meta().plans || {};

// ---------- placement des plots le long du trajet ----------
function mesure(a, b) {
  if (estPlan(carteFond)) return Math.hypot(a[0] - b[0], a[1] - b[1]);
  return L.latLng(a).distanceTo(L.latLng(b));
}
function longueur(tr) { let s = 0; for (let k = 1; k < tr.length; k++) s += mesure(tr[k - 1], tr[k]); return s; }
function pointA(tr, d) {
  if (!tr.length) return null;
  if (d <= 0) return tr[0];
  for (let k = 1; k < tr.length; k++) {
    const l = mesure(tr[k - 1], tr[k]);
    if (d <= l) { const t = l ? d / l : 0; return [tr[k - 1][0] + t * (tr[k][0] - tr[k - 1][0]), tr[k - 1][1] + t * (tr[k][1] - tr[k - 1][1])]; }
    d -= l;
  }
  return null;  // trajet trop court
}
// Distance cumulée (m) de chaque plot depuis le plot 0, posé au départ du trajet.
// Le plot i est à la distance du plot i-1 plus la distance enregistrée DANS le plot i-1.
function cumul(plots) {
  const out = [0];
  for (let i = 1; i < plots.length; i++) out.push(out[i - 1] + plots[i - 1].dist * UNITE_M);
  return out;
}
// Position de chaque plot : déplacé à la main, sinon calculé sur le trajet
function positions(n, plots) {
  const cc = cCircuit(n), tr = cc.trajet || [], pos = cc.pos || {}, D = cumul(plots);
  // sur un plan sans échelle, la longueur totale enregistrée est étirée sur le trajet tracé
  const k = estPlan(carteFond) && D[D.length - 1] > 0 && tr.length > 1 ? longueur(tr) / D[D.length - 1] : 1;
  return plots.map((p, i) => {
    if (pos[i]) return { ll: pos[i], main: true };
    const ll = tr.length ? pointA(tr, D[i] * k) : null;
    return ll ? { ll, main: false } : null;
  });
}

// ---------- fonds de carte ----------
// Tuiles IGN : on prend d'abord celle gardée dans l'appareil, sinon on la demande au serveur
const CoucheIGN = L.TileLayer.extend({
  createTile(coords, done) {
    const img = document.createElement('img');
    img.alt = ''; img.setAttribute('role', 'presentation');
    L.DomEvent.on(img, 'load', () => { if (img._url) URL.revokeObjectURL(img._url); this._tileOnLoad(done, img); });
    L.DomEvent.on(img, 'error', L.Util.bind(this._tileOnError, this, done, img));
    const url = this.getTileUrl(coords);
    tuileLire(coords.z + '/' + coords.x + '/' + coords.y)
      .then(b => { if (b) { img._url = URL.createObjectURL(b); img.src = img._url; } else img.src = url; })
      .catch(() => { img.src = url; });
    return img;
  }
});

function construireCarte(fond) {
  if (carte) { carte.remove(); carte = null; }
  stopGps();
  const plan = estPlan(fond);
  carte = L.map('carteMap', plan ? { crs: L.CRS.Simple, minZoom: -4, maxZoom: 3, zoomSnap: 0.25 } : { maxZoom: 21 });
  carteFond = fond;
  if (plan) {
    const id = fond.slice(5), inf = planInfos()[id], url = plansAll()[id];
    const b = [[0, 0], [inf.h, inf.w]];
    fondCalque = L.imageOverlay(url, b).addTo(carte);
    carte.fitBounds(b);
  } else {
    fondCalque = new CoucheIGN(IGN_URL, { maxNativeZoom: IGN_ZMAX, maxZoom: 21, tileSize: 256,
      attribution: '© IGN Géoplateforme' }).addTo(carte);
    // pas de vue ici : cadrer() la donne, sans charger d'abord toute la France
  }
  calque = L.layerGroup().addTo(carte);
  brancherTrace();
  carte.on('popupclose', () => { popupOuvert = null; });
  dejaCadre = '';
}

// ---------- tracé du trajet au doigt ----------
// En mode tracé, un doigt dessine le trajet d'un trait continu (un simple appui ajoute un point),
// deux doigts zooment et déplacent la carte. Chaque trait se raccroche à la fin du trajet existant.
let trait = null, traitLigne = null, annulPile = [];
const rond = ll => [+ll.lat.toFixed(7), +ll.lng.toFixed(7)];
function brancherTrace() {
  const el = carte.getContainer();
  el.addEventListener('pointerdown', e => {
    if (mode !== 'trace' || e.target.closest('.leaflet-control')) return;
    if (trait) { annulerTrait(); return; }          // deuxième doigt : on laisse zoomer
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    trait = { id: e.pointerId, px: [carte.mouseEventToContainerPoint(e)] };
    traitLigne = L.polyline([carte.containerPointToLatLng(trait.px[0])], { color: coul(current), weight: 5, opacity: .9, interactive: false }).addTo(carte);
  });
  el.addEventListener('pointermove', e => {
    if (!trait || e.pointerId !== trait.id) return;
    const p = carte.mouseEventToContainerPoint(e), der = trait.px[trait.px.length - 1];
    if (p.distanceTo(der) < 5) return;
    trait.px.push(p);
    traitLigne.addLatLng(carte.containerPointToLatLng(p));
  });
  const fin = e => {
    if (!trait || e.pointerId !== trait.id) return;
    // trait simplifié (écart de 3 px max) pour garder peu de points ; un appui seul donne un point
    const px = trait.px.length > 2 ? L.LineUtil.simplify(trait.px, 3) : trait.px.slice(0, trait.px.length > 1 && trait.px[0].distanceTo(trait.px[1]) > 10 ? 2 : 1);
    const pts = px.map(p => rond(carte.containerPointToLatLng(p)));
    annulerTrait();
    setCircuit(current, c => { c.fond = carteFond; c.trajet = c.trajet || []; annulPile.push(c.trajet.length); c.trajet.push(...pts); });
    render();
  };
  el.addEventListener('pointerup', fin);
  el.addEventListener('pointercancel', () => annulerTrait());
}
function annulerTrait() {
  if (traitLigne) traitLigne.remove();
  trait = null; traitLigne = null;
}
function modeTrace(on) {
  mode = on ? 'trace' : null;
  annulPile = [];
}

// ---------- dessin ----------
function icone(n, i, cl, petit) {
  const s = petit ? 18 : 38;   // 38 px : se touche avec un gant
  return L.divIcon({ className: '', iconSize: [s, s], iconAnchor: [s / 2, s / 2],
    html: `<div class="pl ${cl}" style="--c:${coul(n)}">${petit ? '' : i}</div>` });
}
function infosPlot(n, i) {
  const plots = saves[+$('selMain').value].circuits[n] || [], p = plots[i];
  const w = Object.values(checks(p, plots, i));
  let dist = '';
  if (p.dist) {
    const ps = positions(n, plots), a = ps[i], b = ps[(i + 1) % plots.length];
    const suiv = i + 1 < plots.length ? i + 1 : 0;
    dist = `<div>Distance enregistrée jusqu'au plot ${suiv} : <b>${(p.dist * UNITE_M).toFixed(2).replace('.', ',')} m</b>`
      + (a && b && !estPlan(carteFond) ? ` · sur la carte : ${mesure(a.ll, b.ll).toFixed(1).replace('.', ',')} m` : '') + '</div>';
  }
  const fait = doneSet(n).has(i);
  return `<div class="bul"><b>${esc(cLabel(n))} · plot ${i}</b>
    <div>${esc(p.type)} · ${p.vitesse}${p.attente ? ' · ' + p.attente + ' s' : ''} · profil ${p.profil} · lame ${p.lame}</div>
    <div>Badge ${p.tel}</div>${dist}
    ${w.length ? `<div class="rem">${w.map(esc).join(' · ')}</div>` : ''}
    <div class="bbtn">${n === current ? `<button data-coche="${i}">${fait ? 'Décocher' : 'Marquer vérifié'}</button>` : `<button data-voir="${n}">Voir ce circuit</button>`}</div>
    <div class="bnav">${i > 0 ? `<button data-aller="${i - 1}">◀ Plot ${i - 1}</button>` : '<span></span>'}${i < plots.length - 1 ? `<button data-aller="${i + 1}">Plot ${i + 1} ▶</button>` : ''}</div></div>`;
}
function ouvrirBulle(m, n, i) {
  popupOuvert = n + '/' + i;
  m.bindPopup(infosPlot(n, i), { maxWidth: 280 }).openPopup();
  const el = m.getPopup().getElement();
  el.querySelector('[data-coche]')?.addEventListener('click', () => { toggleDone(n, i); render(); });
  el.querySelector('[data-voir]')?.addEventListener('click', () => { current = n; carte.closePopup(); render(); });
  // plots voisins : utile quand deux plots se touchent sur la carte (29 cm d'écart par exemple)
  el.querySelectorAll('[data-aller]').forEach(b => b.addEventListener('click', () => {
    const j = +b.dataset.aller, v = marqueurs[n + '/' + j];
    if (!v) { alert('Le plot ' + j + " n'est pas encore sur la carte."); return; }
    carte.closePopup(); ouvrirBulle(v, n, j);
  }));
}

function dessiner() {
  if (!carte) return;
  const garde = popupOuvert;   // la bulle ouverte se ferme quand on retire les plots : on la rouvrira
  calque.clearLayers();
  marqueurs = {};
  const s = saves[+$('selMain').value];
  const nums = Object.keys(s.circuits).map(Number).filter(n => fondDe(n) === carteFond);
  // le circuit affiché en dernier, pour qu'il passe au-dessus des autres
  nums.sort((a, b) => (a === current) - (b === current) || a - b);
  const nx = guide ? nextExpected() : -1;
  const horsCarte = [];
  for (const n of nums) {
    const cur = n === current, plots = s.circuits[n], tr = cCircuit(n).trajet || [];
    if (tr.length > 1) L.polyline(tr, { color: coul(n), weight: cur ? 5 : 3, opacity: cur ? .9 : .5, dashArray: cur ? null : '6 6', interactive: false }).addTo(calque);
    if (cur && mode === 'trace') tr.slice(0, 1).forEach((ll, k) => L.circleMarker(ll, { radius: 7, color: '#fff', weight: 2, fillColor: coul(n), fillOpacity: 1, interactive: false }).addTo(calque));
    const done = doneSet(n), ps = positions(n, plots);
    ps.forEach((x, i) => {
      if (!x) { if (cur) horsCarte.push(i); return; }
      const cl = [cur ? 'cur' : 'autre', done.has(i) ? 'ok' : '', cur && i === nx ? 'next' : '', x.main ? 'main' : ''].join(' ');
      const m = L.marker(x.ll, { icon: icone(n, i, cl, !cur), draggable: cur && mode === 'deplace', interactive: mode !== 'trace', zIndexOffset: cur ? (i === nx ? 2000 : 1000) : 0, keyboard: false }).addTo(calque);
      marqueurs[n + '/' + i] = m;
      m.on('click', () => ouvrirBulle(m, n, i));
      m.on('dragend', () => { const ll = m.getLatLng(); setCircuit(n, c => { (c.pos = c.pos || {})[i] = [+ll.lat.toFixed(7), +ll.lng.toFixed(7)]; }); dessiner(); });
      if (garde === n + '/' + i) ouvrirBulle(m, n, i);
    });
  }
  // état et aide
  const plots = s.circuits[current] || [], tr = cCircuit(current).trajet || [];
  let msg = '';
  if (mode === 'trace') msg = tr.length ? `${estPlan(carteFond) ? 'Trajet commencé' : 'Trajet : ' + Math.round(longueur(tr)) + ' m'}. Continue au doigt, le trait repart du bout du trajet.`
    : 'Dessine le trajet du wagon au doigt, d\'un trait, en partant du plot 0 (station) dans son sens de marche. Deux doigts pour zoomer ou déplacer la carte.';
  else if (mode === 'deplace') msg = 'Fais glisser un plot du circuit à sa vraie place. Il reste à cet endroit, même si tu retraces le trajet.';
  else if (!tr.length && !Object.keys(cCircuit(current).pos || {}).length) msg = estPlan(carteFond) ? 'Touche « Dessiner le trajet » pour dessiner le parcours du wagon sur le plan.'
    : 'Touche « Ma position » ou colle les coordonnées GPS de la ferme, zoome dessus puis « Dessiner le trajet ».';
  if (horsCarte.length && tr.length) {
    const D = cumul(plots), reste = D[horsCarte[0]] - longueur(tr);
    msg += ` ${horsCarte.length} plot${horsCarte.length > 1 ? 's' : ''} pas encore sur la carte` + (estPlan(carteFond) ? '.' : ` : trajet trop court d'environ ${Math.max(1, Math.round(reste))} m.`);
  }
  $('cMsg').textContent = msg.trim();
  // tour guidé : la carte suit le prochain plot
  if (guide && nx >= 0 && nx !== dernierSuivant) {
    const x = positions(current, plots)[nx];
    if (x) carte.panTo(x.ll, { animate: true });
  }
  dernierSuivant = guide ? nx : null;
}

// Cadrage au premier affichage d'un circuit
function cadrer() {
  const cle = serial + '/' + current + '/' + carteFond;
  if (dejaCadre === cle) return;
  dejaCadre = cle;
  const s = saves[+$('selMain').value], pts = [];
  const ajoute = n => { const plots = s.circuits[n] || []; (cCircuit(n).trajet || []).forEach(x => pts.push(x)); positions(n, plots).forEach(x => x && pts.push(x.ll)); };
  ajoute(current);
  if (!pts.length) Object.keys(s.circuits).map(Number).filter(n => fondDe(n) === carteFond).forEach(ajoute);
  if (pts.length === 1) carte.setView(pts[0], estPlan(carteFond) ? 0 : 18);
  else if (pts.length) carte.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: estPlan(carteFond) ? 2 : 19 });
  else if (!carte._loaded) carte.setView([46.6, 2.4], 6);
}

// ---------- barre d'outils ----------
function majOutils() {
  const plan = estPlan(carteFond), plans = planInfos();
  $('cFond').innerHTML = `<option value="ign">Photo aérienne IGN</option>`
    + Object.keys(plans).map(id => `<option value="plan:${id}">Plan : ${esc(plans[id].nom)}</option>`).join('')
    + `<option value="+">Importer une photo de plan…</option>`;
  $('cFond').value = carteFond;
  $('cIgn').classList.toggle('hidden', plan);
  $('cPlanDel').classList.toggle('hidden', !plan);
  $('cTrace').classList.toggle('on', mode === 'trace');
  $('cTrace').textContent = mode === 'trace' ? 'Fini' : 'Dessiner le trajet';
  $('cDep').classList.toggle('on', mode === 'deplace');
  $('cDep').textContent = mode === 'deplace' ? 'Fini' : 'Déplacer des plots';
  const cc = cCircuit(current);
  $('cUndo').classList.toggle('hidden', mode !== 'trace' || !(cc.trajet || []).length);
  $('cAuto').classList.toggle('hidden', !Object.keys(cc.pos || {}).length);
  $('cEff').classList.toggle('hidden', !(cc.trajet || []).length && !Object.keys(cc.pos || {}).length);
  $('cGps').classList.toggle('on', !!gps);
  $('cLeg').innerHTML = Object.keys(saves[+$('selMain').value].circuits).map(Number)
    .filter(n => fondDe(n) === carteFond)
    .map(n => `<span class="${n === current ? 'on' : ''}" data-n="${n}"><i style="background:${coul(n)}"></i>${esc(cLabel(n))}</span>`).join('');
  $('cLeg').querySelectorAll('[data-n]').forEach(x => x.onclick = () => { current = +x.dataset.n; render(); });
}

// Appelé à la fin de chaque render() de app.js
function carteRendu() {
  // circuit masqué par les contrôles du fichier : on reste sur le message, pas de carte
  const masque = !!(saves[+$('selMain').value].bloques || {})[current];
  const voirCarte = vue === 'carte' && !masque;
  $('vTab').classList.toggle('on', vue === 'table');
  $('vLots').classList.toggle('on', vue === 'lots');
  $('vCarte').classList.toggle('on', vue === 'carte');
  $('panel').classList.toggle('hidden', voirCarte);
  $('carteBox').classList.toggle('hidden', !voirCarte);
  if (!voirCarte) { mode = null; return; }
  const f = fondDe(current);
  if (!carte || f !== carteFond) { mode = null; construireCarte(f); }
  else carte.invalidateSize();
  cadrer();
  // en mode tracé, un doigt dessine : la carte ne se déplace qu'à deux doigts
  if (mode === 'trace') carte.dragging.disable(); else carte.dragging.enable();
  // sans ça, le navigateur prend le doigt pour faire défiler la page et coupe le trait
  carte.getContainer().classList.toggle('trace', mode === 'trace');
  majOutils();
  dessiner();
  majCache();
}
// Nouveau wagon ouvert : on repart d'une carte neuve
function carteReset() {
  if (carte) { carte.remove(); carte = null; }
  stopGps(); carteFond = null; mode = null; dejaCadre = ''; popupOuvert = null; dernierSuivant = null;
}

$('vTab').onclick = () => { vue = 'table'; mode = null; render(); };
$('vLots').onclick = () => { vue = 'lots'; mode = null; render(); };
$('vCarte').onclick = () => { vue = 'carte'; render(); $('vCarte').scrollIntoView({ block: 'start', behavior: 'smooth' }); };
$('cTrace').onclick = () => { modeTrace(mode !== 'trace'); render(); };
$('cDep').onclick = () => { mode = mode === 'deplace' ? null : 'deplace'; render(); };
// Annuler : retire le dernier trait dessiné (ou le dernier point s'il n'y a plus de trait en mémoire)
$('cUndo').onclick = () => {
  const n = annulPile.pop();
  setCircuit(current, c => { c.trajet = c.trajet || []; if (n === undefined) c.trajet.pop(); else c.trajet.length = n; });
  render();
};
$('cAuto').onclick = () => { if (confirm('Remettre tous les plots du circuit ' + current + ' à leur place calculée par la distance ?')) { setCircuit(current, c => { delete c.pos; }); render(); } };
$('cEff').onclick = () => { if (confirm('Effacer le trajet et les plots déplacés du circuit ' + current + ' ?')) { setCircuit(current, c => { delete c.trajet; delete c.pos; }); mode = null; render(); } };

// Changement de fond pour le circuit affiché
$('cFond').onchange = e => {
  const v = e.target.value;
  if (v === '+') { e.target.value = carteFond; $('cPlanIn').click(); return; }
  changerFond(v);
};
function changerFond(v) {
  const cc = cCircuit(current);
  if (v === fondDe(current)) return;
  if (((cc.trajet || []).length || Object.keys(cc.pos || {}).length)
    && !confirm('Le trajet du circuit ' + current + ' a été tracé sur l\'autre fond. Il sera effacé. Continuer ?')) { $('cFond').value = carteFond; return; }
  setCircuit(current, c => { c.fond = v; delete c.trajet; delete c.pos; });
  render();
}
// Photo de plan : réduite à 2400 px pour rester légère dans l'appareil et la sauvegarde
$('cPlanIn').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const id = 'p' + Date.now().toString(36);
    const nom = (prompt('Nom de ce plan ?', f.name.replace(/\.[^.]+$/, '')) || 'Plan').trim() || 'Plan';
    planSave(id, c.toDataURL('image/jpeg', 0.8));
    setMeta(x => { x.plans = x.plans || {}; x.plans[id] = { nom, w: c.width, h: c.height }; });
    changerFond('plan:' + id);
  } catch (err) { alert('Impossible de lire cette image.'); }
};
$('cPlanDel').onclick = () => {
  const id = carteFond.slice(5), nom = (planInfos()[id] || {}).nom;
  if (!confirm(`Retirer le plan « ${nom} » ? Les trajets tracés dessus seront effacés.`)) return;
  setMeta(x => {
    delete (x.plans || {})[id];
    for (const n in x.carte || {}) if (x.carte[n].fond === 'plan:' + id) x.carte[n] = { fond: 'ign' };
  });
  // la photo reste si un autre wagon s'en sert encore
  const m = memLoad();
  if (!Object.values(m).some(w => (w.meta && w.meta.plans || {})[id])) planDel(id);
  render();
};

// Aller à des coordonnées GPS collées (ex. depuis Google Maps : 49.2345, 0.0123).
// Lu sur place : rien n'est envoyé, seules les images de la carte sont téléchargées.
function lireCoord(txt) {
  let t = txt.replace(/[NnEe]/g, ' ');
  // écriture française « 49,2345 ; 0,0123 » : la virgule est la décimale s'il n'y a aucun point
  if (!/\d\.\d/.test(t)) t = t.replace(/(\d),(\d)/g, '$1.$2');
  const m = t.match(/(-?\d{1,2}\.\d+)[^\d-]+(-?\d{1,3}\.\d+)/);
  if (!m) return null;
  const lat = +m[1], lng = +m[2];
  return lat > -90 && lat < 90 && lng > -180 && lng < 180 ? [lat, lng] : null;
}
function chercher() {
  const q = $('cQ').value.trim();
  if (!q) return;
  const ll = lireCoord(q);
  if (!ll) { alert('Colle des coordonnées GPS, par exemple 49.2345, 0.0123 (dans Google Maps : appui long sur la ferme, puis copier les chiffres).'); return; }
  carte.setView(ll, 18);
}
$('cGo').onclick = chercher;
$('cQ').onkeydown = e => { if (e.key === 'Enter') chercher(); };

// Position du téléphone (point bleu), utile pour se repérer pendant le tour
function stopGps() {
  if (gps !== null) navigator.geolocation.clearWatch(gps);
  gps = null; gpsVu = false;
  if (gpsCalque) { gpsCalque.remove(); gpsCalque = null; }
}
$('cGps').onclick = () => {
  if (gps !== null) { stopGps(); majOutils(); return; }
  if (!navigator.geolocation) { alert('Position non disponible sur cet appareil.'); return; }
  gps = navigator.geolocation.watchPosition(p => {
    const ll = [p.coords.latitude, p.coords.longitude];
    if (!gpsCalque) gpsCalque = L.layerGroup().addTo(carte);
    gpsCalque.clearLayers();
    L.circle(ll, { radius: p.coords.accuracy, color: '#2e86de', weight: 1, fillOpacity: .12, interactive: false }).addTo(gpsCalque);
    L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2e86de', fillOpacity: 1, interactive: false }).addTo(gpsCalque);
    if (!gpsVu) { gpsVu = true; carte.setView(ll, Math.max(carte.getZoom(), 18)); }
  }, err => { alert(err.code === 1 ? 'Autorise la localisation pour ce site.' : 'Position introuvable.'); stopGps(); majOutils(); },
  { enableHighAccuracy: true, maximumAge: 5000 });
  majOutils();
};

// ---------- photos aériennes gardées dans l'appareil ----------
const ZMIN_CACHE = 14;
function tuilesZone(b) {
  const out = [];
  for (let z = ZMIN_CACHE; z <= IGN_ZMAX; z++) {
    const a = carte.project(b.getNorthWest(), z).divideBy(256).floor(), c = carte.project(b.getSouthEast(), z).divideBy(256).floor();
    for (let x = a.x; x <= c.x; x++) for (let y = a.y; y <= c.y; y++) out.push([z, x, y]);
  }
  return out;
}
async function majCache() {
  if (estPlan(carteFond || 'ign')) { $('cCache').textContent = ''; return; }
  const n = (await tuilesCles()).length;
  $('cCache').textContent = n ? `${n} images aériennes gardées dans l'appareil.` : 'Aucune image aérienne gardée dans l\'appareil.';
  $('cVider').classList.toggle('hidden', !n);
}
$('cHors').onclick = async () => {
  // zone : les trajets IGN de ce wagon avec 150 m de marge, sinon ce qui est à l'écran
  const s = saves[+$('selMain').value], pts = [];
  for (const n in s.circuits) if (fondDe(+n) === 'ign') {
    (cCircuit(n).trajet || []).forEach(x => pts.push(x));
    Object.values(cCircuit(n).pos || {}).forEach(x => pts.push(x));
  }
  let b;
  if (pts.length) {
    const z = L.latLngBounds(pts), nw = z.getNorthWest(), se = z.getSouthEast();
    const dLat = 150 / 111320, dLng = 150 / (111320 * Math.cos(nw.lat * Math.PI / 180));
    b = L.latLngBounds([nw.lat + dLat, nw.lng - dLng], [se.lat - dLat, se.lng + dLng]);
  } else if (carte.getZoom() >= 15) b = carte.getBounds();
  else { alert('Zoome d\'abord sur la ferme (ou trace un trajet), puis recommence.'); return; }
  const deja = new Set(await tuilesCles());
  const liste = tuilesZone(b).filter(t => !deja.has(t.join('/')));
  if (!liste.length) { alert('Cette zone est déjà gardée dans l\'appareil.'); return; }
  if (liste.length > 3000) { alert('Zone trop grande (' + liste.length + ' images). Zoome davantage sur la ferme.'); return; }
  if (!confirm(`Télécharger ${liste.length} images (environ ${Math.max(1, Math.round(liste.length * 15 / 1000))} Mo) pour voir cette zone sans réseau ?`)) return;
  const btn = $('cHors'); btn.disabled = true;
  let ok = 0, ko = 0, i = 0;
  const unAUn = async () => {
    while (i < liste.length) {
      const [z, x, y] = liste[i++];
      try {
        const r = await fetch(IGN_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y), { mode: 'cors' });
        if (!r.ok) throw new Error(r.status);
        await tuileEcrire(z + '/' + x + '/' + y, await r.blob()); ok++;
      } catch (e) { ko++; }
      $('cCache').textContent = `Téléchargement : ${ok + ko} / ${liste.length}…`;
    }
  };
  await Promise.all([1, 2, 3, 4, 5, 6].map(unAUn));
  btn.disabled = false;
  alert(ko ? `${ok} images gardées, ${ko} en échec (réseau ?). Relance pour compléter.` : `Zone gardée : ${ok} images. La carte de la ferme s'affichera sans réseau.`);
  majCache();
};
$('cVider').onclick = async () => {
  if (!confirm('Effacer toutes les images aériennes gardées dans l\'appareil ? Les trajets et plots ne bougent pas.')) return;
  await tuilesVider(); majCache();
};
