let saves = [];   // {name, date, version, circuits:{n:[plots]}}
let serial = '';
let current = 1;


// Appli Android (Capacitor) ou navigateur
const natif = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());

// Enregistre un fichier créé par l'outil. Navigateur : téléchargement classique.
// Appli Android : le fichier est préparé puis le menu Partager s'ouvre (Fichiers, Drive, mail, WhatsApp…)
async function enregistrer(nom, blob) {
  if (!natif) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = nom;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return;
  }
  try {
    const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
    const { Filesystem, Share } = Capacitor.Plugins;
    const f = await Filesystem.writeFile({ path: nom, data: b64, directory: 'CACHE' });
    await Share.share({ title: nom, files: [f.uri] });
  } catch (e) {
    if (!/cancel/i.test(e && e.message || '')) alert("Impossible d'enregistrer le fichier : " + (e && e.message || e));
  }
}

const fmtDate = d => d ? d.toLocaleDateString('fr-FR') + ' ' + d.toLocaleTimeString('fr-FR', {hour:'2-digit', minute:'2-digit'}) : '?';

// lecture avec repli : certains fichiers Android (Drive, Récents) échouent avec la première méthode
async function readText(f) {
  try { return await f.text(); }
  catch (e) {
    return await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsText(f); });
  }
}
// Le numéro du wagon est dans le nom du dossier (ParametersSave_2342843FA), pas dans celui du fichier (date).
// On regarde tout le chemin, pour accepter un dossier qui contient les dossiers de plusieurs wagons.
function serieDe(f) {
  const parts = (f.webkitRelativePath || '').split('/').slice(0, -1).reverse();
  for (const x of parts) { const m = x.match(/ParametersSaves?_([0-9A-Fa-f]{6,})/); if (m && !/^\d{8}(\.|$)/.test(m[1] + x.slice(m.index + m[0].length))) return m[1]; }
  return '';
}
// Un .zip de sauvegardes est déplié : ses fichiers .ims sont lus comme s'ils avaient été choisis un par un
async function deplier(fileList) {
  const out = [];
  for (const f of [...fileList]) {
    if (!/\.zip$/i.test(f.name)) { out.push(f); continue; }
    try {
      const z = XLSX.CFB.read(new Uint8Array(await f.arrayBuffer()), { type: 'array' });
      z.FileIndex.forEach((e, i) => {
        if (e.type !== 2 || !/\.ims$/i.test(e.name) || !e.content) return;
        // le dossier dans le .zip (ou le nom du .zip) peut porter le numéro du wagon
        out.push({ name: e.name, webkitRelativePath: (f.webkitRelativePath || f.name) + '/' + (z.FullPaths[i] || e.name), text: async () => new TextDecoder().decode(new Uint8Array(e.content)) });
      });
    } catch (err) { alert(f.name + " : impossible d'ouvrir ce fichier .zip."); }
  }
  return out;
}
async function loadFiles(fileList) {
  const files = (await deplier(fileList)).filter(f => /\.ims$/i.test(f.name));
  if (!files.length) { alert('Aucun fichier .ims trouvé.'); return; }
  // plusieurs wagons d'un coup : un groupe de fichiers par numéro de wagon
  const groupes = {};
  for (const f of files) (groupes[serieDe(f)] = groupes[serieDe(f)] || []).push(f);
  const lots = [];
  for (const id of Object.keys(groupes)) {
    const lus = await lireIms(groupes[id]);
    if (id) { if (lus.length) lots.push([id, lus]); }
    // fichiers hors d'un dossier ParametersSave_… : triés par wagon d'après leurs badges
    else for (const g of trierParWagon(lus)) lots.push(['', g]);
  }
  const ok = [];
  for (const [id, lus] of lots) {
    // numéro lu dans le dossier, sauf si un wagon enregistré sous un autre nom a les mêmes badges : on demande
    const w = memLoad(), connu = id && (w[id] || !Object.values(w).some(x => (x.saves || []).length && memesBadges(x.saves[0], lus[0])));
    const num = connu ? id : await choisirWagon(lus, id);
    if (!num) continue;
    const refus = remember(num, lus);
    if (refus.length) alert(texteRefus(refus, num));
    if (refus.length < lus.length && !ok.includes(num)) ok.push(num);
  }
  if (!ok.length) return;
  if (ok.length > 1) {
    document.getElementById('btnHome').click();   // retour à la liste des wagons
    alert(ok.length + ' wagons ajoutés ou complétés : ' + ok.join(', ') + '.');
    return;
  }
  serial = ok[0];
  saves = savesDe(serial);
  openWagon();
}
// Toutes les sauvegardes enregistrées d'un wagon, la plus récente en premier
const savesDe = id => ((memLoad()[id] || {}).saves || []).map(s => lotsReels({ ...s, date: s.date ? new Date(s.date) : null }));

// Un badge est unique : deux sauvegardes qui partagent la moitié de leurs badges viennent du même wagon.
const badgesDe = s => new Set(Object.values(s.circuits).flat().map(p => p.badge));
const badgesCommuns = (a, b) => { const y = badgesDe(b); return [...badgesDe(a)].filter(k => y.has(k)).length; };
function memesBadges(a, b) {
  const petit = Math.min(badgesDe(a).size, badgesDe(b).size);
  return petit > 0 && badgesCommuns(a, b) >= petit / 2;
}
function trierParWagon(list) {
  const g = [];
  for (const s of list) { const t = g.find(l => memesBadges(l[0], s)); if (t) t.push(s); else g.push([s]); }
  return g;
}
// Le fichier ne dit pas de quel wagon il vient : on propose celui qui a les mêmes badges, ou un autre au choix
function choisirWagon(lus, propose) {
  const m = memLoad(), ids = Object.keys(m);
  const nom = id => (m[id].meta || {}).ferme ? m[id].meta.ferme + ' (' + id + ')' : id;
  const trouve = ids.find(id => (m[id].saves || []).length && memesBadges(m[id].saves[0], lus[0]));
  const dates = lus.map(s => s.date ? s.date.toLocaleDateString('fr-FR') : s.name);
  const quoi = lus.length > 1 ? `${lus.length} sauvegardes, du ${dates[dates.length - 1]} au ${dates[0]}` : 'Sauvegarde du ' + dates[0];
  const box = document.getElementById('qrBox');
  box.innerHTML = `<div class="qrin"><h2>À quel wagon ajouter ?</h2><p>${esc(quoi)}</p>
    ${trouve ? `<p>Mêmes badges que <b>${esc(nom(trouve))}</b>.</p>` : ids.length ? '<p>Aucun wagon enregistré n\'a les mêmes badges.</p>' : ''}
    <form id="cwForm" class="cwform">
      ${ids.length ? `<label>Wagon<select id="cwSel"><option value="">Nouveau wagon</option>${ids.map(id => `<option value="${esc(id)}"${id === trouve ? ' selected' : ''}>${esc(nom(id))}</option>`).join('')}</select></label>` : ''}
      <label id="cwNv">Numéro ou nom du nouveau wagon<input id="cwNom" autocomplete="off" value="${esc(propose || '')}"></label>
      <div class="qrb"><button type="button" id="qrClose">Annuler</button><button>Ajouter</button></div></form></div>`;
  box.classList.remove('hidden');
  const sel = document.getElementById('cwSel'), nv = document.getElementById('cwNv');
  const maj = () => nv.classList.toggle('hidden', !!(sel && sel.value));
  if (sel) sel.onchange = maj;
  maj();
  return new Promise(res => {
    const fin = v => { box.classList.add('hidden'); res(v); };
    document.getElementById('qrClose').onclick = () => fin('');
    document.getElementById('cwForm').onsubmit = e => {
      e.preventDefault();
      const id = (sel && sel.value) || document.getElementById('cwNom').value.trim().replace(/\//g, '-');
      if (!id) { document.getElementById('cwNom').focus(); return; }
      const w = m[id];
      if (w && (w.saves || []).length && !w.saves.some(x => badgesCommuns(x, lus[0]))) { alert(texteRefus(lus, nom(id))); return; }
      if (w && (w.saves || []).length && !memesBadges(w.saves[0], lus[0]) && !confirm(TXT_AUTRE_WAGON(nom(id)))) return;
      fin(id);
    };
  });
}
const texteRefus = (l, n) => `Refusé : ${l.map(s => 'sauvegarde du ' + (s.date ? s.date.toLocaleDateString('fr-FR') : s.name)).join(', ')}. Aucun badge en commun avec ${n} : elle${l.length > 1 ? 's viennent' : ' vient'} d'un autre wagon.`;
const TXT_AUTRE_WAGON = n => `Attention : ces sauvegardes ont moins de la moitié de leurs badges en commun avec ${n}. Vérifie que c'est le bon wagon. Les ajouter quand même ?`;
// Lit une liste de fichiers .ims, la plus récente sauvegarde en premier
async function lireIms(files) {
  const out = [];
  for (const f of files) {
    let txt;
    try { txt = await readText(f); }
    catch (e) { alert(f.name + " : le téléphone n'a pas pu lire ce fichier. Enregistre-le d'abord dans Téléchargements, puis choisis-le depuis Téléchargements ou l'appli Fichiers (pas depuis Drive ou Récents)."); continue; }
    try { out.push(parseIms(txt, f.name)); }
    catch (e) { alert(e.message); }
  }
  return out.sort((a, b) => (b.date || 0) - (a.date || 0));
}

// Téléphone : le bloc ferme / concession / sauvegarde est replié en une ligne, un appui l'ouvre
function majResume() {
  const s = saves[+document.getElementById('selMain').value] || saves[0], mt = meta();
  document.getElementById('infoResume').innerHTML = `<span><b>${esc(mt.ferme || 'Wagon ' + serial)}</b> · ${mt.ferme ? esc(serial) + ' · ' : ''}sauvegarde du ${s && s.date ? s.date.toLocaleDateString('fr-FR') : '?'}</span><i>${document.body.classList.contains('info-ouverte') ? '▲' : '▼'}</i>`;
}
document.getElementById('infoResume').onclick = () => { document.body.classList.toggle('info-ouverte'); majResume(); };
['mFerme', 'mConc', 'selMain'].forEach(id => document.getElementById(id).addEventListener('change', () => majResume()));

function openWagon() {
  document.getElementById('serial').textContent = serial;
  document.getElementById('mFerme').value = meta().ferme || '';
  document.getElementById('mConc').value = meta().conc || '';
  document.getElementById('mCarte').checked = !meta().sansCarte;
  showPlaque();
  document.getElementById('btnHome').classList.remove('hidden');
  document.body.classList.remove('accueil');
  const vs = saves[0].version || '?', vok = VERSIONS_VERIFIEES.includes(vs);
  document.getElementById('ver').innerHTML = `Logiciel <b class="${vok ? '' : 'vko'}">${esc(vs)}</b>${vok ? '' : ' (non vérifié)'}`;
  const opts = saves.map((s, i) => `<option value="${i}">${fmtDate(s.date)} (${s.name})</option>`).join('');
  document.getElementById('selMain').innerHTML = opts;
  const r = refSave(), refOk = r && !(r.date && saves[0].date && +r.date >= +saves[0].date);
  document.getElementById('selCmp').innerHTML = '<option value="">(aucune)</option>'
    + (refOk ? `<option value="ref">Avant le dernier ajout : ${fmtDate(r.date)}</option>` : '') + opts;
  document.getElementById('selCmp').value = refOk ? 'ref' : '';
  document.getElementById('drop').classList.add('hidden');
  document.getElementById('view').classList.remove('hidden');
  document.getElementById('btnXlsx').disabled = false;
  document.getElementById('btnPdf').disabled = false;
  current = +Object.keys(saves[0].circuits)[0] || 1;
  document.body.classList.remove('info-ouverte');
  majResume();
  hl = null;
  document.getElementById('cmpBan').dataset.ouvert = '';
  carteReset();
  renderDepuis();
  document.getElementById('nfc').value = '';
  document.getElementById('nfcRes').innerHTML = '';
  render();
}

// Wagons mémorisés dans l'appareil (rien n'est envoyé)
// "ref" = la sauvegarde la plus récente de la visite d'avant. Elle est mise de côté quand on importe
// des sauvegardes plus récentes, pour que la comparaison survive même si le wagon ne garde que 8 jours.
// Les sauvegardes déjà connues du wagon sont gardées : les nouvelles s'ajoutent (une même date n'est gardée qu'une fois),
// pour garder l'historique au-delà des 8 jours du wagon. Au plus MAX_SAVES, les plus récentes.
const MAX_SAVES = 20;
// À date égale, la lecture la plus récente (fmt) gagne, sinon celle de la première liste.
function fusionSaves(prioritaires, autres) {
  const cle = s => s.date ? 'd' + (+s.date) : 'n' + s.name, vu = new Map();
  for (const s of [...prioritaires, ...autres]) { const k = cle(s), v = vu.get(k); if (!v || (s.fmt || 0) > (v.fmt || 0)) vu.set(k, s); }
  return [...vu.values()].sort((a, b) => (+b.date || 0) - (+a.date || 0)).slice(0, MAX_SAVES);
}
// Seul passage pour ranger des sauvegardes dans un wagon : celles qui n'ont aucun badge en commun avec lui
// sont toujours refusées (elles viennent d'un autre wagon). Renvoie la liste des refusées.
function remember(id, list) {
  const m = memLoad(), w = m[id] || {};
  const base = (w.saves || []).length ? w.saves : list.slice(0, 1);
  const refus = list.filter(s => !base.some(b => badgesCommuns(b, s)));
  list = list.filter(s => !refus.includes(s));
  if (!list.length) return refus;
  const nv = fusionSaves(list.map(s => ({ ...s, date: s.date ? +s.date : null })), w.saves || []);
  let ref = w.ref || null;
  const avant = (w.saves || [])[0];
  if (avant && avant.date && nv[0] && nv[0].date > avant.date) ref = avant;
  m[id] = { ...w, meta: w.meta || {}, at: Date.now(), saves: nv };
  if (ref) m[id].ref = ref;
  // une sauvegarde retirée puis ajoutée de nouveau à la main revient (valeur négative = ajoutée)
  for (const s of list) if (((w.otees || {})[+s.date] || 0) > 0) m[id].otees = { ...m[id].otees, [+s.date]: -Date.now() };
  memSave(m);
  return refus;
}
function refSave() {
  const w = memLoad()[serial], r = w && w.ref;
  return r && saves[0] && memesBadges(saves[0], r) ? { ...r, date: r.date ? new Date(r.date) : null } : null;
}
// sauvegarde choisie dans "Comparer avec" (une des 8 du wagon, ou celle de la visite précédente)
function cmpSave() {
  const ci = document.getElementById('selCmp').value;
  return ci === '' ? null : ci === 'ref' ? refSave() : saves[+ci];
}
// Bandeaux : écart avec la référence, puis différences avec la sauvegarde choisie dans « Comparer avec »
function renderDepuis() {
  const dep = document.getElementById('depuis');
  if (!bandeauReference(dep)) dep.classList.add('hidden');
  renderMelange();
  renderCmp();
}
function renderCmp() {
  const s = saves[+document.getElementById('selMain').value] || saves[0], c = cmpSave(), box = document.getElementById('cmpBan');
  if (!s || !c) { box.classList.add('hidden'); return; }
  const j = x => x.date ? x.date.toLocaleDateString('fr-FR') : x.name, quoi = `entre la sauvegarde affichée (${j(s)}) et celle du ${j(c)}`;
  if (!memesBadges(s, c)) {
    box.className = 'depuis chg';
    box.innerHTML = `<b>Comparaison sans valeur</b> : ${badgesCommuns(s, c) ? pluriel(badgesCommuns(s, c), 'badge') + ' seulement en commun' : 'aucun badge en commun'} ${esc(quoi)}.`;
    return;
  }
  const e = ecarts(s, c), n = nbEcarts(e);
  box.className = 'depuis ' + (n ? 'chg' : 'idem');
  // un appui ouvre la liste des endroits modifiés, un appui sur une ligne y va
  const ouvert = box.dataset.ouvert === '1';
  box.innerHTML = n ? `<button class="cmpTitre" aria-expanded="${ouvert}"><span><b>${pluriel(n, 'différence')}</b> ${esc(quoi)}</span><i>${ouvert ? '▲' : '▼'}</i></button><div class="cmpDetail${ouvert ? '' : ' hidden'}">${ecartsHtml(e)}</div>`
    : `Aucune différence ${esc(quoi)}` + e.notes.map(x => `<br><small>${esc(x)}</small>`).join('');
  if (!n) return;
  box.querySelector('.cmpTitre').onclick = () => { box.dataset.ouvert = ouvert ? '' : '1'; renderCmp(); };
  ecartsLiens(box);
}
// Un wagon qui contient des sauvegardes de deux wagons (badges différents) : on le dit, et on propose de les séparer (PC)
function renderMelange() {
  const g = trierParWagon(saves), box = document.getElementById('melange');
  box.classList.toggle('hidden', g.length < 2);
  if (g.length < 2) return;
  box.innerHTML = `<b>Ces sauvegardes n'ont pas les mêmes badges : elles viennent sans doute de ${g.length} wagons</b><ul>${g.map(l => `<li>${esc(texteGroupe(l))}</li>`).join('')}</ul>`
    + (peutEditer ? '<div class="bbts"><button id="bSeparer">Séparer</button></div>' : 'À séparer sur PC.');
  if (peutEditer) document.getElementById('bSeparer').onclick = () => fenetreSeparer(g);
}
const texteGroupe = l => `sauvegarde${l.length > 1 ? 's' : ''} du ${l.map(s => s.date ? s.date.toLocaleDateString('fr-FR') : s.name).join(', ')} : ${Object.entries(l[0].circuits).map(([n, p]) => `circuit ${n} (${pluriel(p.length, 'plot')})`).join(', ')}`;
function fenetreSeparer(g) {
  const m = memLoad(), autres = Object.keys(m).filter(id => id !== serial), nom = id => (m[id].meta || {}).ferme ? m[id].meta.ferme + ' (' + id + ')' : id;
  const fermer = fenetre(`<h2>Séparer les sauvegardes</h2><p>Choisis où va chaque groupe. Les noms, la carte et la photo restent dans ${esc(nom(serial))}.</p>
    ${g.map((l, i) => `<div class="sepg"><p>${esc(texteGroupe(l))}</p><select data-g="${i}"><option value="">Choisir…</option><option value="=">Reste dans ${esc(nom(serial))}</option>${autres.map(id => `<option value="@${esc(id)}">Va dans ${esc(nom(id))}</option>`).join('')}<option value="+">Va dans un nouveau wagon</option></select>
      <input data-n="${i}" class="cname hidden" placeholder="Numéro ou nom du wagon"></div>`).join('')}
    <p id="sErr" class="err"></p><div class="qrb"><button id="qrClose" class="gris">Annuler</button><button id="sOk">Séparer</button></div>`);
  const box = document.getElementById('qrBox');
  box.querySelectorAll('[data-g]').forEach(x => x.onchange = () => box.querySelector(`[data-n="${x.dataset.g}"]`).classList.toggle('hidden', x.value !== '+'));
  document.getElementById('sOk').onclick = () => {
    const err = t => { document.getElementById('sErr').textContent = t; };
    const vers = g.map((_, i) => { const v = box.querySelector(`[data-g="${i}"]`).value; return v === '+' ? box.querySelector(`[data-n="${i}"]`).value.trim().replace(/\//g, '-') : v === '=' ? serial : v.slice(1); });
    if (vers.some(v => !v)) return err('Choisis une destination pour chaque groupe.');
    if (vers.filter(v => v === serial).length !== 1) return err('Un groupe, et un seul, doit rester dans ce wagon.');
    if (new Set(vers).size < vers.length) return err('Deux groupes ne peuvent pas aller dans le même wagon.');
    const refus = vers.findIndex((v, i) => v !== serial && m[v] && (m[v].saves || []).length && !memesBadges(m[v].saves[0], g[i][0]));
    if (refus >= 0) return err(`${nom(vers[refus])} n'a pas les mêmes badges que le groupe ${refus + 1}.`);
    g.forEach((l, i) => { if (vers[i] !== serial) { remember(vers[i], l); oterSaves(serial, l); } });
    fermer();
    saves = savesDe(serial);
    openWagon();
    alert('Sauvegardes séparées : ' + vers.join(', ') + '.');
  };
}
// Retire des sauvegardes d'un wagon. La trace (otees) empêche la synchro de les faire revenir d'un autre appareil.
function oterSaves(id, l) {
  const m = memLoad(), w = m[id], d = new Set(l.map(s => +s.date)), le = Date.now();
  w.otees = { ...(w.otees || {}) };
  for (const x of d) w.otees[x] = le;
  w.saves = w.saves.filter(s => !d.has(+s.date));
  if (w.ref && d.has(+w.ref.date)) delete w.ref;
  memSave(m);
}
// Ferme, concession et noms des circuits, rangés avec le wagon mémorisé
function meta() { const m = memLoad(); return (m[serial] && m[serial].meta) || {}; }
function setMeta(fn) {
  const m = memLoad();
  if (!m[serial]) return;
  m[serial].meta = m[serial].meta || {};
  fn(m[serial].meta); memSave(m);
}
const cName = n => ((meta().circuits || {})[n] || '').trim();
const cLabel = n => 'Circuit ' + n + (cName(n) ? ' - ' + cName(n) : '');
document.getElementById('mFerme').onchange = e => setMeta(x => x.ferme = e.target.value.trim());
document.getElementById('mConc').onchange = e => setMeta(x => x.conc = e.target.value.trim());
// Carte des circuits : décochée, plus d'onglet Carte ni de cartes dans le PDF
document.getElementById('mCarte').onchange = e => { setMeta(x => { if (e.target.checked) delete x.sansCarte; else x.sansCarte = true; }); render(); };

// Photo de la plaque signalétique : réduite (1200 px, JPEG) pour tenir dans la mémoire du navigateur
function showPlaque() {
  const src = meta().plaque, img = document.getElementById('plqImg');
  img.classList.toggle('hidden', !src); if (src) img.src = src;
  document.getElementById('plqDel').classList.toggle('hidden', !src);
  document.getElementById('plqAdd').firstChild.textContent = src ? 'Reprendre en photo' : 'Prendre en photo';
  document.getElementById('plqImp').firstChild.textContent = src ? 'Importer une autre' : 'Importer une image';
}
// même traitement pour la photo prise sur place et pour une image importée (galerie, fichier, capture d'écran)
document.getElementById('plqIn').onchange = document.getElementById('plqFic').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.75);
    setMeta(x => x.plaque = url);
    showPlaque();
  } catch (err) { alert("Impossible de lire cette image. Essaie une photo au format JPEG ou PNG."); }
};
document.getElementById('plqDel').onclick = () => { if (confirm('Retirer la photo de la plaque ?')) { setMeta(x => delete x.plaque); showPlaque(); } };
document.getElementById('plqImg').onclick = () => { const z = document.getElementById('zoom'); z.firstElementChild.src = meta().plaque; z.classList.remove('hidden'); };
document.getElementById('zoom').onclick = () => document.getElementById('zoom').classList.add('hidden');

// Accueil : tous les wagons, avec tri et recherche par ferme ou concession
function renderMemo() {
  const m = memLoad(), tous = Object.keys(m), box = document.getElementById('memo');
  const tri = document.getElementById('parcTri').value, cherche = sansAccent(document.getElementById('parcQ').value.trim());
  document.getElementById('parcOutils').classList.toggle('hidden', tous.length < 2);
  const f = id => {
    const w = m[id], mt = w.meta || {}, s0 = (w.saves || [])[0];
    return { id, mt, s0, ferme: mt.ferme || 'Wagon ' + id, conc: mt.conc || '', date: s0 && s0.date || 0, etat: etatReference(w) };
  };
  const cmp = (a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base', numeric: true });
  const ordre = {
    ferme: (a, b) => cmp(a.ferme, b.ferme),
    conc: (a, b) => !a.conc - !b.conc || cmp(a.conc, b.conc) || cmp(a.ferme, b.ferme),
    date: (a, b) => b.date - a.date,
    ecart: (a, b) => b.etat.n - a.etat.n || cmp(a.ferme, b.ferme)
  }[tri];
  const liste = tous.map(f).filter(x => tous.length < 2 || !cherche || sansAccent([x.ferme, x.conc, x.id].join(' ')).includes(cherche)).sort(ordre);
  box.innerHTML = '<h2>Wagons</h2>' + (liste.length ? liste.map(({ id, mt, s0, ferme, conc, date, etat }) => `<div class="wg" data-open="${esc(id)}">
      ${mt.plaque ? `<img src="${mt.plaque}" alt="">` : '<span class="wgi"><img src="img/logo.svg" alt=""></span>'}
      <span class="wgt"><b>${esc(ferme)}</b>
      <small>${conc ? 'Concession : ' + esc(conc) : 'Concession non renseignée'}${mt.ferme ? ' · wagon ' + esc(id) : ''}</small>
      <small>${s0 ? 'Logiciel ' + esc(s0.version || '?') + ' · dernière sauvegarde le ' + (date ? new Date(date).toLocaleDateString('fr-FR') : '?') : 'Sauvegarde .ims à ouvrir'}</small>
      ${s0 ? `<span class="etat ${etat.cls}">${esc(etat.txt)}</span>` : ''}</span>
      <button class="del" data-del="${esc(id)}" title="Retirer ce wagon">Retirer</button></div>`).join('')
    : `<p class="vide">${tous.length ? 'Aucun wagon ne correspond.' : 'Aucun wagon sur cet appareil pour l\'instant.'}</p>`);
  box.querySelectorAll('[data-open]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const id = b.dataset.open, l = savesDe(id);
    if (!l.length) { alert('Ouvre d\'abord la sauvegarde .ims de ce wagon (dossier ParametersSave_' + id + ').'); return; }
    saves = l; serial = id;
    openWagon();
  });
  box.querySelectorAll('[data-del]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    if (!fbIdsLocaux) { alert('Pas encore synchronisé : retire ce wagon quand l\'appareil a du réseau, sinon il reviendrait.'); return; }
    if (!confirm('Retirer ce wagon pour tout le monde ? Il disparaît aussi des autres appareils connectés au compte.')) return;
    const mm = memLoad(); delete mm[b.dataset.del]; memSave(mm); renderMemo();
  });
}
const sansAccent = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
document.getElementById('parcQ').oninput = document.getElementById('parcTri').onchange = () => renderMemo();
// Sauvegarde / restauration de tous les wagons mémorisés (+ coches) dans un seul fichier
document.getElementById('btnBackup').onclick = async e => {
  e.stopPropagation();
  const m = memLoad();
  if (!Object.keys(m).length) { alert('Aucun wagon mémorisé à sauvegarder.'); return; }
  // photos des plans utilisés par ces wagons
  const plans = {}, tous = plansAll();
  for (const id in m) for (const p in (m[id].meta && m[id].meta.plans) || {}) if (tous[p]) plans[p] = tous[p];
  const data = { app:'optiwagon', v:2, date:Date.now(), wagons:m, coches:doneAll(), plans };
  // photos aériennes gardées hors réseau : au choix, elles alourdissent le fichier
  const cles = await tuilesCles();
  if (cles.length && confirm(`Inclure aussi les ${cles.length} images aériennes gardées hors réseau (environ ${Math.max(1, Math.round(cles.length * 15 / 1000))} Mo de plus) ?`)) {
    data.tuiles = {};
    for (const k of cles) {
      const b = await tuileLire(k);
      if (b) data.tuiles[k] = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(b); });
    }
  }
  const d = new Date(), ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  enregistrer('Sauvegarde wagons ' + ymd + '.json', new Blob([JSON.stringify(data)], { type:'application/json' }));
};
document.getElementById('inBackup').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let data;
  try { data = JSON.parse(await readText(f)); } catch (err) { alert("Ce fichier n'est pas une sauvegarde de wagons."); return; }
  if (!data || data.app !== 'optiwagon' || !data.wagons) { alert("Ce fichier n'est pas une sauvegarde de wagons."); return; }
  const m = memLoad(), ids = Object.keys(data.wagons);
  const dup = ids.filter(id => m[id]);
  if (dup.length && !confirm(`Ce fichier contient ${ids.length} wagon(s). ${dup.length} sont déjà sur cet appareil (${dup.join(', ')}) : ils seront remplacés par la version du fichier (réglages, noms, circuits dessinés). Les plots cochés ici ne bougent pas. Continuer ?`)) return;
  ids.forEach(id => { m[id] = { ...data.wagons[id], saves: fusionSaves(data.wagons[id].saves || [], ((m[id] || {}).saves || []).filter(s => (data.wagons[id].saves || []).some(b => badgesCommuns(b, s)))) }; });
  memSave(m);
  const c = doneAll();
  // coches du fichier seulement pour les wagons qui n'en ont pas encore ici
  for (const id in (data.coches || {})) if (ids.includes(id) && !c[id]) c[id] = data.coches[id];
  doneSave(c);
  for (const id in (data.plans || {})) planSave(id, data.plans[id]);
  let nt = 0;
  for (const k in (data.tuiles || {})) {
    try { await tuileEcrire(k, await (await fetch(data.tuiles[k])).blob()); nt++; } catch (err) {}
  }
  renderMemo();
  alert(ids.length + ' wagon(s) restauré(s)' + (nt ? `, ${nt} images aériennes` : '') + '.');
};
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let hl = null;

// Plots cochés pendant le tour du circuit, mémorisés par wagon et par circuit
function doneSet(n) { const d = doneAll(); return new Set(((d[serial] || {})[n]) || []); }
function setDone(n, arr) { const d = doneAll(); (d[serial] = d[serial] || {})[n] = arr; doneSave(d); }
function toggleDone(n, i) { const s = doneSet(n); s.has(i) ? s.delete(i) : s.add(i); setDone(n, [...s]); }

// Bandeau rouge : version non vérifiée, circuits masqués, structure inattendue
function renderAlertes(s) {
  const a = s.alertes || [], box = document.getElementById('alertes');
  box.classList.toggle('hidden', !a.length);
  box.innerHTML = a.length ? '<b>Attention</b><ul>' + a.map(x => `<li>${esc(x)}</li>`).join('') + '</ul>' : '';
}

// Colonnes du tableau des plots (le n° du plot est toujours affiché)
const COLONNES = [['lot','Lot'],['type','Type de plot'],['vitesse','Vitesse'],['attente',"Temps d'attente (s)"],['cote','Côté de déchargement'],['profil','Profil de sécurité'],['lame','Activation lame'],['tel','Badge'],['rem','Remarques']];
function colonnesVisibles() {
  try { const v = JSON.parse(localStorage.getItem('owColonnes')); if (Array.isArray(v)) return new Set(v); } catch (e) {}
  // par défaut : tout sur ordinateur, l'essentiel sur téléphone pour tenir dans l'écran
  return new Set(window.innerWidth < 700 ? ['lot', 'type', 'vitesse', 'attente', 'lame'] : COLONNES.map(x => x[0]));
}
document.addEventListener('click', e => { const b = document.getElementById('colsBox'); if (b && !e.target.closest('.colsw')) b.classList.add('hidden'); });

function render() {
  const s = saves[+document.getElementById('selMain').value];
  const c = cmpSave();
  const bq = s.bloques || {};
  const nums = [...new Set([...Object.keys(s.circuits), ...Object.keys(bq), ...(c ? Object.keys(c.circuits) : [])])].map(Number).sort((a, b) => a - b);
  renderAlertes(s);
  if (!nums.includes(current)) current = nums[0];
  document.getElementById('tabs').innerHTML = nums.map(n => {
    const pl = s.circuits[n] || [];
    const nw = pl.reduce((a, p, i) => a + Object.keys(checks(p, pl, i)).length, 0);
    const dn = doneSet(n).size;
    if (bq[n]) return `<div class="tab bloque ${n === current ? 'on' : ''}" data-n="${n}">Circuit ${n} <span class="w">⛔</span></div>`;
    return `<div class="tab ${n === current ? 'on' : ''}" data-n="${n}">Circuit ${n}${cName(n) ? ` <span class="cn">${esc(cName(n))}</span>` : ''} <span class="n">(${dn ? dn + '/' : ''}${pl.length})</span>${nw ? ` <span class="w">⚠${nw}</span>` : ''}</div>`;
  }).join('');
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => { current = +t.dataset.n; render(); });

  // Ces vues montrent tout le wagon : pas d'onglets de circuits
  const toutLeWagon = ['lots', 'distribution', 'historique', 'reference'].includes(vue);
  document.getElementById('tabs').classList.toggle('hidden', toutLeWagon);
  if (bq[current] && !toutLeWagon) {
    document.getElementById('panel').innerHTML = `<div class="stop"><b>Circuit ${current} non affiché.</b><br>La structure du fichier est inattendue : ${esc(bq[current])}.<br>Pour ne pas afficher de valeurs fausses, ce circuit est masqué. Contrôle les réglages directement sur le wagon.</div>`;
    document.getElementById('guide').classList.add('hidden');
    carteRendu();   // la carte se range aussi : rien n'est dessiné pour un circuit masqué
    return;
  }
  if (vue === 'distribution') {
    document.getElementById('panel').innerHTML = distributionHtml(s, c);
    renderGuide(); carteRendu();
    return;
  }
  if (vue === 'historique' || vue === 'reference') {
    document.getElementById('panel').innerHTML = vue === 'historique' ? historiqueHtml() : referenceHtml();
    if (vue === 'reference') referenceActions();
    renderGuide(); carteRendu();
    return;
  }
  if (vue === 'lots') {
    document.getElementById('panel').innerHTML = lotsHtml(s, c);
    document.querySelectorAll('#panel tr[data-c]').forEach(tr => tr.onclick = () => {
      current = +tr.dataset.c; vue = 'table'; render();
      document.querySelector(`#panel tr[data-i="${tr.dataset.p}"]`)?.scrollIntoView({ block:'center', behavior:'smooth' });
    });
    renderGuide(); carteRendu();
    return;
  }
  const plots = s.circuits[current] || [];
  const old = c ? (c.circuits[current] || []) : null;
  const vis = colonnesVisibles();
  const cols = COLONNES.filter(x => x[0] !== 'lot' && x[0] !== 'rem' && vis.has(x[0]));
  const vLot = vis.has('lot'), vRem = vis.has('rem');
  let h = '<table><tr><th>N° du plot</th>' + (vLot ? '<th>Lot</th>' : '') + cols.map(x => `<th>${x[1]}</th>`).join('') + (vRem ? '<th>Remarques</th>' : '') + '</tr>';
  const n = Math.max(plots.length, old ? old.length : 0);
  for (let i = 0; i < n; i++) {
    const p = plots[i], o = old ? old[i] : null;
    if (!p) { h += `<tr><td>${i}</td>${vLot ? '<td></td>' : ''}<td class="chg" colspan="${Math.max(1, cols.length)}">Plot supprimé (était ${o.type}, badge ${o.tel})</td>${vRem ? '<td></td>' : ''}</tr>`; continue; }
    const w = checks(p, plots, i);
    const cl = [p.badge === hl ? 'hl' : '', doneSet(current).has(i) ? 'ok' : '', guide && i === nextExpected() ? 'next' : ''].join(' ').trim();
    h += `<tr data-i="${i}"${cl ? ` class="${cl}"` : ''}><td>${i}</td>${vLot ? `<td class="lotc">${lotCase(s, current, i)}</td>` : ''}`;
    for (const [k] of cols) {
      let cls = w[k] ? 'warn' : '', val = p[k] === '' ? '' : p[k];
      const charg = k === 'type' && i > 0 && i === chargementDe(plots);
      if (old) {
        if (!o) cls = 'chg';
        else if (String(o[k]) !== String(p[k])) { cls = 'chg'; val = `<span class="old">${o[k] === '' ? '0' : o[k]}</span>${val === '' ? '0' : val}`; }
      }
      h += `<td class="${cls}">${val}${charg ? '<div class="charg">chargement cuisine</div>' : ''}</td>`;
    }
    h += (vRem ? `<td class="rem">${Object.values(w).join(' · ')}${old && !o ? 'Plot ajouté' : ''}</td>` : '') + '</tr>';
  }
  h += '</table>';
  if (c) {
    const gone = Object.keys(c.circuits).filter(k => !s.circuits[k]);
    const added = Object.keys(s.circuits).filter(k => !c.circuits[k]);
    if (gone.length || added.length) h += `<h3>Circuits</h3><ul class="list">${added.map(k => `<li>Circuit ${k} créé</li>`).join('')}${gone.map(k => `<li>Circuit ${k} effacé</li>`).join('')}</ul>`;
  }
  const nd = doneSet(current).size;
  h = `<div class="prog"><span>Nom du circuit ${current} : <input id="cName" class="cname" placeholder="ex. Vaches laitières" value="${esc(cName(current))}"></span></div>`
    + `<div class="prog gauche"><span>Touche une ligne pour la cocher : <b>${nd} / ${plots.length}</b> plots vérifiés</span>${nd ? '<button id="btnReset">Tout décocher</button>' : ''}`
    + `<span class="colsw"><button id="btnCols">Filtres ▾</button><div id="colsBox" class="hidden">${COLONNES.map(([k, t]) => `<label><input type="checkbox" data-col="${k}"${vis.has(k) ? ' checked' : ''}> ${t}</label>`).join('')}</div></span></div>` + h;
  document.getElementById('panel').innerHTML = h;
  document.getElementById('cName').onchange = e => { const v = e.target.value.trim(); setMeta(x => { x.circuits = x.circuits || {}; x.circuits[current] = v; }); render(); };
  document.querySelectorAll('#panel tr[data-i]').forEach(tr => tr.onclick = () => { toggleDone(current, +tr.dataset.i); render(); });
  renderGuide();
  carteRendu();
  // choix des colonnes, retenu sur cet appareil
  document.getElementById('btnCols').onclick = e => { e.stopPropagation(); document.getElementById('colsBox').classList.toggle('hidden'); };
  document.querySelectorAll('#colsBox input').forEach(x => x.onchange = () => {
    const v = [...document.querySelectorAll('#colsBox input:checked')].map(y => y.dataset.col);
    try { localStorage.setItem('owColonnes', JSON.stringify(v)); } catch (e) {}
    render();
    document.getElementById('colsBox').classList.remove('hidden');
  });
  const rb = document.getElementById('btnReset');
  if (rb) rb.onclick = () => { if (confirm('Décocher tous les plots du circuit ' + current + ' ?')) { setDone(current, []); render(); } };
}


// ---- Lots ----
// Remarques d'un lot : chevauchement avec un autre lot, bornes sur un plot qui n'est pas de type Lot
function lotRemarques(l, lots, s) {
  const r = [];
  for (const o of lots) if (o !== l && o.circuit === l.circuit && o.debut < l.fin && l.debut < o.fin) r.push('Chevauche le lot ' + o.n);
  return r;
}
const lotBadges = (l, s) => s.circuits[l.circuit].slice(l.debut, l.fin + 1).map(p => p.tel);
function lotsHtml(s, c) {
  if (!s.lots) return '<div class="stop">Rouvre les fichiers .ims de ce wagon pour voir ses lots.</div>';
  if (!s.lots.length) return '<p>Aucun lot programmé.</p>';
  // un seul tableau pour tout le wagon : tous les circuits sont sur la même page
  const tri = [...s.lots].sort((a, b) => a.circuit - b.circuit || a.debut - b.debut || a.n - b.n);
  const avecRem = tri.some(l => lotRemarques(l, s.lots, s).length), avecGr = tri.some(l => groupeDe(l.n).nom), avecCote = tri.some(l => lotMain(l.n).cote);
  const avant = c && c.lots;   // comparaison : ancienne valeur barrée
  let h = `<table class="lots"><tr><th>Lot</th>${avecGr ? '<th>Groupe</th>' : ''}<th>Circuit</th><th>Du plot</th><th>Au plot</th><th>${TITRE_MORTE}</th>${avecCote ? '<th>Côté</th>' : ''}${avecRem ? '<th>Remarques</th>' : ''}</tr>`;
  for (const l of tri) {
    const rem = lotRemarques(l, s.lots, s), o = avant && avant.find(x => x.n === l.n);
    const td = (k, f, cl) => !avant ? `<td class="${cl}">${f(l[k])}</td>` : !o ? `<td class="${cl} chg">${f(l[k])}</td>`
      : `<td class="${cl}${o[k] !== l[k] ? ' chg' : ''}">${o[k] !== l[k] ? `<span class="old">${f(o[k])}</span>` : ''}${f(l[k])}</td>`;
    h += `<tr data-c="${l.circuit}" data-p="${l.debut}"><td${avant && !o ? ' class="chg"' : ''}><b>Lot ${l.n}</b>${avant && !o ? ' (ajouté)' : ''}</td>${avecGr ? `<td class="lc">${nomHtml(groupeDe(l.n))}</td>` : ''}`
      + td('circuit', x => esc(cLabel(x)), 'lc') + td('debut', x => x, '') + td('fin', x => x, '')
      + (() => { const ml = morteLue(l), mo = o ? morteLue(o) : null, chg = avant && (!o || (mo !== null && ml !== null && mo !== ml));
        return `<td class="${chg ? 'chg' : ''}">${chg && o ? `<span class="old">${texteMorte(mo)}</span>` : ''}${esc(morteTexte(l))}</td>`; })()
      + (avecCote ? `<td>${esc(lotMain(l.n).cote || '')}</td>` : '')
      + (avecRem ? `<td class="${rem.length ? 'warn' : ''} rem">${esc(rem.join(' · '))}</td>` : '') + '</tr>';
  }
  for (const o of (avant || []).filter(x => !s.lots.some(l => l.n === x.n)))
    h += `<tr><td class="chg"><span class="old">Lot ${o.n}</span></td><td class="chg" colspan="${4 + avecGr + avecRem + avecCote}">Lot supprimé (était ${esc(cLabel(o.circuit))}, plots ${o.debut} à ${o.fin})</td></tr>`;
  return h + '</table><p class="petit-gris">Touche un lot pour voir ses plots dans le tableau du circuit.</p>';
}
// Case "Lot" du tableau d'un circuit : début / fin des lots sur ce plot
function lotCase(s, n, i) {
  const ls = (s.lots || []).filter(l => l.circuit === n);
  const t = [];
  for (const l of ls) if (l.fin === i) t.push('Fin lot ' + l.n);
  for (const l of ls) if (l.debut === i) t.push('<b>Début lot ' + l.n + '</b>');
  return t.join('<br>');
}
// lots qui commencent à ce plot du circuit affiché
const lotsDebut = (s, n, i) => (s.lots || []).filter(l => l.circuit === n && l.debut === i).map(l => l.n);
function addLotsSheet(wb, s) {
  if (!s.lots || !s.lots.length) return;
  const thin = { style:'thin', color:{ rgb:'808080' } }, border = { top:thin, bottom:thin, left:thin, right:thin };
  const head = { font:{ name:'Arial', sz:10, bold:true, color:{ rgb:'FFFFFF' } }, fill:{ fgColor:{ rgb:'1F3FA6' } }, alignment:{ horizontal:'center', wrapText:true }, border };
  const cell = { font:{ name:'Arial', sz:10 }, alignment:{ horizontal:'center', vertical:'center', wrapText:true }, border };
  const rows = [['Lot','Circuit','Du plot','Au plot','Côté de déchargement (relevé)',TITRE_MORTE,'Badges','Remarques']];
  for (const l of [...s.lots].sort((a, b) => a.circuit - b.circuit || a.debut - b.debut)) rows.push([l.n, cLabel(l.circuit), l.debut, l.fin, lotMain(l.n).cote || '', morteTexte(l), lotBadges(l, s).join('\n'), lotRemarques(l, s.lots, s).join(' · ')]);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  for (let r = 0; r < rows.length; r++) for (let c = 0; c < 8; c++) {
    const ref = XLSX.utils.encode_cell({ r, c });
    if (!ws[ref]) ws[ref] = { t:'s', v:'' };
    ws[ref].s = r === 0 ? head : cell;
  }
  ws['!cols'] = [{ wch:6 }, { wch:28 }, { wch:9 }, { wch:9 }, { wch:16 }, { wch:16 }, { wch:14 }, { wch:24 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Lots');
}

// Onglet "Tous les plots" : tous les circuits à la suite, plus l'onglet des lots
function addSearchSheets(wb, s) {
  const F = { name:'Arial', sz:10 };
  const thin = { style:'thin', color:{ rgb:'808080' } };
  const border = { top:thin, bottom:thin, left:thin, right:thin };
  const head = { font:{ ...F, bold:true, color:{ rgb:'FFFFFF' } }, fill:{ fgColor:{ rgb:'1F3FA6' } }, alignment:{ horizontal:'center' }, border };
  const cell = { font:F, alignment:{ horizontal:'center' }, border };
  const rows = [['Badge','Circuit','Plot','Type de plot','Vitesse',"Temps d'attente (s)",'Profil de sécurité','Activation lame']];
  for (const n of Object.keys(s.circuits).map(Number).sort((a, b) => a - b))
    s.circuits[n].forEach((p, i) => rows.push([p.tel, cLabel(n), i, typeAffiche(p, s.circuits[n], i), p.vitesse, p.attente, p.profil, p.lame]));
  const all = XLSX.utils.aoa_to_sheet(rows);
  for (let r = 0; r < rows.length; r++) for (let c = 0; c < 8; c++) {
    const ref = XLSX.utils.encode_cell({ r, c });
    if (!all[ref]) all[ref] = { t:'s', v:'' };
    all[ref].s = r === 0 ? head : cell;
  }
  all['!cols'] = [{ wch:13 }, { wch:26 }, { wch:7 }, { wch:24 }, { wch:10 }, { wch:18 }, { wch:16 }, { wch:14 }];
  XLSX.utils.book_append_sheet(wb, all, 'Tous les plots');
  addLotsSheet(wb, s);
  addDistributionSheet(wb, s);
}

function exportXlsx() {
  const s = saves[+document.getElementById('selMain').value];
  const wb = XLSX.utils.book_new();
  const thin = { style:'thin', color:{ rgb:'808080' } };
  const border = { top:thin, bottom:thin, left:thin, right:thin };
  const base = { font:{ name:'Arial', sz:10 }, alignment:{ horizontal:'center' }, border };
  const head = { font:{ name:'Arial', sz:10, bold:true, color:{ rgb:'FFFFFF' } }, fill:{ fgColor:{ rgb:'1F3FA6' } }, alignment:{ horizontal:'center' }, border };
  const hdr = ['N° du plot','Lot','Type de plot','Vitesse',"Temps d'attente (s)",'Côté de déchargement','Profil de sécurité','Activation lame','Badge','Remarques'];
  for (const n of Object.keys(s.circuits).map(Number).sort((a, b) => a - b)) {
    const plots = s.circuits[n];
    const rows = [
      [`Réglage ${cLabel(n)}`],
      ['Nom du circuit : ' + cName(n), '', 'Date : ' + (s.date ? s.date.toLocaleDateString('fr-FR') : ''), '', 'Opérateur :', '', 'Wagon : ' + serial],
      ['Ferme : ' + (meta().ferme || ''), '', 'Concession : ' + (meta().conc || '')],
      hdr,
      ...plots.map((p, i) => [i, lotCase(s, n, i).replace(/<br>/g, ' / ').replace(/<\/?b>/g, ''), typeAffiche(p, plots, i), p.vitesse, p.attente, p.cote, p.profil, p.lame, p.tel, Object.values(checks(p, plots, i)).join(' · ')])
    ];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!merges'] = [{ s:{ r:0, c:0 }, e:{ r:0, c:9 } }];
    ws['!cols'] = [11,22,14,12,19,22,17,15,13,34].map(w => ({ wch:w }));
    ws['A1'].s = { font:{ name:'Arial', sz:14, bold:true }, alignment:{ horizontal:'center' } };
    for (const a of ['A2','C2','E2','G2','A3','C3']) if (ws[a]) ws[a].s = { font:{ name:'Arial', sz:10 } };
    for (let c = 0; c < 10; c++) {
      ws[XLSX.utils.encode_cell({ r:3, c })].s = head;
      for (let r = 4; r < 4 + plots.length; r++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (!ws[ref]) ws[ref] = { t:'s', v:'' };
        const st = JSON.parse(JSON.stringify(base));
        if ((r - 4) % 2) st.fill = { fgColor:{ rgb:'D9E1F2' } };
        if (c === 9) { st.alignment = { horizontal:'left' }; st.font.color = { rgb:'B9770E' }; }
        ws[ref].s = st;
      }
    }
    XLSX.utils.book_append_sheet(wb, ws, ('C' + n + (cName(n) ? ' ' + cName(n) : '')).replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 31));
  }
  addSearchSheets(wb, s);
  const d = s.date ? s.date.toISOString().slice(0, 10) : 'sauvegarde';
  const fe = (meta().ferme || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim();
  const xl = XLSX.write(wb, { bookType:'xlsx', type:'array' });
  enregistrer(`Reglage circuits OptiWagon ${fe ? fe + ' ' : ''}${serial} ${d}.xlsx`,
    new Blob([xl], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}

// la liste est copiée puis vidée, pour pouvoir rouvrir les mêmes fichiers juste après
document.getElementById('inDir').onchange = document.getElementById('inFiles').onchange = e => { const l = [...e.target.files]; e.target.value = ''; loadFiles(l); };
// Android ne connaît pas l'extension .ims : avec le filtre « .ims,.zip », il grise les .ims et ne laisse choisir que les .zip
if (/Android/i.test(navigator.userAgent)) ['inFiles', 'inAdd'].forEach(id => document.getElementById(id).removeAttribute('accept'));
// Ajouter des sauvegardes (.ims ou .zip) au wagon ouvert
document.getElementById('inAdd').onchange = async e => {
  const lus = await lireIms((await deplier([...e.target.files])).filter(f => /\.ims$/i.test(f.name)));
  e.target.value = '';
  if (!lus.length) { alert('Aucune sauvegarde .ims trouvée.'); return; }
  const nomW = meta().ferme || serial;
  if (trierParWagon(saves).length > 1) { alert('Ce wagon contient déjà des sauvegardes de deux wagons. Sépare-les avant d\'en ajouter.'); return; }
  const bons = lus.filter(s => badgesCommuns(saves[0], s));
  if (bons.some(s => !memesBadges(saves[0], s)) && !confirm(TXT_AUTRE_WAGON(nomW))) return;
  const dejaLa = new Set(saves.map(s => +s.date));
  const refus = remember(serial, lus);
  if (refus.length) alert(texteRefus(refus, nomW));
  if (refus.length === lus.length) return;
  saves = savesDe(serial);
  openWagon();
  const n = saves.filter(s => !dejaLa.has(+s.date)).length;
  alert(n > 0 ? n + ' sauvegarde' + (n > 1 ? 's' : '') + ' ajoutée' + (n > 1 ? 's' : '') + ' (' + saves.length + ' en tout). Choisis-les dans « Sauvegarde affichée » ou « Comparer avec ».'
              : 'Ces sauvegardes étaient déjà dans le wagon.');
};
document.getElementById('selMain').onchange = document.getElementById('selCmp').onchange = () => { renderCmp(); render(); };
document.getElementById('btnXlsx').onclick = exportXlsx;
const stockagePret = stockageInit();
// l'accueil a besoin des autres scripts (écart avec la référence) : on attend que la page soit chargée
Promise.all([stockagePret, new Promise(r => document.readyState === 'loading' ? addEventListener('DOMContentLoaded', r) : r())]).then(renderMemo);

// Le téléphone affiche l'UID ISO 15693 octet par octet (ex. 5A:61:46:14:53:01:04:E0).
// Le wagon garde les 4 premiers octets dans l'ordre inverse : 1446615A.
function nfcToBadge(txt) {
  const hex = txt.toUpperCase().replace(/[^0-9A-F]/g, '');
  if (hex.length === 16 || (hex.length === 8 && /[:\s-]/.test(txt))) {
    const b = hex.slice(0, 8).match(/../g);
    return b.reverse().join('');
  }
  return hex.length === 8 ? hex : null;
}
function findBadge() {
  const out = document.getElementById('nfcRes');
  const v = document.getElementById('nfc').value.trim();
  if (!v) { out.innerHTML = ''; hl = null; render(); return; }
  const badge = nfcToBadge(v);
  if (!badge) { out.innerHTML = '<div class="miss">Numéro non reconnu</div>'; return; }
  const s = saves[+document.getElementById('selMain').value];
  const hits = [];
  for (const n in s.circuits) s.circuits[n].forEach((p, i) => { if (p.badge === badge) hits.push([+n, i, p]); });
  hl = badge;
  const tel = badge.match(/../g).reverse().join(':');
  out.innerHTML = hits.length
    ? '<div class="hits">' + hits.map(([n, i, p]) => `<div class="hit" data-c="${n}"><b>${esc(cLabel(n))} · plot ${i}</b><br>${esc(p.type)} · ${p.vitesse}${p.attente ? ' · ' + p.attente + ' s' : ''} · profil ${p.profil} · lame ${p.lame}</div>`).join('') + '</div>'
    : `<div class="miss">${tel} : badge absent de cette sauvegarde</div>`;
  out.querySelectorAll('.hit').forEach(x => x.onclick = () => { current = +x.dataset.c; render(); document.querySelector('tr.hl')?.scrollIntoView({ block:'center', behavior:'smooth' }); });
  if (guide) { guideScan(hits, tel); return; }
  if (hits.length && !hits.some(x => x[0] === current)) current = hits[0][0];
  // hors tour guidé, le scan ne fait qu'afficher : rien n'est coché
  render();
  if (navigator.vibrate) navigator.vibrate(hits.length ? 200 : [120, 80, 120, 80, 120]);
  beep(hits.length > 0 ? 'ok' : 'bad');
}

// ---- Tour guidé : on suit le circuit affiché dans l'ordre des plots ----
let guide = false, guideMsg = null;
function curPlots() { return saves[+document.getElementById('selMain').value].circuits[current] || []; }
function nextExpected() {
  const d = doneSet(current), n = curPlots().length;
  for (let i = 0; i < n; i++) if (!d.has(i)) return i;
  return -1;
}
function renderGuide() {
  const g = document.getElementById('guide');
  g.classList.toggle('hidden', !guide);
  if (!guide) return;
  const pl = curPlots(), nx = nextExpected(), d = doneSet(current).size;
  let top;
  if (nx < 0) top = `<div class="next">Circuit ${current} terminé : ${pl.length} / ${pl.length} plots ✓</div>`;
  else {
    const p = pl[nx];
    top = `<div>${esc(cLabel(current))} · ${d} / ${pl.length} vérifiés</div><div class="next">Prochain : plot ${nx} · ${esc(typeAffiche(p, pl, nx))}</div>
      <div>${p.vitesse}${p.attente ? ' · ' + p.attente + ' s' : ''} · profil ${p.profil} · lame ${p.lame} · badge ${p.tel}</div>`;
    const ld = lotsDebut(saves[+document.getElementById('selMain').value], current, nx);
    if (ld.length) top += `<div class="next">Début du lot ${ld.join(' et ')}</div>`;
  }
  g.innerHTML = top + (guideMsg ? `<div class="msg ${guideMsg[0]}">${guideMsg[1]}</div>` : '');
}
function guideScan(hits, tel) {
  const nx = nextExpected();
  const mine = hits.filter(x => x[0] === current).map(x => x[1]);
  let kind, msg, vi = null;
  if (!mine.length) {
    const ail = hits.map(x => 'circuit ' + x[0] + ' plot ' + x[1]).join(', ');
    kind = 'bad'; msg = `${tel} n'est pas dans le circuit ${current}` + (ail ? ` (il est en ${ail})` : ' ni dans aucun circuit');
  } else {
    const d = doneSet(current);
    // si le badge sert plusieurs fois dans le circuit, on prend l'occurrence non vérifiée la plus proche
    const i = mine.find(k => k >= nx && !d.has(k)) ?? mine.find(k => !d.has(k)) ?? mine[0];
    if (!d.has(i)) vi = i;
    if (d.has(i)) { kind = 'warn'; msg = `Plot ${i} déjà vérifié`; }
    else if (i === nx) { toggleDone(current, i); kind = 'ok'; msg = `Plot ${i} OK`; }
    else if (i > nx) {
      toggleDone(current, i);
      const skipped = []; for (let k = nx; k < i; k++) if (!d.has(k)) skipped.push(k);
      kind = 'warn'; msg = `Plot ${i} validé, mais plot${skipped.length > 1 ? 's' : ''} ${skipped.join(', ')} sauté${skipped.length > 1 ? 's' : ''} : badge manquant, illisible ou mal placé ?`;
    } else { toggleDone(current, i); kind = 'warn'; msg = `Plot ${i} validé, mais arrivé dans le désordre`; }
  }
  if (vi !== null) {
    const ld = lotsDebut(saves[+document.getElementById('selMain').value], current, vi);
    if (ld.length) msg += ` · tu entres dans le lot ${ld.join(' et ')}`;
  }
  if (kind !== 'bad' && nextExpected() < 0) { kind = 'end'; msg = 'Circuit terminé, tous les plots sont vérifiés'; }
  guideMsg = [kind === 'end' ? 'ok' : kind, msg];
  render();
  document.querySelector('tr.next')?.scrollIntoView({ block:'center', behavior:'smooth' });
  if (navigator.vibrate) navigator.vibrate({ ok:200, end:[200, 100, 200, 100, 400], warn:[300, 150, 300], bad:[120, 80, 120, 80, 120] }[kind]);
  beep(kind);
}
document.getElementById('btnGuide').onclick = () => {
  guide = !guide; guideMsg = null;
  const b = document.getElementById('btnGuide');
  b.classList.toggle('on', guide); b.textContent = guide ? 'Arrêter le tour' : 'Tour guidé';
  try { if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) {}
  render();
  if (guide) document.querySelector('tr.next')?.scrollIntoView({ block:'center', behavior:'smooth' });
};

// Bip : aigu si trouvé, deux bips graves si inconnu
let audio = null;
function beep(kind) {
  const tones = {
    ok:   [[1320, 0, .15]],
    warn: [[880, 0, .18], [660, .25, .25]],
    bad:  [[330, 0, .15], [330, .22, .15]],
    end:  [[880, 0, .12], [1100, .15, .12], [1320, .3, .3]]
  };
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    const t0 = audio.currentTime;
    (tones[kind] || tones.ok).forEach(([f, d, len]) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.type = 'square';
      g.gain.setValueAtTime(.25, t0 + d); g.gain.exponentialRampToValueAtTime(.001, t0 + d + len);
      o.connect(g).connect(audio.destination); o.start(t0 + d); o.stop(t0 + d + len);
    });
  } catch (e) {}
}

// Scan NFC : lecteur natif dans l'appli Android, Web NFC dans Chrome Android (page en https)
let nfcCtrl = null, nfcEcoute = null;
const nfcNatif = natif && Capacitor.Plugins.NfcUid;
if (nfcNatif || 'NDEFReader' in window) document.getElementById('btnScan').classList.remove('hidden');
function badgeLu(sn) {
  document.getElementById('nfc').value = sn.toUpperCase(); findBadge();
  const cle = sn.toUpperCase().split(':').slice(0, 4).join(':'), s = saves[+document.getElementById('selMain').value], vus = [];
  if (s) for (const n in s.circuits) s.circuits[n].forEach((p, i) => { if (p.tel === cle) vus.push(`Circuit ${n} · plot ${i} · ${p.type}`); });
  banniereBadge(vus.length ? vus.join(' / ') : 'Badge ' + cle + ' : absent de ce wagon');
}
document.getElementById('btnScan').onclick = async () => {
  const btn = document.getElementById('btnScan'), st = document.getElementById('scanSt');
  const arret = () => { btn.textContent = 'Scanner NFC'; btn.classList.remove('on'); st.textContent = ''; banniereNfc(false); };
  if (nfcCtrl) { nfcCtrl.abort(); nfcCtrl = null; arret(); return; }
  if (nfcEcoute) { nfcEcoute.remove(); nfcEcoute = null; nfcNatif.arreter(); arret(); return; }
  // le navigateur n'autorise le son qu'après un appui : on prépare l'audio ici
  try { if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) {}
  const actif = () => { btn.textContent = 'Scan actif - arrêter'; btn.classList.add('on'); st.textContent = 'Pose le dos du téléphone sur le plot.'; banniereNfc(true); };
  if (nfcNatif) {
    try {
      await nfcNatif.demarrer();
      nfcEcoute = await nfcNatif.addListener('badge', ev => { if (ev.serialNumber) badgeLu(ev.serialNumber); });
      actif();
    } catch (err) { st.textContent = (err && err.message) || 'Erreur NFC'; }
    return;
  }
  try {
    const r = new NDEFReader();
    nfcCtrl = new AbortController();
    await r.scan({ signal: nfcCtrl.signal });
    actif();
    r.onreading = ev => { if (ev.serialNumber) badgeLu(ev.serialNumber); };
    r.onreadingerror = () => { st.textContent = 'Lecture ratée, recommence en gardant le téléphone immobile.'; };
  } catch (err) {
    nfcCtrl = null;
    st.textContent = err.name === 'NotAllowedError' ? 'Autorisation NFC refusée : autorise-la dans les réglages du site.' : 'Erreur NFC : ' + err.message;
  }
};
// Bannière visible tant que le scan NFC est actif, sur tous les écrans
function banniereNfc(on) {
  const b = document.getElementById('nfcBan');
  b.classList.toggle('hidden', !on);
  if (on) banniereBadge('Scan NFC actif : pose le téléphone sur un plot');
  document.body.classList.toggle('nfc-on', on);
}
document.getElementById('nfcBanStop').onclick = () => document.getElementById('btnScan').click();
// dernier badge lu, affiché dans la bannière
function banniereBadge(txt) { const t = document.getElementById('nfcBanTxt'); if (t) t.textContent = txt; }

// Bouton retour d'Android : revient à la liste des wagons, puis quitte l'appli
if (natif && Capacitor.Plugins.App) Capacitor.Plugins.App.addListener('backButton', () => {
  if (!document.getElementById('zoom').classList.contains('hidden')) document.getElementById('zoom').classList.add('hidden');
  else if (!document.getElementById('view').classList.contains('hidden')) document.getElementById('btnHome').click();
  else Capacitor.Plugins.App.exitApp();
});
document.getElementById('btnHome').onclick = () => {
  if (brouillon) { if (!confirm('Des modifications de l\'onglet « Réglage » ne sont pas validées. Les abandonner ?')) return; brouillon = null; }
  document.body.classList.add('accueil');
  document.getElementById('view').classList.add('hidden');
  document.getElementById('drop').classList.remove('hidden');
  document.getElementById('btnXlsx').disabled = true;
  document.getElementById('btnPdf').disabled = true;
  renderMemo();
};
document.getElementById('nfc').oninput = findBadge;

// glisser-déposer, y compris un dossier entier
const drop = document.getElementById('drop');
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = async e => {
  e.preventDefault(); drop.classList.remove('over');
  const files = [];
  const walk = entry => new Promise(res => {
    if (entry.isFile) entry.file(f => { Object.defineProperty(f, 'webkitRelativePath', { value: entry.fullPath.replace(/^\//, '') }); files.push(f); res(); });
    else entry.createReader().readEntries(async ents => { for (const x of ents) await walk(x); res(); });
  });
  for (const it of e.dataTransfer.items) { const en = it.webkitGetAsEntry && it.webkitGetAsEntry(); if (en) await walk(en); }
  loadFiles(files.length ? files : e.dataTransfer.files);
};
document.body.ondragover = e => e.preventDefault();
document.body.ondrop = e => e.preventDefault();

// le logo et le nom ramènent aussi à l'accueil
document.getElementById('lienAccueil').onclick = e => {
  e.preventDefault();
  if (!document.body.classList.contains('accueil')) document.getElementById('btnHome').click();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

