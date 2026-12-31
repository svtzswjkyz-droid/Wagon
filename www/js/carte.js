// Carte des circuits : fond photo aérienne IGN (Géoplateforme, sans clé) ou photo d'un plan.
// Chaque circuit a son fil enterré, dessiné clic par clic sur PC (points lissés en courbe,
// Maj+clic pour un angle vif). Les plots se posent seuls le long du fil, à la distance
// enregistrée dans la sauvegarde. Sur le téléphone, la carte est en lecture seule.
// Tout reste sur l'appareil : fils dans le wagon mémorisé (meta.carte), photos et tuiles dans IndexedDB.

// Distance enregistrée dans un plot (champ dist de ims.js) = distance jusqu'au plot suivant, en cm
// (vérifié sur le terrain le 17/12/2026).
const UNITE_M = 0.01;

const IGN_URL = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS'
  + '&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
const IGN_ZMAX = 19;            // au-delà, l'IGN ne fournit plus d'image : on agrandit celles du 19
const COUL = ['#1F3FA6', '#c0392b', '#1e8449', '#8e44ad', '#d68910', '#16a085', '#d35400', '#2c3e50', '#e84393'];
const coul = n => COUL[(n - 1) % COUL.length];

// Le fil ne se modifie que sur un ordinateur (souris), jamais dans l'appli Android ni au doigt
const peutEditer = !(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform())
  && window.matchMedia && matchMedia('(pointer: fine)').matches && matchMedia('(hover: hover)').matches;

let vue = 'table';              // 'table', 'carte', 'lots', 'distribution', 'historique' ou 'reference'
let carte = null, carteFond = null, calque = null, fondCalque = null;
let edition = false;            // PC : modification du fil du circuit affiché
let dejaCadre = '', dernierSuivant = null, popupOuvert = null;
let marqueurs = {};            // 'circuit/plot' -> marqueur, pour passer d'un plot au voisin
let gps = null, gpsCalque = null, gpsVu = false;
let annul = [];
let modeMesure = false, mesure = { a: null, b: null }, mesCalque = null;   // outil Mesurer (PC)                 // pile d'annulation : { n, avant } (copie des données du circuit)

const $ = id => document.getElementById(id);

// ---------- données de carte du wagon ----------
// carte[n] = { fond, fil:[[lat,lng] ou [lat,lng,1] si angle vif], decal:m }
// Le wagon revient toujours à la station : le fil est toujours une boucle (le dernier point rejoint le premier).
// decal = position de la station (plot 0) le long du fil, en mètres depuis le premier point.
function cData() { return meta().carte || {}; }
function cCircuit(n) { return cData()[n] || {}; }
function setCircuit(n, fn) {
  setMeta(x => { x.carte = x.carte || {}; x.carte[n] = x.carte[n] || {}; fn(x.carte[n]); });
}
function fondDe(n) { const c = cCircuit(n); return c.fond || 'ign'; }
const estPlan = f => (f || '').startsWith('plan:');
const planInfos = () => meta().plans || {};
// Fil du circuit. Un ancien trajet tracé au doigt est repris tel quel, en angles vifs.
function filDe(n) {
  const c = cCircuit(n);
  if (c.fil) return c.fil;
  if (c.trajet && c.trajet.length) return c.trajet.map(ll => [ll[0], ll[1], 1]);
  return [];
}
// Modification du fil avec mémoire pour Ctrl+Z
function modifier(n, fn) {
  const avant = JSON.stringify(cCircuit(n));
  annul.push({ n, avant });
  if (annul.length > 200) annul.shift();
  setCircuit(n, c => {
    if (!c.fil) { c.fil = filDe(n); }
    delete c.trajet; delete c.pos;      // anciennes données du tracé au doigt
    c.fond = c.fond || carteFond;
    fn(c);
  });
  setMeta(x => { x.carteMaj = Date.now(); });     // date des fils, reprise dans le QR code
}
function annuler() {
  const a = annul.pop();
  if (!a) return;
  setCircuit(a.n, c => { for (const k of Object.keys(c)) delete c[k]; Object.assign(c, JSON.parse(a.avant)); });
  current = a.n;
  render();
}

// ---------- géométrie ----------
// Repère local en mètres (x vers l'est, y vers le nord) autour d'un point de la ferme.
// Sur un plan importé, l'unité est le pixel de l'image.
function repere(fond, ref) {
  if (estPlan(fond)) return { xy: ll => [ll[1], ll[0]], ll: p => [p[1], p[0]] };
  const f = ref[0] * Math.PI / 180;
  const my = 111132.954 - 559.822 * Math.cos(2 * f) + 1.175 * Math.cos(4 * f);
  const mx = 111412.84 * Math.cos(f) - 93.5 * Math.cos(3 * f);
  return { xy: ll => [(ll[1] - ref[1]) * mx, (ll[0] - ref[0]) * my], ll: p => [ref[0] + p[1] / my, ref[1] + p[0] / mx] };
}
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Courbe lissée passant par les points du fil (Catmull-Rom centripète : pas de boucle parasite
// dans les virages serrés). Un point en angle vif coupe le lissage : le fil y repart en ligne droite.
// Renvoie la courbe échantillonnée tous les 20 cm environ, avec la longueur cumulée.
function courbe(P, vif, boucle) {
  const m = P.length, pts = [], seg = [], s = [];
  if (!m) return { pts, seg, s, L: 0 };
  if (m === 1) return { pts: [P[0]], seg: [0], s: [0], L: 0 };
  const ferme = boucle && m >= 3, nseg = ferme ? m : m - 1;
  const at = i => P[(i + m) % m];
  for (let i = 0; i < nseg; i++) {
    const p1 = at(i), p2 = at(i + 1);
    const avant = ferme || i > 0, apres = ferme || i + 2 < m;
    const p0 = avant && !vif[i] ? at(i - 1) : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
    const p3 = apres && !vif[(i + 1) % m] ? at(i + 2) : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
    const d = (a, b) => Math.max(Math.sqrt(dist2(a, b)), 1e-4);
    const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
    const nb = Math.min(400, Math.max(2, Math.ceil(dist2(p1, p2) / 0.2)));
    for (let k = i === 0 ? 0 : 1; k <= nb; k++) {
      const t = t1 + (t2 - t1) * k / nb;
      const L = (a, b, ta, tb) => [(tb - t) / (tb - ta) * a[0] + (t - ta) / (tb - ta) * b[0], (tb - t) / (tb - ta) * a[1] + (t - ta) / (tb - ta) * b[1]];
      const A1 = L(p0, p1, t0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3);
      const B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3);
      pts.push(L(B1, B2, t1, t2)); seg.push(i);
    }
  }
  s.push(0);
  for (let k = 1; k < pts.length; k++) s.push(s[k - 1] + dist2(pts[k - 1], pts[k]));
  return { pts, seg, s, L: s[s.length - 1], ferme };
}
// Point de la courbe à l'abscisse d (mètres depuis le début du fil), avec la direction
function surCourbe(C, d) {
  const { pts, s } = C;
  if (pts.length < 2 || d < 0 || d > C.L) return null;
  let lo = 0, hi = s.length - 1;
  while (hi - lo > 1) { const mi = (lo + hi) >> 1; if (s[mi] <= d) lo = mi; else hi = mi; }
  const l = s[hi] - s[lo], t = l ? (d - s[lo]) / l : 0;
  const a = pts[lo], b = pts[hi];
  return { p: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], dir: Math.atan2(b[1] - a[1], b[0] - a[0]) };
}
// Point de la courbe le plus proche de p : abscisse, écart et n° du segment entre deux points du fil
// s0 (facultatif) : abscisse actuelle. L'aller et le retour du fil passent souvent tout près l'un de
// l'autre : on garde la branche la plus proche de s0 le long du fil, sauf si l'autre est nettement plus près.
function projeter(C, p, s0) {
  let best = { d: Infinity, s: 0, seg: 0, sc: Infinity };
  for (let k = 1; k < C.pts.length; k++) {
    const a = C.pts[k - 1], b = C.pts[k], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2)) : 0;
    const q = [a[0] + t * vx, a[1] + t * vy], d = dist2(p, q);
    const sk = C.s[k - 1] + t * Math.sqrt(l2);
    let sc = d;
    if (s0 !== undefined && C.L > 0) { const ds = Math.abs(sk - s0) % C.L; sc += 0.1 * Math.min(ds, C.L - ds); }
    if (sc < best.sc) best = { d, s: sk, seg: C.seg[k], sc };
  }
  return best;
}

// Distance cumulée (m) de chaque plot depuis la station. Le plot i est à la distance du plot i-1
// plus la distance enregistrée DANS le plot i-1. tot = tour complet (dernier plot -> station compris).
function cumul(plots) {
  const out = [0];
  for (let i = 1; i < plots.length; i++) out.push(out[i - 1] + plots[i - 1].dist * UNITE_M);
  return out;
}
const longueurEnregistree = plots => plots.reduce((a, p) => a + p.dist * UNITE_M, 0);

// Géométrie complète d'un circuit sur son fond : courbe, échelle et position de chaque plot
function geometrie(n, plots, fond) {
  fond = fond || fondDe(n);
  const fil = filDe(n), c = cCircuit(n);
  const R = repere(fond, fil[0] || [0, 0]);
  const C = courbe(fil.map(R.xy), fil.map(x => !!x[2]), true);
  const D = cumul(plots), tot = longueurEnregistree(plots);
  // sur un plan sans échelle, le circuit enregistré est étiré sur toute la longueur du fil
  const ref = C.ferme ? tot : D[D.length - 1];
  // sur un plan sans échelle : étirement ; sur la photo : tare du wagon (mètres réels / mètres de la carte)
  const k = estPlan(fond) ? (ref > 0 && C.L > 0 ? C.L / ref : 1) : 1 / (meta().tare || 1);
  const decal = c.decal || 0;
  const S = abscisses(plots, D, tot, k, C, c.ancres, decal);
  const pos = S.map(d => {
    if (C.ferme && C.L > 0) d = ((d % C.L) + C.L) % C.L;
    const q = surCourbe(C, d);
    return q ? { ll: R.ll(q.p), s: d } : null;
  });
  return { R, C, D, k, pos, fil, tot, decal, ancres: c.ancres || {} };
}
// Abscisse (le long du fil) de chaque plot.
// Sans calage : station à « decal », puis les distances enregistrées.
// Avec des plots calés (tirés à la main à leur vraie place) : chaque plot calé reste où il a été posé,
// et les plots entre deux calages se répartissent entre eux au prorata des distances enregistrées.
// Le circuit étant une boucle, le dernier calage et le premier se rejoignent en passant par la station.
function abscisses(plots, D, tot, k, C, ancres, decal) {
  const A = Object.keys(ancres || {}).map(Number).filter(i => i < plots.length).sort((a, b) => a - b)
    .map(i => ({ i, d: D[i], s: ancres[i] }));
  if (!A.length) return D.map(x => (decal + x) * k);
  const L = C.L || 0;
  if (C.ferme && L > 0) for (let j = 1; j < A.length; j++) while (A[j].s < A[j - 1].s) A[j].s += L;
  const entre = (a, b, d) => b.d === a.d ? a.s : a.s + (d - a.d) / (b.d - a.d) * (b.s - a.s);
  const boucle = C.ferme && L > 0 && tot > 0;
  const premier = A[0], dernier = A[A.length - 1];
  return D.map((d, i) => {
    if (i < premier.i) return boucle ? entre({ d: dernier.d - tot, s: dernier.s - L }, premier, d) : premier.s - (premier.d - d) * k;
    if (i > dernier.i) return boucle ? entre(dernier, { d: premier.d + tot, s: premier.s + L }, d) : dernier.s + (d - dernier.d) * k;
    for (let j = 0; j + 1 < A.length; j++) if (i <= A[j + 1].i) return entre(A[j], A[j + 1], d);
    return dernier.s;
  });
}

// Ancienne API, gardée pour le reste de l'outil : position des plots du circuit n
function positions(n, plots) { return geometrie(n, plots).pos; }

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
  carte = L.map('carteMap', plan ? { crs: L.CRS.Simple, minZoom: -4, maxZoom: 4, zoomSnap: 0.25 }
    : { maxZoom: 22, zoomSnap: 0.5, wheelPxPerZoomLevel: 80 });
  carteFond = fond;
  if (plan) {
    const id = fond.slice(5), inf = planInfos()[id], url = plansAll()[id];
    const b = [[0, 0], [inf.h, inf.w]];
    fondCalque = L.imageOverlay(url, b).addTo(carte);
    carte.fitBounds(b);
  } else {
    fondCalque = new CoucheIGN(IGN_URL, { maxNativeZoom: IGN_ZMAX, maxZoom: 22, tileSize: 256,
      attribution: '© IGN Géoplateforme' }).addTo(carte);
  }
  calque = L.layerGroup().addTo(carte);
  mesCalque = L.layerGroup().addTo(carte);
  mesure = { a: null, b: null };
  carte.on('popupclose', () => { popupOuvert = null; });
  carte.on('click', clicCarte);
  carte.getContainer().addEventListener('contextmenu', e => { if (edition) e.preventDefault(); });
  dejaCadre = '';
}

// ---------- édition du fil (PC) ----------
// Clic sur la photo : nouveau point au bout du fil (Maj+clic : angle vif)
function clicCarte(e) {
  if (modeMesure) { clicMesure(e); return; }
  if (!edition) return;
  const ll = [+e.latlng.lat.toFixed(8), +e.latlng.lng.toFixed(8)];
  modifier(current, c => { c.fil.push(e.originalEvent.shiftKey ? [...ll, 1] : ll); });
  render();
}
// Clic sur le fil : point inséré à cet endroit
function insererSurFil(n, latlng, vif) {
  const g = geometrie(n, saves[+$('selMain').value].circuits[n] || []);
  const ll = [+latlng.lat.toFixed(8), +latlng.lng.toFixed(8)];
  const pr = projeter(g.C, g.R.xy(ll));
  modifier(n, c => { c.fil.splice(pr.seg + 1, 0, vif ? [...ll, 1] : ll); });
  render();
}
function modeEdition(on) {
  edition = !!on && peutEditer;
  if (edition && modeMesure) { modeMesure = false; mesure = { a: null, b: null }; if (mesCalque) mesCalque.clearLayers(); }
  if (carte) carte.closePopup();
}
document.addEventListener('keydown', e => {
  if (vue !== 'carte' || !peutEditer || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); annuler(); }
  else if (e.key === 'Escape' && edition) { modeEdition(false); render(); }
});

// ---------- dessin ----------
// Plot = petit point de la couleur du circuit, posé sur le fil, sans numéro (le numéro est dans la bulle).
// La zone cliquable est plus grande que le point, pour viser facilement.
function icone(n, i, cl, petit) {
  const s = petit ? 14 : (peutEditer ? 22 : 30);
  return L.divIcon({ className: 'plz', iconSize: [s, s], iconAnchor: [s / 2, s / 2],
    html: `<div class="pl ${cl}" style="--c:${coul(n)}" title="Plot ${i}"></div>` });
}
function iconePoint(k, vif, premier) {
  return L.divIcon({ className: '', iconSize: [14, 14], iconAnchor: [7, 7],
    html: `<div class="pf${vif ? ' vif' : ''}${premier ? ' prem' : ''}" title="Point ${k + 1}${vif ? ' (angle vif)' : ''}"></div>` });
}
function iconeFleche(n, angle) {
  return L.divIcon({ className: '', iconSize: [16, 16], iconAnchor: [8, 8],
    html: `<div class="fl" style="--c:${coul(n)};transform:rotate(${-angle}rad)"></div>` });
}
function infosPlot(n, i) {
  const plots = saves[+$('selMain').value].circuits[n] || [], p = plots[i];
  const w = Object.values(checks(p, plots, i));
  const suiv = i + 1 < plots.length ? i + 1 : 0;
  const dist = p.dist ? `<div>Distance jusqu'au plot ${suiv} : <b>${(p.dist * UNITE_M).toFixed(2).replace('.', ',')} m</b></div>` : '';
  const fait = doneSet(n).has(i);
  const lots = (saves[+$('selMain').value].lots || []).filter(l => l.circuit === n && l.debut <= i && i <= l.fin).map(l => l.n);
  return `<div class="bul"><b>${esc(cLabel(n))} · plot ${i}</b>
    <div>${esc(typeAffiche(p, plots, i))} · ${p.vitesse}${p.attente ? ' · ' + p.attente + ' s' : ''} · profil ${p.profil} · lame ${p.lame}</div>
    ${lots.length ? `<div>Lot ${lots.join(', ')}</div>` : ''}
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
  el.querySelectorAll('[data-aller]').forEach(b => b.addEventListener('click', () => {
    const j = +b.dataset.aller, v = marqueurs[n + '/' + j];
    if (!v) { alert('Le plot ' + j + " n'est pas encore sur la carte."); return; }
    carte.closePopup(); ouvrirBulle(v, n, j);
  }));
}
const estLot = p => p.type === 'Lot';

// Flèches du sens de marche, une tous les ~ 60 px à l'écran
function fleches(n, g) {
  if (g.C.L <= 0) return;
  const mpp = estPlan(carteFond) ? 1 / Math.pow(2, carte.getZoom())
    : 40075016 * Math.cos(carte.getCenter().lat * Math.PI / 180) / Math.pow(2, carte.getZoom() + 8);
  const pas = Math.max(mpp * 90, 2);
  for (let d = pas / 2; d < g.C.L; d += pas) {
    const q = surCourbe(g.C, d);
    if (q) L.marker(g.R.ll(q.p), { icon: iconeFleche(n, q.dir), interactive: false, keyboard: false }).addTo(calque);
  }
}

function dessiner() {
  if (!carte) return;
  const garde = popupOuvert;
  calque.clearLayers();
  marqueurs = {}; apercuLigne = null;
  const s = saves[+$('selMain').value];
  const nums = Object.keys(s.circuits).map(Number).filter(n => fondDe(n) === carteFond);
  nums.sort((a, b) => (a === current) - (b === current) || a - b);   // circuit affiché par-dessus
  const nx = guide ? nextExpected() : -1;
  let gCur = null;
  for (const n of nums) {
    const cur = n === current, plots = s.circuits[n], g = geometrie(n, plots, carteFond);
    if (cur) gCur = g;
    if (g.C.pts.length > 1) {
      const ligne = L.polyline(g.C.pts.map(g.R.ll), { color: coul(n), weight: cur ? 5 : 3, opacity: cur ? .95 : .6,
        interactive: cur && edition, bubblingMouseEvents: false, className: cur && edition ? 'fil-edit' : '' }).addTo(calque);
      if (cur && edition) ligne.on('click', e => insererSurFil(n, e.latlng, e.originalEvent.shiftKey));
      if (cur) fleches(n, g);
    }
    // points du fil, en édition seulement
    if (cur && edition) g.fil.forEach((ll, k) => {
      const m = L.marker(ll, { icon: iconePoint(k, !!ll[2], k === 0), draggable: true, zIndexOffset: 3000, keyboard: false, bubblingMouseEvents: false }).addTo(calque);
      m.on('click', e => {
        if (e.originalEvent.shiftKey) { modifier(n, c => { const p = c.fil[k]; c.fil[k] = p[2] ? [p[0], p[1]] : [p[0], p[1], 1]; }); render(); }
      });
      m.on('contextmenu', e => { L.DomEvent.preventDefault(e.originalEvent); modifier(n, c => { c.fil.splice(k, 1); }); render(); });
      m.on('drag', () => apercu(n, plots, k, m.getLatLng()));
      m.on('dragend', () => { const q = m.getLatLng(); modifier(n, c => { c.fil[k] = [+q.lat.toFixed(8), +q.lng.toFixed(8), ...(c.fil[k][2] ? [1] : [])]; }); render(); });
    });
    const done = doneSet(n), chg = chargementDe(plots);
    g.pos.forEach((x, i) => {
      if (!x) return;
      const p = plots[i];
      const cl = [cur ? 'cur' : 'autre', estLot(p) ? 'lot' : '', cur && g.ancres[i] !== undefined ? 'ancre' : '', i === 0 ? 'sta' : '', i > 0 && i === chg ? 'charg' : '', done.has(i) ? 'ok' : '', cur && i === nx ? 'next' : ''].join(' ');
      const m = L.marker(x.ll, { icon: icone(n, i, cl, !cur), draggable: cur && edition, zIndexOffset: cur ? (i === nx ? 2000 : 1000) : 0, keyboard: false }).addTo(calque);
      marqueurs[n + '/' + i] = m;
      m.on('click', () => ouvrirBulle(m, n, i));
      if (cur && edition) {
        m.on('dragstart', () => carte.closePopup());
        m.on('drag', () => recaler(n, plots, i, m.getLatLng(), true));
        m.on('dragend', () => recaler(n, plots, i, m.getLatLng(), false));
        m.on('contextmenu', e => { L.DomEvent.preventDefault(e.originalEvent); if (g.ancres[i] !== undefined) decaler(n, i); });
      }
      if (garde === n + '/' + i) ouvrirBulle(m, n, i);
    });
  }
  majMessage(s, gCur);
  if (guide && nx >= 0 && nx !== dernierSuivant && gCur) {
    const x = gCur.pos[nx];
    if (x) carte.panTo(x.ll, { animate: true });
  }
  dernierSuivant = guide ? nx : null;
}

// Pendant qu'on glisse un point du fil : courbe et plots suivent sans tout redessiner
let apercuLigne = null;
function apercu(n, plots, k, q) {
  const fil = filDe(n).map(x => x.slice());
  fil[k] = [q.lat, q.lng, ...(fil[k][2] ? [1] : [])];
  const c = cCircuit(n), R = repere(carteFond, fil[0]);
  const C = courbe(fil.map(R.xy), fil.map(x => !!x[2]), true);
  if (apercuLigne) apercuLigne.remove();
  apercuLigne = L.polyline(C.pts.map(R.ll), { color: '#fff', weight: 2, dashArray: '4 4', interactive: false }).addTo(calque);
}

// Un plot glissé à la main : on cherche où il tombe sur le fil, et tout le circuit
// (station comprise) glisse le long du fil pour que ce plot soit à cet endroit.
function recaler(n, plots, i, latlng, vif) {
  const g = geometrie(n, plots, carteFond);
  if (g.C.L <= 0) return;
  const pr = projeter(g.C, g.R.xy([latlng.lat, latlng.lng]), g.pos[i] ? g.pos[i].s : undefined);
  const ancres = { ...g.ancres, [i]: pr.s };
  if (vif) {
    // aperçu : les autres plots suivent pendant qu'on tire
    const S = abscisses(plots, g.D, g.tot, g.k, g.C, ancres, g.decal);
    plots.forEach((p, j) => {
      if (j === i) return;
      let d = S[j];
      if (g.C.ferme) d = ((d % g.C.L) + g.C.L) % g.C.L;
      const q = surCourbe(g.C, d), m = marqueurs[n + '/' + j];
      if (m) { if (q) { m.setLatLng(g.R.ll(q.p)); m.setOpacity(1); } else m.setOpacity(0); }
    });
    return;
  }
  modifier(n, c => { c.ancres = c.ancres || {}; c.ancres[i] = Math.round(pr.s * 1000) / 1000; delete c.decal; });
  render();
}
function decaler(n, i) {
  modifier(n, c => { if (c.ancres) { delete c.ancres[i]; if (!Object.keys(c.ancres).length) delete c.ancres; } });
  render();
}

function majMessage(s, g) {
  const plots = s.circuits[current] || [];
  const tot = longueurEnregistree(plots), plan = estPlan(carteFond);
  const m = v => v.toFixed(1).replace('.', ',') + ' m';
  let msg = '';
  if (edition) msg = (g && g.fil.length ? '' : 'Pars de la station : ')
    + 'clic = point du circuit dans le sens du wagon · Maj+clic = angle vif · clic sur le circuit = point ajouté · clic droit sur un point = supprimé · plot tiré à sa vraie place = plot calé (les plots entre deux calages se répartissent) · clic droit sur un plot calé = décalé · Ctrl+Z annule.';
  else if (!g || g.fil.length < 2) msg = peutEditer
    ? (plan ? 'Touche « Dessiner le circuit » pour dessiner le parcours du wagon sur le plan.' : 'Tape l\'adresse ou le lieu-dit de la ferme (ou ses coordonnées GPS), zoome sur la station puis « Dessiner le circuit ».')
    : 'Ce circuit n\'est pas encore dessiné. Il se dessine sur ordinateur, dans la version web.';
  $('cMsg').textContent = msg.trim();
  $('cMsg').classList.toggle('hidden', !msg.trim());
}

// Cadrage au premier affichage d'un circuit
function cadrer() {
  const cle = serial + '/' + current + '/' + carteFond;
  if (dejaCadre === cle) return;
  dejaCadre = cle;
  const s = saves[+$('selMain').value], pts = [];
  const ajoute = n => { filDe(n).forEach(x => pts.push([x[0], x[1]])); };
  ajoute(current);
  if (!pts.length) Object.keys(s.circuits).map(Number).filter(n => fondDe(n) === carteFond).forEach(ajoute);
  if (pts.length === 1) carte.setView(pts[0], estPlan(carteFond) ? 0 : 19);
  else if (pts.length) carte.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: estPlan(carteFond) ? 2 : 20 });
  else if (!carte._loaded) carte.setView([46.6, 2.4], 6);
}

// ---------- barre d'outils ----------
function majOutils() {
  const plan = estPlan(carteFond), plans = planInfos();
  $('cFond').innerHTML = `<option value="ign">Photo aérienne IGN</option>`
    + Object.keys(plans).map(id => `<option value="plan:${id}">Plan : ${esc(plans[id].nom)}</option>`).join('')
    + (peutEditer ? `<option value="+">Importer une photo de plan…</option>` : '');
  $('cFond').value = carteFond;
  $('cFond').classList.toggle('hidden', !peutEditer && !Object.keys(plans).length);
  $('cFond').disabled = !peutEditer;
  // coordonnées GPS : seulement sur PC, pour trouver la ferme tant qu'aucun fil n'est dessiné
  const unFil = Object.keys(saves[+$('selMain').value].circuits).some(n => filDe(+n).length);
  $('cIgn').classList.toggle('hidden', plan || !peutEditer || unFil);
  $('cPlanDel').classList.toggle('hidden', !plan || !peutEditer);
  const cc = cCircuit(current), fil = filDe(current);
  $('cOutils').classList.toggle('hidden', !peutEditer);
  $('cEdit').classList.toggle('on', edition);
  $('cMes').classList.toggle('on', modeMesure);
  $('cMes').textContent = modeMesure ? 'Fin de la mesure' : 'Mesurer';
  $('cMes').classList.toggle('hidden', estPlan(carteFond));
  $('mesBox').classList.toggle('hidden', !modeMesure || estPlan(carteFond));
  $('cAide').classList.toggle('hidden', !peutEditer || !aideOuverte);
  $('cAideBtn').classList.toggle('on', aideOuverte);
  $('cEdit').textContent = edition ? 'Fini' : (fil.length ? 'Modifier le circuit' : 'Dessiner le circuit');
  $('cUndo').classList.toggle('hidden', !annul.length);
  const nbAncres = Object.keys(cc.ancres || {}).length;
  $('cDecal').classList.toggle('hidden', !cc.decal && !nbAncres);
  $('cDecal').textContent = nbAncres ? `Retirer les calages (${nbAncres})` : 'Remettre la station au début du circuit';
  $('cEff').classList.toggle('hidden', !fil.length);
  $('cLeg').innerHTML = Object.keys(saves[+$('selMain').value].circuits).map(Number)
    .filter(n => fondDe(n) === carteFond)
    .map(n => `<span class="${n === current ? 'on' : ''}" data-n="${n}"><i style="background:${coul(n)}"></i>${esc(cLabel(n))}</span>`).join('')
    + '<span class="lg-lot"><i></i>Plot Lot</span><span class="lg-charg"><i></i>Chargement cuisine</span>';
  $('cLeg').querySelectorAll('[data-n]').forEach(x => x.onclick = () => { current = +x.dataset.n; render(); });
}

// ---------- outil Mesurer et tare (PC) ----------
// Deux points sur la photo, gardés en coordonnées terrain : zoomer ne les déplace pas.
// Tare : distance réelle mesurée au ruban / distance sur la carte, gardée pour ce wagon.
function distanceCarte(a, b) { const R = repere('ign', a); return dist2(R.xy(a), R.xy(b)); }
function clicMesure(e) {
  const ll = [e.latlng.lat, e.latlng.lng];
  if (!mesure.a || mesure.b) mesure = { a: ll, b: null }; else mesure.b = ll;
  dessinerMesure();
}
function dessinerMesure() {
  if (!mesCalque) return;
  mesCalque.clearLayers();
  const fmt = v => v.toFixed(2).replace('.', ',') + ' m';
  const icone = L.divIcon({ className: '', iconSize: [16, 16], iconAnchor: [8, 8], html: '<div class="mesp"></div>' });
  const pt = cle => {
    const m = L.marker(mesure[cle], { icon: icone, draggable: true, zIndexOffset: 5000, keyboard: false, bubblingMouseEvents: false }).addTo(mesCalque);
    m.on('drag', () => { mesure[cle] = [m.getLatLng().lat, m.getLatLng().lng]; majLigne(); });
    m.on('dragend', () => dessinerMesure());
  };
  let ligne = null, bulle = null;
  const majLigne = () => {
    if (!mesure.a || !mesure.b) return;
    const d = distanceCarte(mesure.a, mesure.b), t = meta().tare || 1;
    const txt = t !== 1 ? `${fmt(d * t)} (carte ${fmt(d)})` : fmt(d);
    if (ligne) ligne.setLatLngs([mesure.a, mesure.b]);
    if (bulle) bulle.setLatLng([(mesure.a[0] + mesure.b[0]) / 2, (mesure.a[1] + mesure.b[1]) / 2]).setContent(txt);
    $('mesTxt').textContent = `Distance mesurée sur la carte : ${txt}. Tire les points pour ajuster, ou clique ailleurs pour recommencer.`;
  };
  if (mesure.a) pt('a');
  if (mesure.b) {
    pt('b');
    ligne = L.polyline([mesure.a, mesure.b], { color: '#ffd400', weight: 3, dashArray: '6 5', interactive: false }).addTo(mesCalque);
    bulle = L.tooltip({ permanent: true, direction: 'top', className: 'mesbulle', offset: [0, -6] }).setLatLng(mesure.a).setContent('');
    mesCalque.addLayer(bulle);
    majLigne();
  } else $('mesTxt').textContent = mesure.a ? 'Clique le deuxième point.' : 'Clique deux points sur la photo, aux deux bouts d\'une distance que tu as mesurée au ruban (au moins 20 à 30 m, repères visibles au sol). Zoome autant que nécessaire : les points restent à leur place, et tu peux les tirer pour ajuster.';
  $('mesTare').classList.toggle('hidden', !(mesure.a && mesure.b));
  majEtatTare();
}
function majEtatTare() {
  const t = meta().tare;
  $('mesEtat').innerHTML = t ? `Tare du wagon : ×${t.toFixed(4).replace('.', ',')} <button id="mesAnnul" class="small">Annuler la tare</button>` : '';
  const b = document.getElementById('mesAnnul');
  if (b) b.onclick = () => { if (confirm('Annuler la tare de ce wagon ? Les plots reprennent leurs positions sans correction.')) { setMeta(x => { delete x.tare; }); render(); dessinerMesure(); } };
}
$('cMes').onclick = () => {
  modeMesure = !modeMesure;
  if (modeMesure) modeEdition(false);
  render();
  dessinerMesure();
};
$('mesOk').onclick = () => {
  const reel = parseFloat(String($('mesReel').value).replace(',', '.'));
  if (!mesure.a || !mesure.b) return;
  const d = distanceCarte(mesure.a, mesure.b);
  if (!(reel > 0) || d < 1) { alert('Mesure trop courte ou distance réelle invalide (mesure au moins 5 à 10 m pour une tare fiable).'); return; }
  const t = reel / d;
  if ((t < 0.8 || t > 1.25) && !confirm(`L'écart entre la carte et ta mesure est grand (×${t.toFixed(3)}). Vérifie les deux points. Tarer quand même ?`)) return;
  setMeta(x => { x.tare = Math.round(t * 100000) / 100000; });
  $('mesReel').value = '';
  render();
  dessinerMesure();
};

// Appelé à la fin de chaque render() de app.js
function carteRendu() {
  const masque = !!(saves[+$('selMain').value].bloques || {})[current];
  const avecCarte = !meta().sansCarte;
  $('vCarte').classList.toggle('hidden', !avecCarte);
  if (!avecCarte && vue === 'carte') vue = 'table';
  const voirCarte = vue === 'carte' && !masque;
  $('vTab').classList.toggle('on', vue === 'table');
  $('vLots').classList.toggle('on', vue === 'lots');
  $('vDist').classList.toggle('on', vue === 'distribution');
  $('vHist').classList.toggle('on', vue === 'historique');
  $('vRef').classList.toggle('on', vue === 'reference');
  $('vCarte').classList.toggle('on', vue === 'carte');
  $('panel').classList.toggle('hidden', voirCarte);
  $('carteBox').classList.toggle('hidden', !voirCarte);
  if (!voirCarte) { edition = false; return; }
  const f = fondDe(current);
  if (!carte || f !== carteFond) { construireCarte(f); }
  else carte.invalidateSize();
  cadrer();
  carte.getContainer().classList.toggle('edition', edition || modeMesure);
  carte.doubleClickZoom[edition ? 'disable' : 'enable']();
  if (!carte._zoomFl) { carte._zoomFl = true; carte.on('zoomend', () => { if (vue === 'carte') dessiner(); }); }
  majOutils();
  dessiner();
  majCache();
}
// Nouveau wagon ouvert : on repart d'une carte neuve
function carteReset() {
  if (carte) { carte.remove(); carte = null; }
  modeMesure = false; mesure = { a: null, b: null };
  stopGps(); carteFond = null; edition = false; dejaCadre = ''; popupOuvert = null; dernierSuivant = null; annul = [];
}

// Téléphone : carte en lecture seule ; le tracé et le PDF se font sur PC
if (!peutEditer) $('btnPdf').classList.add('hidden');


$('vTab').onclick = () => { vue = 'table'; edition = false; render(); };
$('vLots').onclick = () => { vue = 'lots'; edition = false; render(); };
$('vDist').onclick = () => { vue = 'distribution'; edition = false; render(); };
$('vHist').onclick = () => { vue = 'historique'; edition = false; render(); };
$('vRef').onclick = () => { vue = 'reference'; edition = false; render(); };
let aideOuverte = false;
$('cAide').innerHTML = '<h3>Mode d\'emploi : dessiner et caler un circuit</h3>' + $('aideCarte').innerHTML + '<p class="caide-fin"><button id="cAideFermer" class="vbtn">Fermer l\'aide</button></p>';
$('cAideBtn').onclick = () => { aideOuverte = !aideOuverte; carteRendu(); if (aideOuverte) $('cAide').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
$('cAideFermer').onclick = () => { aideOuverte = false; carteRendu(); };
$('vCarte').onclick = () => { vue = 'carte'; render(); $('vCarte').scrollIntoView({ block: 'start', behavior: 'smooth' }); };
$('cEdit').onclick = () => { modeEdition(!edition); render(); };
$('cUndo').onclick = annuler;
$('cDecal').onclick = () => { modifier(current, c => { delete c.decal; delete c.ancres; }); render(); };
$('cEff').onclick = () => {
  if (!confirm('Effacer le tracé du circuit ' + current + ' ? (Ctrl+Z pour revenir en arrière)')) return;
  modifier(current, c => { c.fil = []; delete c.boucle; delete c.decal; });
  render();
};

// Changement de fond pour le circuit affiché
$('cFond').onchange = e => {
  const v = e.target.value;
  if (v === '+') { e.target.value = carteFond; $('cPlanIn').click(); return; }
  changerFond(v);
};
function changerFond(v) {
  if (v === fondDe(current)) return;
  if (filDe(current).length
    && !confirm('Le circuit ' + current + ' a été dessiné sur l\'autre fond. Il sera effacé. Continuer ?')) { $('cFond').value = carteFond; return; }
  setCircuit(current, c => { c.fond = v; delete c.trajet; delete c.pos; delete c.fil; delete c.boucle; delete c.decal; });
  annul = [];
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
  if (!confirm(`Retirer le plan « ${nom} » ? Les circuits dessinés dessus seront effacés.`)) return;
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
// Recherche : coordonnées GPS, ou adresse / lieu-dit / commune (service d'adresses de l'IGN)
async function geocoder(q) {
  const base = 'https://data.geopf.fr/geocodage/search?limit=6&q=' + encodeURIComponent(q);
  const lire = u => fetch(u).then(r => r.ok ? r.json() : { features: [] }).catch(() => ({ features: [] }));
  const [adr, poi] = await Promise.all([lire(base), lire(base + '&index=poi')]);
  const vus = new Set(), res = [];
  for (const f of [...(adr.features || []), ...(poi.features || [])]) {
    const p = f.properties || {}, g = f.geometry && f.geometry.coordinates;
    if (!g) continue;
    const nom = p.label || [p.toponym || (p.name && [].concat(p.name)[0]), p.city && [].concat(p.city)[0], p.postcode && [].concat(p.postcode)[0]].filter(Boolean).join(', ');
    if (!nom || vus.has(nom)) continue;
    vus.add(nom); res.push({ nom, ll: [g[1], g[0]], zoom: p.type === 'municipality' ? 15 : 18 });
  }
  return res.slice(0, 8);
}
function fermerResultats() { const b = $('cRes'); if (b) b.remove(); }
async function chercher() {
  const q = $('cQ').value.trim();
  fermerResultats();
  if (!q) return;
  const ll = lireCoord(q);
  if (ll) { carte.setView(ll, 18); return; }
  $('cGo').disabled = true; $('cGo').textContent = '…';
  const res = await geocoder(q);
  $('cGo').disabled = false; $('cGo').textContent = 'Aller';
  if (!res.length) { alert('Rien trouvé pour « ' + q + ' ». Essaie « lieu-dit, commune », le nom de la commune, ou colle des coordonnées GPS (clic droit sur la ferme dans Google Maps).'); return; }
  if (res.length === 1) { carte.setView(res[0].ll, res[0].zoom); return; }
  const box = document.createElement('div');
  box.id = 'cRes'; box.className = 'cres';
  res.forEach(r => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = r.nom;
    b.onclick = () => { fermerResultats(); carte.setView(r.ll, r.zoom); };
    box.appendChild(b);
  });
  $('cIgn').appendChild(box);
}
$('cGo').onclick = chercher;
document.addEventListener('click', e => { if (!e.target.closest('#cIgn')) fermerResultats(); });
$('cQ').onkeydown = e => { if (e.key === 'Enter') chercher(); if (e.key === 'Escape') fermerResultats(); };

// Ancien suivi de position (bouton retiré) : arrêt propre si besoin
function stopGps() {
  if (gps !== null) navigator.geolocation.clearWatch(gps);
  gps = null; gpsVu = false;
  if (gpsCalque) { gpsCalque.remove(); gpsCalque = null; }
}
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
  // zone : les fils IGN de ce wagon avec 150 m de marge, sinon ce qui est à l'écran
  const s = saves[+$('selMain').value], pts = [];
  for (const n in s.circuits) if (fondDe(+n) === 'ign') {
    filDe(+n).forEach(x => pts.push([x[0], x[1]]));
  }
  let b;
  if (pts.length) {
    const z = L.latLngBounds(pts), nw = z.getNorthWest(), se = z.getSouthEast();
    const dLat = 150 / 111320, dLng = 150 / (111320 * Math.cos(nw.lat * Math.PI / 180));
    b = L.latLngBounds([nw.lat + dLat, nw.lng - dLng], [se.lat - dLat, se.lng + dLng]);
  } else if (carte.getZoom() >= 15) b = carte.getBounds();
  else { alert('Zoome d\'abord sur la ferme (ou dessine un circuit), puis recommence.'); return; }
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
  if (!confirm('Effacer toutes les images aériennes gardées dans l\'appareil ? Les circuits et plots ne bougent pas.')) return;
  await tuilesVider(); majCache();
};
