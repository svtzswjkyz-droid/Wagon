// Compte OptiWagon : connexion par mail et mot de passe (Firebase), et synchronisation des wagons.
// Un seul espace commun (« flotte ») : toute personne connectée voit et modifie tous les wagons.
// Les comptes sont créés par Alexis dans la console Firebase (inscription libre désactivée).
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

// Toute écriture locale des wagons déclenche un envoi, 2 s plus tard
const _memSaveLocal = memSave;
memSave = function (m) { _memSaveLocal(m); if (fbUser && fbIdsLocaux) planifierEnvoi(); };
function planifierEnvoi() { clearTimeout(fbMinuteur); fbMinuteur = setTimeout(envoyer, 2000); }

async function envoyer() {
  if (!fbUser || !fbIdsLocaux) return;
  const m = memLoad(), maintenant = Date.now();
  let modif = false;
  for (const id in m) {
    const s = texteWagon(m[id]), d = fbDistant[id];
    if (d && !d.suppr && d.data === s) continue;
    if (s.length > FB_MAX) {
      if (!fbTropGros[id]) { fbTropGros[id] = 1; alert(`Le wagon ${id} est trop lourd pour être synchronisé (trop de sauvegardes ou de photos). Il reste sur cet appareil.`); }
      continue;
    }
    let ancien = null;
    try { ancien = d && !d.suppr ? JSON.parse(d.data) : null; } catch (e) {}
    noterHistorique(id, resumeChangements(ancien, m[id]), (m[id].meta || {}).ferme);
    fbDistant[id] = { at: maintenant, data: s };
    m[id].maj = maintenant; modif = true;
    ecrireDistant(id, { at: maintenant, data: s, par: fbUser.email || '' });
  }
  // wagons retirés sur cet appareil : retirés pour tout le monde
  for (const id of fbIdsLocaux) if (!m[id] && fbDistant[id] && !fbDistant[id].suppr) {
    let ferme = '';
    try { ferme = (JSON.parse(fbDistant[id].data).meta || {}).ferme || ''; } catch (e) {}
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

// Réception : ce qui vient de la base remplace la version locale quand c'est plus récent
function ecouter() {
  if (fbEcoute) fbEcoute();
  fbIdsLocaux = null;
  fbEcoute = FB.onSnapshot(FB.collection(fbDb, FB_COLL), snap => {
    const m = memLoad();
    let change = false;
    snap.docChanges().forEach(ch => {
      if (ch.type === 'removed') return;
      const id = ch.doc.id, d = ch.doc.data();
      fbDistant[id] = d;
      const loc = m[id];
      if (d.suppr) {
        if (loc && (loc.maj || 0) < d.at) { delete m[id]; change = true; }
        return;
      }
      if (loc && texteWagon(loc) === d.data) { if ((loc.maj || 0) !== d.at) { loc.maj = d.at; change = true; } return; }
      if (!loc || (loc.maj || 0) < d.at) {
        try { m[id] = JSON.parse(d.data); m[id].maj = d.at; change = true; } catch (e) {}
      }
    });
    if (change) {
      _memSaveLocal(m);
      if (document.body.classList.contains('accueil') && typeof renderMemo === 'function') renderMemo();
    }
    // premier passage : on envoie ensuite ce que cet appareil a de plus récent ou de nouveau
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
FB.onAuthStateChanged(fbAuth, u => {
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
  fermerConnexion();
  if (pied) {
    pied.innerHTML = `<span>Connecté : <b>${esc(u.email || '')}</b> · <span id="cxEtat"></span></span><span><button id="cxHist">Historique</button><button id="cxSortir">Se déconnecter</button></span>`;
    document.getElementById('cxHist').onclick = montrerHistorique;
    document.getElementById('cxSortir').onclick = () => {
      if (confirm('Se déconnecter ? Les wagons restent sur cet appareil, mais l\'outil redemandera le mot de passe.')) FB.signOut(fbAuth);
    };
  }
  ecouter();
});
// en attendant de savoir si l'appareil est déjà connecté, l'écran reste masqué
document.body.classList.add('attente');
