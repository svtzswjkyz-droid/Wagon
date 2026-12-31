// Compte OptiWagon : connexion par mail et mot de passe (Firebase), et synchronisation des wagons.
// Un seul espace commun (« flotte ») : toute personne autorisée voit et modifie tous les wagons.
// Les accès sont gérés dans l'outil (page Utilisateurs, réservée aux administrateurs) : liste « acces »,
// une fiche par adresse mail. La base refuse tout à une adresse absente de cette liste.
// Les wagons restent aussi dans l'appareil : l'outil marche hors réseau et rattrape la synchro au retour.
// Les plots cochés pendant un tour guidé ne sont pas synchronisés (propres à chaque téléphone).

const FB_CONFIG = {
  apiKey: 'AIzaSyB3WLaJXvokG0thSGMVtDRZ98NGjZ8UuHM',
  authDomain: 'optiwagon.firebaseapp.com',
  projectId: 'optiwagon',
  storageBucket: 'optiwagon.firebasestorage.app',
  messagingSenderId: '736396760144',
  appId: '1:736396760144:web:f66ad39cd8b05e4f67ed55'
};
const FB_COLL = 'flotte';
const FB_MAX = 950000;           // taille maxi d'un wagon dans la base (limite Firestore : 1 Mo)

// essais en local uniquement : émulateurs Firebase sur l'ordinateur de développement
const FB_EMU = (() => { try { return location.hostname === 'localhost' && localStorage.getItem('owEmu'); } catch (e) { return null; } })();
const fbApp = FB.initializeApp(FB_EMU ? { ...FB_CONFIG, projectId: 'demo-optiwagon', apiKey: 'demo' } : FB_CONFIG);
const fbAuth = FB.initializeAuth(fbApp, { persistence: [FB.indexedDBLocalPersistence, FB.browserLocalPersistence] });
const fbDb = FB.getFirestore(fbApp);
if (FB_EMU) { FB.connectAuthEmulator(fbAuth, 'http://127.0.0.1:9099', { disableWarnings: true }); FB.connectFirestoreEmulator(fbDb, '127.0.0.1', 8080); }
fbAuth.languageCode = 'fr';     // mails de Firebase (mot de passe) en français
let fbAdmin = false;

let fbUser = null, fbDistant = {}, fbIdsLocaux = null, fbEcoute = null, fbMinuteur = 0, fbEnAttente = 0, fbTropGros = {};

// ---------- écran de connexion ----------
function ecranConnexion() {
  if (document.getElementById('connexion')) return;
  const box = document.createElement('div');
  box.id = 'connexion';
  box.innerHTML = `<form><img src="img/logo.svg" alt=""><h1>OptiWagon</h1>
    <label>Adresse mail<input id="cxMail" type="email" autocomplete="username" required></label>
    <label>Mot de passe<input id="cxMdp" type="password" autocomplete="current-password" required></label>
    <button id="cxOk">Se connecter</button>
    <p id="cxErr"></p>
    <a href="#" id="cxOubli">Mot de passe oublié ?</a></form>`;
  document.body.appendChild(box);
  document.body.classList.add('verrou');
  const err = t => { box.querySelector('#cxErr').textContent = t; };
  box.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const b = box.querySelector('#cxOk');
    b.disabled = true; b.textContent = 'Connexion…'; err('');
    try {
      await FB.signInWithEmailAndPassword(fbAuth, box.querySelector('#cxMail').value.trim(), box.querySelector('#cxMdp').value);
    } catch (x) {
      const c = x && x.code || '';
      err(c.includes('network') ? 'Pas de réseau : la première connexion demande internet.'
        : c.includes('too-many') ? 'Trop d\'essais. Réessaie dans quelques minutes.'
        : 'Adresse mail ou mot de passe incorrect.');
    }
    b.disabled = false; b.textContent = 'Se connecter';
  };
  box.querySelector('#cxOubli').onclick = async e => {
    e.preventDefault();
    const mail = box.querySelector('#cxMail').value.trim();
    if (!mail) { err('Tape d\'abord ton adresse mail.'); return; }
    try { await FB.sendPasswordResetEmail(fbAuth, mail); } catch (x) {}
    err('Si ce compte existe, un mail pour choisir un nouveau mot de passe vient de partir.');
  };
}
function fermerConnexion() {
  const b = document.getElementById('connexion');
  if (b) b.remove();
  document.body.classList.remove('verrou');
}

// ---------- historique des modifications ----------
// Chaque envoi d'un wagon est noté dans « historique » : qui, quand, quel wagon et quoi.
// Les envois rapprochés d'une même personne sur un même wagon (dessin d'un circuit clic par clic)
// sont regroupés dans une seule ligne pendant 15 minutes.
const FB_HIST = 'historique';
let fbJournal = {};
function resumeChangements(ancien, neuf) {
  if (!ancien) return ['wagon ajouté'];
  const out = [], a = ancien.meta || {}, b = neuf.meta || {};
  if ((a.ferme || '') !== (b.ferme || '')) out.push(`ferme : ${b.ferme || '(vide)'}`);
  if ((a.conc || '') !== (b.conc || '')) out.push(`concession : ${b.conc || '(vide)'}`);
  const na = a.circuits || {}, nb = b.circuits || {};
  for (const n of new Set([...Object.keys(na), ...Object.keys(nb)])) if ((na[n] || '') !== (nb[n] || '')) out.push(`nom du circuit ${n} : ${nb[n] || '(vide)'}`);
  const ra = a.recettes || {}, rb = b.recettes || {};
  for (const n of new Set([...Object.keys(ra), ...Object.keys(rb)])) if ((ra[n] || '') !== (rb[n] || '')) out.push(`recette de la séquence ${n} : ${rb[n] || '(vide)'}`);
  const oa = a.recettesOk || {}, ob = b.recettesOk || {};
  for (const n of Object.keys(ob)) if (!oa[n]) out.push(`séquence ${n} confirmée sur place`);
  const ga = a.groupes || {}, gb = b.groupes || {};
  for (const n of new Set([...Object.keys(ga), ...Object.keys(gb)])) {
    const x = ga[n] || {}, y = gb[n] || {};
    if ((x.nom || '') !== (y.nom || '')) out.push(`groupe du lot ${n} : ${y.nom || '(vide)'}`);
    if (!x.ok && y.ok) out.push(`lot ${n} confirmé sur place`);
  }
  const la = a.lotsMain || {}, lb = b.lotsMain || {};
  for (const n of new Set([...Object.keys(la), ...Object.keys(lb)])) if ((la[n] || {}).le !== (lb[n] || {}).le) {
    const y = lb[n] || {};
    out.push(`lot ${n}, relevé sur le wagon : côté ${y.cote || '(vide)'}, longueur morte ${texteMorte(y.morte) || '(vide)'}`);
  }
  if ((a.delpro || {}).le !== (b.delpro || {}).le) out.push('données DelPro importées');
  const ja = ((ancien.reference || {}).journal || [])[0], jb = ((neuf.reference || {}).journal || [])[0];
  if (jb && (!ja || ja.le !== jb.le)) out.push('réglage validé : ' + jb.quoi);
  const ca = a.carte || {}, cb = b.carte || {};
  for (const n of new Set([...Object.keys(ca), ...Object.keys(cb)])) if (JSON.stringify(ca[n] || {}) !== JSON.stringify(cb[n] || {})) out.push(`tracé du circuit ${n}`);
  if (!!a.sansCarte !== !!b.sansCarte) out.push(b.sansCarte ? 'carte désactivée' : 'carte activée');
  if ((a.plaque || '') !== (b.plaque || '')) out.push(b.plaque ? 'photo de la plaque' : 'photo de la plaque retirée');
  const da = new Set((ancien.saves || []).map(s => String(s.date))), dates = (neuf.saves || []).filter(s => !da.has(String(s.date)));
  for (const s of dates) out.push('sauvegarde du ' + (s.date ? new Date(s.date).toLocaleDateString('fr-FR') : '?') + ' ajoutée');
  return out.length ? out : ['modifications diverses'];
}
function noterHistorique(id, quoi, ferme) {
  if (!fbUser) return;
  const t = Date.now(), j = fbJournal[id];
  let cle, liste;
  if (j && t - j.at < 15 * 60000) { cle = j.cle; liste = [...new Set([...j.quoi, ...quoi])]; }
  else { cle = t + '-' + Math.random().toString(36).slice(2, 8); liste = quoi; }
  fbJournal[id] = { cle, at: t, quoi: liste };
  FB.setDoc(FB.doc(fbDb, FB_HIST, cle), { at: t, par: fbUser.email || '', wagon: id, ferme: ferme || '', quoi: liste })
    .catch(e => console.warn('historique', e));
}
async function montrerHistorique() {
  const box = document.getElementById('qrBox');
  box.innerHTML = '<div class="qrin hist"><h2>Historique des modifications</h2><p>Chargement…</p></div>';
  box.classList.remove('hidden');
  let lignes = [];
  try {
    const r = await FB.getDocs(FB.query(FB.collection(fbDb, FB_HIST), FB.orderBy('at', 'desc'), FB.limit(200)));
    r.forEach(d => lignes.push(d.data()));
  } catch (e) { lignes = null; }
  const quand = t => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  box.innerHTML = `<div class="qrin hist"><h2>Historique des modifications</h2>
    ${lignes === null ? '<p>Historique indisponible (pas de réseau ?).</p>' : !lignes.length ? '<p>Aucune modification pour l\'instant.</p>'
      : `<table><thead><tr><th>Date</th><th>Par</th><th>Wagon</th><th>Modification</th></tr></thead><tbody>${lignes.map(l =>
        `<tr><td>${quand(l.at)}</td><td>${esc((l.par || '').split('@')[0])}</td><td>${esc(l.ferme || l.wagon)}${l.ferme ? `<small> ${esc(l.wagon)}</small>` : ''}</td><td>${esc((l.quoi || []).join(' · '))}</td></tr>`).join('')}</tbody></table>`}
    <div class="qrb"><button id="qrClose">Fermer</button></div></div>`;
  document.getElementById('qrClose').onclick = () => box.classList.add('hidden');
}

// ---------- synchronisation ----------
// Texte d'un wagon tel qu'il est rangé dans la base (sans la date de synchro locale)
function texteWagon(w) { const c = { ...w }; delete c.maj; return JSON.stringify(c); }
// Fiche envoyée dans la base. D'habitude { data: texte du wagon }. Un wagon trop lourd (beaucoup de sauvegardes et une photo)
// est envoyé dans { lourd } : les circuits, presque toujours identiques d'une nuit à l'autre, n'y sont écrits qu'une fois.
function versFiche(w) {
  const data = texteWagon(w);
  if (data.length <= FB_MAX) return { data };
  const table = [], rang = new Map();
  const reduit = s => s && s.circuits ? { ...s, circuits: Object.fromEntries(Object.entries(s.circuits).map(([n, p]) => {
    const t = JSON.stringify(p);
    if (!rang.has(t)) { rang.set(t, table.length); table.push(p); }
    return [n, rang.get(t)];
  })) } : s;
  const c = { ...w, saves: (w.saves || []).map(reduit) };
  if (w.ref) c.ref = reduit(w.ref);
  if (w.reference) c.reference = { ...w.reference, save: reduit(w.reference.save) };
  return { lourd: texteWagon({ w: c, table }) };
}
function deFiche(d) {
  if (!d.lourd) return JSON.parse(d.data);
  const { w, table } = JSON.parse(d.lourd);
  const entier = s => s && s.circuits ? { ...s, circuits: Object.fromEntries(Object.entries(s.circuits).map(([n, i]) => [n, table[i]])) } : s;
  w.saves = w.saves.map(entier);
  if (w.ref) w.ref = entier(w.ref);
  if (w.reference) w.reference.save = entier(w.reference.save);
  delete w.maj;
  return w;
}
const contenuFiche = d => d.lourd || d.data;

// Toute écriture locale des wagons déclenche un envoi, 2 s plus tard
const _memSaveLocal = memSave;
memSave = function (m) { _memSaveLocal(m); if (fbUser && fbIdsLocaux) planifierEnvoi(); };
function planifierEnvoi() { clearTimeout(fbMinuteur); fbMinuteur = setTimeout(envoyer, 2000); }

async function envoyer() {
  if (!fbUser || !fbIdsLocaux) return;
  const m = memLoad(), maintenant = Date.now();
  let modif = false;
  for (const id in m) {
    const fiche = versFiche(m[id]), s = contenuFiche(fiche), d = fbDistant[id];
    if (d && !d.suppr && contenuFiche(d) === s) continue;
    if (s.length > FB_MAX) {
      if (!fbTropGros[id]) { fbTropGros[id] = 1; alert(`Le wagon ${id} est trop lourd pour être synchronisé (trop de sauvegardes ou de photos). Il reste sur cet appareil.`); }
      continue;
    }
    let ancien = null;
    try { ancien = d && !d.suppr ? deFiche(d) : null; } catch (e) {}
    noterHistorique(id, resumeChangements(ancien, m[id]), (m[id].meta || {}).ferme);
    fbDistant[id] = { at: maintenant, ...fiche };
    m[id].maj = maintenant; modif = true;
    ecrireDistant(id, { at: maintenant, ...fiche, par: fbUser.email || '' });
  }
  // wagons retirés sur cet appareil : retirés pour tout le monde
  for (const id of fbIdsLocaux) if (!m[id] && fbDistant[id] && !fbDistant[id].suppr) {
    let ferme = '';
    try { ferme = (deFiche(fbDistant[id]).meta || {}).ferme || ''; } catch (e) {}
    noterHistorique(id, ['wagon retiré'], ferme);
    fbDistant[id] = { at: maintenant, suppr: true };
    ecrireDistant(id, { at: maintenant, suppr: true, par: fbUser.email || '' });
  }
  fbIdsLocaux = new Set(Object.keys(m));
  if (modif) _memSaveLocal(m);
}
function ecrireDistant(id, val) {
  fbEnAttente++; majEtatSynchro();
  FB.setDoc(FB.doc(fbDb, FB_COLL, id), val)
    .catch(e => console.warn('synchro', id, e))
    .finally(() => { fbEnAttente--; majEtatSynchro(); });
}

// Réception : ce qui vient de la base remplace la version locale quand c'est plus récent.
// Les sauvegardes, elles, sont toujours réunies : deux personnes qui en ajoutent chacune de leur côté ne s'effacent rien.
function ecouter() {
  if (fbEcoute) fbEcoute();
  fbIdsLocaux = null;
  fbEcoute = FB.onSnapshot(FB.collection(fbDb, FB_COLL), { includeMetadataChanges: true }, snap => {
    const m = memLoad();
    let change = false, aRenvoyer = false;
    snap.docChanges().forEach(ch => {
      if (ch.type === 'removed') return;
      const id = ch.doc.id, d = ch.doc.data();
      fbDistant[id] = d;
      const loc = m[id];
      if (d.suppr) {
        if (loc && (loc.maj || 0) < d.at) { delete m[id]; change = true; }
        return;
      }
      if (loc && contenuFiche(versFiche(loc)) === contenuFiche(d)) { if ((loc.maj || 0) !== d.at) { loc.maj = d.at; change = true; } return; }
      let dist;
      try { dist = deFiche(d); } catch (e) { return; }
      if (!loc) { m[id] = { ...dist, maj: d.at }; change = true; return; }
      const distGagne = (loc.maj || 0) < d.at, [g, autre] = distGagne ? [dist, loc] : [loc, dist];
      // sauvegardes retirées (ou remises) : la décision la plus récente compte
      const ot = { ...(g.otees || {}) };
      for (const [k, v] of Object.entries(autre.otees || {})) if (Math.abs(v) > Math.abs(ot[k] || 0)) ot[k] = v;
      const reunies = fusionSaves(g.saves || [], autre.saves || []).filter(s => !(ot[s.date] > 0));
      // la référence la plus récente est gardée : une ancienne version de l'appli l'enlève du wagon sans le savoir
      const ref = autre.reference && (!g.reference || autre.reference.le > g.reference.le) ? autre.reference : g.reference;
      const otPlus = JSON.stringify(ot) !== JSON.stringify(g.otees || {});
      const plus = ref !== g.reference || otPlus || JSON.stringify(reunies) !== JSON.stringify(g.saves || []);
      if (plus) aRenvoyer = true;
      if (distGagne || plus) { m[id] = { ...g, saves: reunies, maj: distGagne ? d.at : loc.maj, ...(ref && { reference: ref }), ...(Object.keys(ot).length && { otees: ot }) }; change = true; }
    });
    if (change) {
      _memSaveLocal(m);
      if (document.body.classList.contains('accueil') && typeof renderMemo === 'function') renderMemo();
    }
    // premier passage : on envoie ensuite ce que cet appareil a de plus récent ou de nouveau.
    // Pas tant que la réponse vient du cache (hors réseau) : elle est vide, et l'appareil renverrait
    // ses vieilles versions par-dessus celles des autres au retour du réseau.
    if (!fbIdsLocaux && snap.metadata.fromCache) { majEtatSynchro(); return; }
    if (fbIdsLocaux && aRenvoyer) planifierEnvoi();
    if (!fbIdsLocaux) { fbIdsLocaux = new Set(Object.keys(memLoad())); envoyer(); }
    majEtatSynchro();
  }, e => { console.warn('écoute', e); majEtatSynchro(true); });
}

function majEtatSynchro(erreur) {
  const t = document.getElementById('cxEtat');
  if (!t) return;
  t.textContent = erreur ? 'synchro impossible pour l\'instant'
    : !navigator.onLine ? 'hors réseau, synchro au retour du réseau'
    : fbEnAttente ? 'synchro en cours…' : 'wagons à jour';
}
addEventListener('online', () => { majEtatSynchro(); planifierEnvoi(); });
addEventListener('offline', () => majEtatSynchro());

// ---------- état de connexion ----------
FB.onAuthStateChanged(fbAuth, async u => {
  await stockagePret;   // les wagons de l'appareil doivent être lus avant la synchro
  fbUser = u;
  document.body.classList.remove('attente');
  const pied = document.getElementById('compte');
  if (!u) {
    if (fbEcoute) { fbEcoute(); fbEcoute = null; }
    fbIdsLocaux = null;
    if (pied) pied.innerHTML = '';
    ecranConnexion();
    return;
  }
  // l'adresse doit être dans la liste des accès (vérifié aussi par la base elle-même)
  let fiche = null;
  try {
    const d = await FB.getDoc(FB.doc(fbDb, 'acces', (u.email || '').toLowerCase()));
    fiche = d.exists() ? d.data() : false;
    try { localStorage.setItem('owAccesOk', fiche ? (u.email || '') : ''); } catch (e) {}
  } catch (e) {
    // hors réseau : on se fie à la dernière vérification faite sur cet appareil
    try { fiche = localStorage.getItem('owAccesOk') === (u.email || '') ? { role: 'tech' } : null; } catch (x) { fiche = null; }
  }
  if (fiche === false) {
    await FB.signOut(fbAuth);
    ecranConnexion();
    const e = document.getElementById('cxErr');
    if (e) e.textContent = 'Ce compte n\'a pas accès à OptiWagon. Demande l\'accès à ton responsable technique.';
    return;
  }
  fbAdmin = !!(fiche && fiche.role === 'admin');
  fermerConnexion();
  if (pied) {
    pied.innerHTML = `<span>Connecté : <b>${esc(u.email || '')}</b> · <span id="cxEtat"></span></span><span>${fbAdmin ? '<button id="cxUsers">Utilisateurs</button>' : ''}<button id="cxHist">Historique</button><button id="cxSortir">Se déconnecter</button></span>`;
    document.getElementById('cxHist').onclick = montrerHistorique;
    if (fbAdmin) document.getElementById('cxUsers').onclick = montrerUtilisateurs;
    document.getElementById('cxSortir').onclick = () => {
      if (confirm('Se déconnecter ? Les wagons restent sur cet appareil, mais l\'outil redemandera le mot de passe.')) FB.signOut(fbAuth);
    };
  }
  ecouter();
});
// en attendant de savoir si l'appareil est déjà connecté, l'écran reste masqué
document.body.classList.add('attente');

// ---------- utilisateurs (administrateurs seulement) ----------
// Ajouter : fiche d'accès + création du compte + mail Firebase pour choisir le mot de passe
// + mail de bienvenue préparé dans la messagerie de l'administrateur (il n'a plus qu'à l'envoyer).
let fbAuthCreation = null;
function authCreation() {
  if (fbAuthCreation) return fbAuthCreation;
  const app2 = FB.initializeApp(FB_EMU ? { ...FB_CONFIG, projectId: 'demo-optiwagon', apiKey: 'demo' } : FB_CONFIG, 'creation');
  fbAuthCreation = FB.initializeAuth(app2, { persistence: FB.inMemoryPersistence });
  if (FB_EMU) FB.connectAuthEmulator(fbAuthCreation, 'http://127.0.0.1:9099', { disableWarnings: true });
  return fbAuthCreation;
}
const SUJET_BIENVENUE = 'Ton accès OptiWagon';
function texteBienvenue(mail) {
  return `Bonjour,

Ton compte OptiWagon est créé.

Identifiant : ${mail}
Mot de passe : tu vas recevoir un mail séparé avec un lien pour le choisir (expéditeur noreply@optiwagon.firebaseapp.com, regarde aussi dans les indésirables).

Sur ordinateur : ${URL_WEB}
Sur téléphone Android : ${URL_APK_COURT} (lien à ouvrir dans Chrome)

Même identifiant et même mot de passe sur les deux.

Bonne journée`;
}
function lienBienvenue(mail) {
  return `mailto:${encodeURIComponent(mail)}?subject=${encodeURIComponent(SUJET_BIENVENUE)}&body=${encodeURIComponent(texteBienvenue(mail))}`;
}
// Mail de bienvenue affiché dans la page : à ouvrir dans la messagerie, ou à copier dans Outlook
function panneauBienvenue(mail) {
  const z = document.getElementById('uBienv');
  if (!z) return;
  z.innerHTML = `<b>Mail de bienvenue pour ${esc(mail)}</b>
    <p class="petit">À envoyer depuis ta messagerie. Si elle ne s'ouvre pas, copie le texte et colle-le dans un nouveau mail Outlook.</p>
    <div class="ub-obj">Objet : ${esc(SUJET_BIENVENUE)}</div>
    <textarea readonly rows="12">${esc(texteBienvenue(mail))}</textarea>
    <div class="ub-btn"><a class="btn" href="${lienBienvenue(mail)}">Ouvrir dans ma messagerie</a><button id="ubCopier">Copier le texte</button></div>`;
  z.classList.remove('hidden');
  document.getElementById('ubCopier').onclick = async () => {
    try { await navigator.clipboard.writeText(texteBienvenue(mail)); document.getElementById('ubCopier').textContent = 'Texte copié'; }
    catch (e) { z.querySelector('textarea').select(); document.execCommand('copy'); }
  };
  z.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
async function ajouterUtilisateur(mail) {
  const a2 = authCreation();
  await FB.setDoc(FB.doc(fbDb, 'acces', mail), { role: 'tech', at: Date.now(), par: fbUser.email || '' });
  // mot de passe provisoire jamais montré : la personne choisit le sien avec le lien reçu
  const mdp = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  try { await FB.createUserWithEmailAndPassword(a2, mail, mdp); await FB.signOut(a2); }
  catch (e) { if (!String(e && e.code).includes('email-already-in-use')) throw e; }
  await FB.sendPasswordResetEmail(fbAuth, mail);
}
async function montrerUtilisateurs() {
  const box = document.getElementById('qrBox');
  box.classList.remove('hidden');
  box.innerHTML = '<div class="qrin hist"><h2>Utilisateurs</h2><p>Chargement…</p></div>';
  let liste = [];
  try { (await FB.getDocs(FB.collection(fbDb, 'acces'))).forEach(d => liste.push({ mail: d.id, ...d.data() })); }
  catch (e) { box.innerHTML = '<div class="qrin hist"><h2>Utilisateurs</h2><p>Liste indisponible (pas de réseau ?).</p><div class="qrb"><button id="qrClose">Fermer</button></div></div>'; document.getElementById('qrClose').onclick = () => box.classList.add('hidden'); return; }
  liste.sort((a, b) => a.mail.localeCompare(b.mail));
  const moi = (fbUser.email || '').toLowerCase();
  box.innerHTML = `<div class="qrin hist"><h2>Utilisateurs</h2>
    <p>Toutes ces adresses voient et modifient les mêmes wagons.</p>
    <form id="uAjout" class="uajout"><input id="uMail" type="email" placeholder="prenom.nom@delaval.com" required><button>Ajouter</button></form>
    <p id="uMsg"></p>
    <div id="uBienv" class="ubienv hidden"></div>
    <table><thead><tr><th>Adresse</th><th>Rôle</th><th>Ajouté le</th><th></th></tr></thead><tbody>${liste.map(u => `<tr><td>${esc(u.mail)}</td>
      <td>${u.role === 'admin' ? 'Administrateur' : 'Technicien'}</td><td>${u.at ? new Date(u.at).toLocaleDateString('fr-FR') : ''}</td>
      <td class="uact">${u.mail === moi ? '' : `<button class="lien" data-bienv="${esc(u.mail)}">Mail de bienvenue</button><button class="lien" data-mdp="${esc(u.mail)}">Renvoyer le mail du mot de passe</button><button class="del" data-retirer="${esc(u.mail)}">Retirer l'accès</button>`}</td></tr>`).join('')}</tbody></table>
    <div class="qrb"><button id="qrClose">Fermer</button></div></div>`;
  document.getElementById('qrClose').onclick = () => box.classList.add('hidden');
  const msg = t => { document.getElementById('uMsg').textContent = t; };
  document.getElementById('uAjout').onsubmit = async e => {
    e.preventDefault();
    const mail = document.getElementById('uMail').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) { msg('Adresse mail invalide.'); return; }
    if (liste.some(u => u.mail === mail)) { msg('Cette adresse a déjà accès.'); return; }
    msg('Création du compte…');
    try {
      await ajouterUtilisateur(mail);
      await montrerUtilisateurs();
      document.getElementById('uMsg').textContent = `Compte créé pour ${mail}. Firebase lui a envoyé le mail pour choisir son mot de passe. Envoie-lui maintenant le mail de bienvenue ci-dessous.`;
      panneauBienvenue(mail);
    } catch (x) { msg('Impossible de créer ce compte : ' + (x && (x.code || x.message) || x)); }
  };
  box.querySelectorAll('[data-bienv]').forEach(b => b.onclick = () => panneauBienvenue(b.dataset.bienv));
  box.querySelectorAll('[data-mdp]').forEach(b => b.onclick = async () => {
    try { await FB.sendPasswordResetEmail(fbAuth, b.dataset.mdp); msg(`Mail du mot de passe renvoyé à ${b.dataset.mdp} (expéditeur noreply@optiwagon.firebaseapp.com).`); }
    catch (x) { msg('Envoi impossible : ' + (x && (x.code || x.message) || x)); }
  });
  box.querySelectorAll('[data-retirer]').forEach(b => b.onclick = async () => {
    const mail = b.dataset.retirer;
    if (!confirm(`Retirer l'accès de ${mail} ? Cette personne ne verra plus aucun wagon.`)) return;
    try { await FB.deleteDoc(FB.doc(fbDb, 'acces', mail)); await montrerUtilisateurs(); }
    catch (x) { msg('Impossible de retirer cet accès.'); }
  });
}
