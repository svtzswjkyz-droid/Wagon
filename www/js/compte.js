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
    fbDistant[id] = { at: maintenant, data: s };
    m[id].maj = maintenant; modif = true;
    ecrireDistant(id, { at: maintenant, data: s, par: fbUser.email || '' });
  }
  // wagons retirés sur cet appareil : retirés pour tout le monde
  for (const id of fbIdsLocaux) if (!m[id] && fbDistant[id] && !fbDistant[id].suppr) {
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
    pied.innerHTML = `<span>Connecté : <b>${esc(u.email || '')}</b> · <span id="cxEtat"></span></span><button id="cxSortir">Se déconnecter</button>`;
    document.getElementById('cxSortir').onclick = () => {
      if (confirm('Se déconnecter ? Les wagons restent sur cet appareil, mais l\'outil redemandera le mot de passe.')) FB.signOut(fbAuth);
    };
  }
  ecouter();
});
// en attendant de savoir si l'appareil est déjà connecté, l'écran reste masqué
document.body.classList.add('attente');
