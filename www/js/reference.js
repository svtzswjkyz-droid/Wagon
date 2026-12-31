// Réglage de référence d'un wagon : la sauvegarde validée, les noms (recettes, groupes) et les données DelPro.
// Rangé avec le wagon, donc synchronisé : w.reference = { save, corrigee, le, par, journal:[{ le, par, quoi }] },
// meta.recettes / recettesOk (séquence ↔ recette), meta.groupes (lot ↔ groupe d'animaux),
// meta.lotsMain (côté de déchargement relevé sur le wagon, longueur morte corrigée à la main), meta.delpro.
// Saisie sur PC seulement (peutEditer) ; tout se lit sur téléphone.

const qui = () => (typeof fbUser !== 'undefined' && fbUser && fbUser.email) || 'inconnu';
const nomQui = m => String(m || '?').split('@')[0];
const jourHeure = t => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const jourDe = t => t ? new Date(t).toLocaleDateString('fr-FR') : '?';
// une référence qui n'a pas les badges du wagon (sauvegardes de deux wagons mélangées) est ignorée
const refValable = (r, s) => r && s && memesBadges(r.save, s) ? r : null;
const refReglage = () => refValable((memLoad()[serial] || {}).reference, saves[0]);
const copieSave = s => JSON.parse(JSON.stringify({ ...s, date: s.date ? +s.date : null }));

function setReference(save, corrigee, quoi) {
  const m = memLoad(), w = m[serial], le = Date.now(), par = qui();
  if (!w) return;
  const journal = [{ le, par, quoi }, ...((w.reference || {}).journal || [])].slice(0, 30);
  w.reference = { save: copieSave(save), corrigee: !!corrigee, le, par, journal };
  memSave(m);
}
const texteReference = r => `sauvegarde du ${jourDe(r.save.date)}${r.corrigee ? ', corrigée à la main' : ''}, validée le ${jourHeure(r.le)} par ${nomQui(r.par)}`;

// Repère de l'accueil
function etatReference(w) {
  const s = (w.saves || [])[0];
  if (!s) return { n: -2, txt: '', cls: '' };
  if (!refValable(w.reference, s)) return { n: -1, txt: 'Pas de réglage validé', cls: 'sans' };
  const n = nbEcarts(ecarts(lotsReels(s), lotsReels(w.reference.save)));
  return n ? { n, txt: `Différent du réglage validé : ${pluriel(n, 'différence')}`, cls: 'ecart' } : { n: 0, txt: 'Conforme au réglage validé', cls: 'bon' };
}

// ---- Bandeau à l'ouverture ----
function bandeauReference(box) {
  const r = refReglage(), s = saves[0];
  if (!r || !s) return false;
  const e = ecarts(s, lotsReels(r.save)), n = nbEcarts(e);
  box.className = 'depuis ' + (n ? 'chg' : 'idem');
  box.innerHTML = !n ? `Dernière sauvegarde (${jourDe(s.date)}) conforme au réglage validé.${e.notes.map(x => `<br><small>${esc(x)}</small>`).join('')}`
    : `<b>La sauvegarde du ${jourDe(s.date)} s'écarte du réglage validé : ${pluriel(n, 'différence')}</b>
      <div class="petit">Réglage validé : ${esc(texteReference(r))}</div>${ecartsHtml(e)}
      <div class="bbts">${peutEditer ? '<button id="bVoulue">Modification voulue</button>' : ''}<button id="bPasNormal">Pas normal</button></div>
      ${peutEditer ? '' : '<div class="petit">Pour valider une modification voulue, ouvre l\'outil sur un PC.</div>'}`;
  if (n) {
    ecartsLiens(box);
    if (peutEditer) document.getElementById('bVoulue').onclick = () => fenetreVoulue(e);
    document.getElementById('bPasNormal').onclick = fenetrePasNormal;
  }
  return true;
}
function fenetre(html) {
  const box = document.getElementById('qrBox');
  box.innerHTML = `<div class="qrin ref">${html}</div>`;
  box.classList.remove('hidden');
  const f = () => box.classList.add('hidden');
  document.getElementById('qrClose').onclick = f;
  return f;
}
function apresReference() { renderDepuis(); render(); }

// « Modification voulue » : tout est coché, la sauvegarde devient la référence ; sinon seules les lignes cochées y entrent
function fenetreVoulue(e) {
  const s = saves[0], r = refReglage();
  const fermer = fenetre(`<h2>Modification voulue</h2>
    <p>Coche ce qui est voulu. Le reste garde l'ancienne valeur validée et continuera d'être signalé.</p>
    <div class="choix">${e.liste.map((x, i) => `<label><input type="checkbox" data-i="${i}" checked><span><b>${x.nom} :</b> ${esc(x.quoi.join(' ; '))}</span></label>`).join('')}</div>
    <div class="qrb"><button id="qrClose" class="gris">Annuler</button><button id="rMain" class="gris">Corriger à la main</button><button id="rOk">Valider</button></div>`);
  document.getElementById('rMain').onclick = () => { fermer(); fenetreCorriger(); };
  document.getElementById('rOk').onclick = () => {
    const pris = e.liste.filter((_, i) => document.querySelector(`#qrBox [data-i="${i}"]`).checked);
    if (!pris.length) { alert('Aucune ligne cochée.'); return; }
    if (pris.length === e.liste.length) setReference(s, false, `modification voulue : la sauvegarde du ${jourDe(s.date)} devient le réglage validé`);
    else setReference(reprendre(r.save, s, pris.map(x => x.cle)), true, `modification voulue : ${pris.map(x => x.nom).join(', ')} (sauvegarde du ${jourDe(s.date)})`);
    fermer(); apresReference();
  };
}
// Référence où les éléments choisis (séquence, carte, lot, circuit) prennent la valeur de la sauvegarde s
function reprendre(ref, s, cles) {
  const out = copieSave(ref), de = copieSave(s);
  for (const cle of cles) {
    const [t, n] = [cle.split(':')[0], +cle.split(':')[1]];
    if (t === 'circuit') { if (de.circuits[n]) out.circuits[n] = de.circuits[n]; else delete out.circuits[n]; continue; }
    const listes = { seq: x => x.distribution.sequences, carte: x => x.distribution.cartes, lot: x => x.lots }[t], l = listes(out), v = listes(de).find(x => x.n === n);
    const i = l.findIndex(x => x.n === n);
    if (i >= 0) l.splice(i, 1);
    if (v) l.push(v);
    l.sort((a, b) => a.n - b.n);
  }
  return out;
}

// ---- « Pas normal » : valeurs à remettre sur le wagon, menu par menu ----
// Noms des menus : guide utilisateur Lucas D370-021 (§10.6 et §10.9.2) et mémo D370-022 (modification d'un plot).
function aRemettre(s, r) {
  const e = ecarts(s, r), out = [];
  const bloc = (menu, t, faire) => {
    const l = e.liste.filter(x => x.cle.startsWith(t + ':')).map(x => { const n = +x.cle.split(':')[1]; return { titre: x.nom, lignes: faire(n) }; });
    if (l.length) out.push({ menu, blocs: l });
  };
  const val = (nom, mettre, actuel, note) => ({ nom, mettre: String(mettre), actuel: String(actuel), note: note || '' });
  bloc('Réglage des lots', 'lot', n => {
    const o = r.lots.find(x => x.n === n), q = s.lots.find(x => x.n === n), l = [];
    if (!o) return [val('Lot utilisé', 'Non', texteLot(q))];
    if (!q) l.push(val('Lot utilisé', 'Oui', 'lot absent de la sauvegarde'));
    for (const [k, nom] of [['circuit', 'Circuit'], ['debut', 'Plot de début'], ['fin', 'Plot de fin']]) if (!q || q[k] !== o[k]) l.push(val(nom, o[k], q ? q[k] : 'absent'));
    const x = lotMain(n), note = `mis à la main le ${jourDe(x.le)} par ${nomQui(x.par)}`, aMain = x.morte !== undefined && x.morte !== null, morte = aMain ? x.morte : morteLue(o);
    if (!q || (morteLue(q) !== null && morteLue(o) !== null && morteLue(q) !== morteLue(o)))
      l.push(val('Longueur morte', texteMorte(morte) || 'à voir sur place', q ? texteMorte(morteLue(q)) : 'absent', aMain ? note : MORTE_CONFIRMEE ? '' : 'à confirmer'));
    if (!q) {
      l.push(val('Côté de déchargement', x.cote || 'à voir sur place', '?', x.cote ? note : 'jamais relevé'));
    }
    return l;
  });
  bloc('Carte de voyage', 'carte', n => {
    const o = r.distribution.cartes.find(x => x.n === n) || { poids: null, lots: [] }, q = s.distribution.cartes.find(x => x.n === n) || { poids: null, lots: [] }, l = [];
    if (o.lots.length && o.poids !== q.poids) l.push(val('Poids cible', textePoids(o.poids), q.poids === null ? '?' : textePoids(q.poids)));
    for (let i = 0; i < Math.max(o.lots.length, q.lots.length); i++) {
      const a = o.lots[i] || { lot: 0, pct: 0 }, b = q.lots[i] || { lot: 0, pct: 0 };
      if (a.lot !== b.lot || a.pct !== b.pct) l.push(val('Ligne ' + (i + 1), `lot ${a.lot}, ${a.pct} %`, `lot ${b.lot}, ${b.pct} %`));
    }
    return l;
  });
  bloc('Séquence de carte de voyage', 'seq', n => {
    const o = r.distribution.sequences.find(x => x.n === n), q = s.distribution.sequences.find(x => x.n === n), l = [];
    const co = o ? o.cartes : [], cq = q ? q.cartes : [], dq = q ? densiteSequence(q).valeur + ' kg/m³' : '?';
    if (o && (!q || q.densA !== o.densA || q.densB !== o.densB)) l.push(val('Densité', densiteSequence(o).valeur + ' kg/m³', dq, A_CONFIRMER ? 'à confirmer' : ''));
    for (let i = 0; i < Math.max(co.length, cq.length); i++) if ((co[i] || 0) !== (cq[i] || 0)) l.push(val('Carte, ligne ' + (i + 1), co[i] || 0, cq[i] || 0));
    return l;
  });
  bloc('Modification des plots', 'circuit', n => {
    const a = s.circuits[n], b = r.circuits[n], l = [];
    if (!a || !b) return [val('Circuit entier', b ? pluriel(b.length, 'plot') : 'aucun plot', a ? pluriel(a.length, 'plot') : 'aucun plot', 'à reprendre avec le mémo Lucas D370-022')];
    for (const [i, j] of facePlots(a, b)) {
      if (j === null) l.push(val('Plot ' + i, 'à retirer', `${a[i].type}, badge ${a[i].tel}`));
      else if (i === null) l.push(val('Plot ' + j, `à remettre : ${b[j].type}, badge ${b[j].tel}`, 'absent'));
      else for (const [k, t] of CHAMPS_PLOT) if (String(a[i][k]) !== String(b[j][k])) l.push(val(`Plot ${i}, ${t}`, valPlot(b[j], k), valPlot(a[i], k)));
    }
    return l;
  });
  return out;
}
function fenetrePasNormal() {
  const r = refReglage(), l = aRemettre(saves[0], lotsReels(r.save));
  fenetre(`<h2>Valeurs à remettre sur le wagon</h2>
    <p>Réglage validé : ${esc(texteReference(r))}.</p>
    <p>Mets le wagon en mode manuel, ouvre les menus de paramétrage, puis suis la liste menu par menu. Enregistre chaque écran.</p>
    ${l.map(m => `<h3>Menu « ${m.menu} »</h3>${m.blocs.map(b => `<table class="remet"><caption>${b.titre}</caption><tr><th>Réglage</th><th>À mettre</th><th>Dans le wagon</th></tr>
      ${b.lignes.map(x => `<tr><td>${esc(x.nom)}${x.note ? `<small>${esc(x.note)}</small>` : ''}</td><td><b>${esc(x.mettre)}</b></td><td>${esc(x.actuel)}</td></tr>`).join('')}</table>`).join('')}`).join('')}
    <p class="petit-gris">« Dans le wagon » = sauvegarde du ${esc(fmtDate(saves[0].date))} : regarde l'écran avant de changer, le réglage a pu bouger depuis. Une carte n'est valide que si ses pourcentages font 100 %.
    À la fin, coupe puis remets le wagon sous tension pour enregistrer (guide Lucas D370-021, §10.6 et §10.9). Vérifie avec une nouvelle sauvegarde.</p>
    <div class="qrb"><button id="qrClose">Fermer</button></div>`);
}

// ---- Correction à la main (PC) ----
const lireLotsTexte = t => t.split(/[,;\n]+/).map(x => x.trim()).filter(Boolean).map(x => { const m = /^(\d+)\s*=\s*(\d+)\s*%?$/.exec(x); return m ? { lot: +m[1], pct: +m[2] } : null; });
function fenetreCorriger() {
  const r = refReglage(), v = copieSave(r.save), d = v.distribution;
  if (!d || !v.lots) { alert('Les séquences, cartes ou lots de ce réglage sont illisibles : correction à la main impossible.'); return; }
  const inp = (k, val, l) => `<td><input data-k="${k}" value="${esc(val === undefined || val === null ? '' : val)}"${l ? ` style="width:${l}px"` : ''}></td>`;
  const vide = { n: '', cartes: [], lots: [] };
  const seq = q => `<tr data-t="seq">${inp('n', q.n)}${inp('cartes', q.cartes.join(', '), 110)}${inp('dens', q.n ? densiteSequence(q).valeur : '')}</tr>`;
  const carte = c => `<tr data-t="carte">${inp('n', c.n)}${inp('poids', c.poids)}${inp('lots', c.lots.map(x => x.lot + '=' + x.pct).join(', '), 330)}</tr>`;
  const lot = l => `<tr data-t="lot">${inp('n', l.n)}${inp('circuit', l.circuit)}${inp('debut', l.debut)}${inp('fin', l.fin)}${inp('morte', texteMorte(l.n ? morteLue(l) : null).replace(' m', ''))}</tr>`;
  const fermer = fenetre(`<h2>Corriger le réglage validé à la main</h2>
    <p>Ici tu changes le réglage validé dans l'outil, pas le wagon. Vide un numéro pour supprimer la ligne. Les plots se corrigent en validant une sauvegarde.</p>
    <h3>Séquences</h3><table class="corr"><tr><th>N°</th><th>Cartes, dans l'ordre</th><th>Densité${A_CONFIRMER}</th></tr>${[...d.sequences, vide].map(seq).join('')}</table>
    <h3>Cartes de voyage</h3><table class="corr"><tr><th>N°</th><th>Poids cible (kg)</th><th>Lots, dans l'ordre (lot=%)</th></tr>${[...d.cartes, vide].map(carte).join('')}</table>
    <h3>Lots</h3><table class="corr"><tr><th>N°</th><th>Circuit</th><th>Du plot</th><th>Au plot</th><th>Longueur morte (m)</th></tr>${[...v.lots, vide].map(lot).join('')}</table>
    <p id="cErr" class="err"></p><div id="cRecap"></div>
    <div class="qrb"><button id="qrClose" class="gris">Annuler</button><button id="cOk">Vérifier</button></div>`);
  // premier clic : contrôle et récapitulatif ; second clic : enregistrement. Toute nouvelle frappe oblige à revérifier.
  let pret = null;
  const recap = document.getElementById('cRecap'), bouton = document.getElementById('cOk');
  document.querySelectorAll('#qrBox input').forEach(i => i.oninput = () => { pret = null; recap.innerHTML = ''; bouton.textContent = 'Vérifier'; });
  bouton.onclick = () => {
    if (pret) { pret(); return; }
    const err = t => { document.getElementById('cErr').textContent = t; };
    err('');
    try {
      const lire = t => [...document.querySelectorAll(`#qrBox tr[data-t="${t}"]`)].map(tr => Object.fromEntries([...tr.querySelectorAll('input')].map(i => [i.dataset.k, i.value.trim()]))).filter(x => x.n !== '');
      const ent = (x, nom, max) => { if (!/^\d+$/.test(x) || +x > max) throw `${nom} : nombre entier attendu, de 0 à ${max}.`; return +x; };
      const uniques = (l, nom) => { const n = l.map(x => x.n); if (n.includes(0)) throw `${nom} : pas de numéro 0.`; if (new Set(n).size < n.length) throw `${nom} : un numéro est présent deux fois.`; return l.sort((a, b) => a.n - b.n); };
      const lots = uniques(lire('lot').map(x => {
        const nom = 'Lot ' + x.n, l = { ...(v.lots.find(y => y.n === +x.n) || {}), n: ent(x.n, 'Numéro de lot', 255), circuit: ent(x.circuit, nom, 9), debut: ent(x.debut, nom, 255), fin: ent(x.fin, nom, 255) };
        if (!/^(\d{1,3}([.,]\d)?)?$/.test(x.morte)) throw `${nom} : longueur morte en mètres, une décimale au plus (exemple : 1,5).`;
        const morte = x.morte === '' ? null : +x.morte.replace(',', '.');
        if (morte !== morteLue(l)) l.morte = morte;
        if (!v.circuits[l.circuit] || l.debut > l.fin || l.fin >= v.circuits[l.circuit].length) throw `${nom} : ces plots n'existent pas dans le circuit ${l.circuit}.`;
        return l;
      }), 'Lots');
      const cartes = uniques(lire('carte').map(x => {
        const nom = 'Carte ' + x.n, l = lireLotsTexte(x.lots);
        if (!l.length || l.includes(null)) throw `${nom} : écris les lots comme ceci : 17=50, 18=50.`;
        if (l.length > 10) throw `${nom} : 10 lots au maximum.`;
        const inconnu = l.find(y => !lots.some(z => z.n === y.lot));
        if (inconnu) throw `${nom} : le lot ${inconnu.lot} n'existe pas.`;
        if (l.reduce((a, y) => a + y.pct, 0) !== 100) throw `${nom} : le total doit faire 100 %.`;
        return { n: ent(x.n, 'Numéro de carte', 15), poids: ent(x.poids, nom + ', poids cible', 65535), lots: l };
      }), 'Cartes');
      const sequences = uniques(lire('seq').map(x => {
        const nom = 'Séquence ' + x.n, l = x.cartes.split(/[,;\s]+/).filter(Boolean).map(y => ent(y, nom + ', carte', 15)), dens = ent(x.dens, nom + ', densité', 65535);
        if (!l.length) throw `${nom} : aucune carte.`;
        if (l.length > 10) throw `${nom} : 10 cartes au maximum.`;
        const inconnue = l.find(y => !cartes.some(z => z.n === y));
        if (inconnue !== undefined) throw `${nom} : la carte ${inconnue} n'existe pas.`;
        const q = { n: ent(x.n, 'Numéro de séquence', 33), densA: dens % 256, densB: Math.floor(dens / 256), cartes: l };
        const avant = d.sequences.find(y => y.n === q.n);
        if (avant && avant.code !== undefined) q.code = avant.code;
        return q;
      }), 'Séquences');
      const neuf = { ...v, lots, distribution: { ...d, cartes, sequences } }, e = ecarts(neuf, r.save);
      if (!nbEcarts(e)) { fermer(); return; }
      recap.innerHTML = '<h3>Valider ces modifications ?</h3>' + ecartsHtml(e);
      bouton.textContent = 'Valider';
      pret = () => {
        setReference(neuf, true, 'correction à la main : ' + e.liste.map(x => `${x.nom} : ${x.quoi.join(' ; ')}`).join('. '));
        fermer(); apresReference();
      };
      bouton.scrollIntoView({ block: 'end' });
    } catch (x) { if (typeof x !== 'string') throw x; err(x); }
  };
}

// ---- Onglet Réglage validé ----
// Saisie pas encore enregistrée : { id, seq:{ n:{ nom, ok, cartes } }, lot:{ n:{ nom, ok, cote, morte } } }. Rien n'est gardé tant que le récapitulatif n'est pas validé.
let brouillon = null;
const brouillonDe = () => brouillon && brouillon.id === serial ? brouillon : null;
addEventListener('beforeunload', e => { if (brouillon) e.preventDefault(); });
// Contrôle la saisie et la compare à ce qui est enregistré.
// Renvoie { erreur } ou { liste:['Lot 4, longueur morte : vide → 3,6 m'], appliquer } ; rien n'est écrit avant appliquer().
function preparerSaisie(b) {
  const mt = meta(), r = refReglage(), liste = [], faire = [], par = { le: Date.now(), par: qui() };
  const dit = (ou, avant, apres) => { if (avant === apres) return false; liste.push(`${ou} : ${avant || 'vide'} → ${apres || 'vide'}`); return true; };
  const stat = x => !x.nom ? '' : x.ok ? 'confirmé sur place' : 'supposé';
  const seqs = {};
  for (const [n, x] of Object.entries(b.seq)) {
    const o = seqDe(n), nomChange = dit(`Séquence ${n}, recette`, o.nom, x.nom), stChange = dit(`Séquence ${n}, statut`, stat(o), stat(x));
    if (nomChange || stChange) faire.push(m => {
      m.recettes = m.recettes || {}; m.recettesOk = m.recettesOk || {};
      if (x.nom) m.recettes[n] = x.nom; else delete m.recettes[n];
      if (x.nom && x.ok) m.recettesOk[n] = par; else delete m.recettesOk[n];
    });
    const q = r && r.save.distribution && r.save.distribution.sequences.find(y => y.n === +n);
    if (!q || x.cartes === undefined) continue;
    const l = x.cartes.split(/[,;\s]+/).filter(Boolean);
    if (l.join() === q.cartes.join()) continue;
    if (!l.length) return { erreur: `Séquence ${n} : écris au moins une carte. Pour supprimer la séquence, passe par « Corriger à la main ».` };
    if (l.length > 10) return { erreur: `Séquence ${n} : 10 cartes au maximum.` };
    const ko = l.find(c => !/^\d+$/.test(c) || !r.save.distribution.cartes.some(y => y.n === +c));
    if (ko !== undefined) return { erreur: `Séquence ${n} : la carte ${ko} n'existe pas dans le réglage validé.` };
    dit(`Séquence ${n}, réglage validé`, texteCartes(q.cartes), texteCartes(l.map(Number)));
    seqs[n] = l.map(Number);
  }
  for (const [n, x] of Object.entries(b.lot)) {
    if (!/^(\d{1,3}([.,]\d)?)?$/.test(x.morte)) return { erreur: `Lot ${n} : longueur morte en mètres, une décimale au plus (exemple : 1,5).` };
    const o = groupeDe(n), nomChange = dit(`Lot ${n}, groupe`, o.nom, x.nom), stChange = dit(`Lot ${n}, statut`, stat(o), stat(x));
    if (nomChange || stChange) faire.push(m => { m.groupes = m.groupes || {}; if (x.nom) m.groupes[n] = { nom: x.nom, ...(x.ok && { ok: par }) }; else delete m.groupes[n]; });
    const p = lotMain(n), morte = x.morte === '' ? null : +x.morte.replace(',', '.');
    const c1 = dit(`Lot ${n}, côté de déchargement`, p.cote || '', x.cote), c2 = dit(`Lot ${n}, longueur morte mise à la main`, texteMorte(p.morte), texteMorte(morte));
    if (c1 || c2) faire.push(m => { m.lotsMain = m.lotsMain || {}; if (x.cote || morte !== null) m.lotsMain[n] = { cote: x.cote, morte, ...par }; else delete m.lotsMain[n]; });
  }
  return { liste, appliquer() {
    setMeta(m => faire.forEach(fn => fn(m)));
    if (!Object.keys(seqs).length) return;
    const v = copieSave(r.save);
    for (const q of v.distribution.sequences) if (seqs[q.n]) q.cartes = seqs[q.n];
    setReference(v, true, 'correction à la main : ' + liste.filter(x => x.includes('réglage validé')).join('. '));
  } };
}
// Rien ne s'enregistre sans ce récapitulatif
function fenetreValiderSaisie() {
  const p = preparerSaisie(brouillonDe());
  if (p.erreur) { alert(p.erreur); return; }
  if (!p.liste.length) { brouillon = null; render(); return; }
  const fermer = fenetre(`<h2>Valider ces modifications ?</h2><ul class="ecarts">${p.liste.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    <p class="petit-gris">Enregistré avec ton nom et la date, pour tous les utilisateurs. Le wagon, lui, n'est pas modifié.</p>
    <div class="qrb"><button id="qrClose" class="gris">Revenir à la saisie</button><button id="vOk">Valider</button></div>`);
  document.getElementById('vOk').onclick = () => { p.appliquer(); brouillon = null; fermer(); apresReference(); };
}

// ---- Affichage ----
function referenceHtml() {
  const r = refReglage(), mt = meta(), s = saves[+document.getElementById('selMain').value] || saves[0], dp = mt.delpro || {}, ed = peutEditer;
  const src = r ? lotsReels(r.save) : s, seqs = new Set(), lots = new Set();
  for (const x of [src, saves[0]]) { ((x.distribution || {}).sequences || []).forEach(q => seqs.add(q.n)); (x.lots || []).forEach(l => lots.add(l.n)); }
  Object.keys(mt.recettes || {}).forEach(n => seqs.add(+n));
  Object.keys(mt.groupes || {}).concat(Object.keys(mt.lotsMain || {})).forEach(n => lots.add(+n));
  const tri = x => [...x].sort((a, b) => a - b);
  const br = brouillonDe();
  const statut = (t, n, x, y) => ed ? `<select data-st="${t}" data-n="${n}" aria-label="Statut"${y.nom ? '' : ' disabled'}><option value="">${y.nom ? 'supposé' : ''}</option><option value="1"${y.nom && y.ok ? ' selected' : ''}>confirmé sur place</option></select>${x.ok && x.ok.le && !(br && br[t][n]) ? `<small>${esc(nomQui(x.ok.par))}, ${jourDe(x.ok.le)}</small>` : ''}`
    : !x.nom ? '' : x.ok ? 'confirmé sur place' : 'supposé';
  const ligne = (t, n, x, plus, liste) => {
    const y = (br && br[t][n]) || x;
    return `<tr><td><b>${n}</b></td><td>${plus}</td><td class="lc">${ed ? `<input class="cname" data-nom="${t}" data-n="${n}" list="${liste}" value="${esc(y.nom)}">` : esc(x.nom)}</td><td>${statut(t, n, x, y)}</td>${t === 'lot' ? releve(n) : ''}</tr>`;
  };
  // côté et longueur morte d'un lot
  const releve = n => {
    const lot = (src.lots || []).find(l => l.n === n) || (saves[0].lots || []).find(l => l.n === n), lu = texteMorte(morteLue(lot));
    const o = lotMain(n), y = br && br.lot[n], cote = y ? y.cote : o.cote || '', morte = y ? y.morte : texteMorte(o.morte).replace(' m', '');
    if (!ed) return `<td>${esc(o.cote || '')}</td><td>${esc(lot ? morteTexte(lot) : texteMorte(o.morte))}</td>`;
    return `<td><select data-cote="${n}" aria-label="Côté de déchargement du lot ${n}">${['', 'Gauche', 'Droite'].map(v => `<option${v === cote ? ' selected' : ''}>${v}</option>`).join('')}</select></td>
      <td><input data-morte="${n}" class="morte" inputmode="decimal" aria-label="Longueur morte du lot ${n} en mètres" value="${esc(morte)}" placeholder="${esc(lu.replace(' m', ''))}">${morte ? `<small>à la main${lu ? ', lu ' + lu : ''}${o.le && !y ? `<br>${esc(nomQui(o.par))}, ${jourDe(o.le)}` : ''}</small>` : ''}</td>`;
  };
  const dist = src.distribution || { sequences: [], cartes: [] };
  let h = '<div class="refv">';
  if (ed) h += `<div class="imp"><label class="btn">Importer des exports DelPro (.csv)<input id="dpIn" type="file" accept=".csv" multiple class="hidden"></label>
    <span>Fichiers possibles : <b>Profils aliment</b> et <b>Rapport groupe</b>.${dp.le ? ` Dernier import le ${jourHeure(dp.le)} par ${esc(nomQui(dp.par))}.` : ''}</span></div>`;
  h += `<h3>Réglage validé</h3><p>${r ? esc(texteReference(r).replace(/^s/, 'S')) + '.' : 'Aucun réglage validé pour ce wagon.'}</p>`;
  h += ed ? `<div class="bbts"><button id="rValider">Valider la sauvegarde du ${esc(jourDe(s.date))}</button>${r ? '<button id="rCorriger">Corriger à la main</button>' : ''}</div>
    <p class="petit-gris">La sauvegarde à valider est celle choisie dans « Sauvegarde affichée ».</p>` : '<p class="petit-gris">Lecture seule : cet onglet se remplit sur PC.</p>';
  // la carte d'une séquence se modifie ici quand il y a un réglage validé (c'est lui qui change, jamais la sauvegarde du wagon)
  const caseCartes = n => {
    const t = ((dist.sequences.find(q => q.n === n) || {}).cartes || []).join(', ');
    if (!ed || !r || !t) return t || 'aucune';
    const y = br && br.seq[n];
    return `<input data-cartes="${n}" class="morte" aria-label="Cartes de la séquence ${n}" value="${esc(y && y.cartes !== undefined ? y.cartes : t)}">`;
  };
  h += `<h3>Séquences et recettes DelPro</h3><table class="lots"><tr><th>Séquence</th><th>Carte</th><th>Recette DelPro</th><th>Statut</th></tr>${tri(seqs).map(n => ligne('seq', n, seqDe(n), caseCartes(n), 'dlRec')).join('')}</table>`;
  h += `<h3>Lots et groupes d'animaux</h3><table class="lots"><tr><th>Lot</th><th>Cartes</th><th>Groupe d'animaux</th><th>Statut</th><th>Côté<span class="pc"> de déchargement</span></th><th>Longueur morte (m)</th></tr>${tri(lots).map(n => ligne('lot', n, groupeDe(n), dist.cartes.filter(c => c.lots.some(x => x.lot === n)).map(c => c.n).join(', ') || 'aucune', 'dlGr')).join('')}</table>
    <p class="petit-gris">Longueur morte : en gris, la valeur lue dans la sauvegarde${MORTE_CONFIRMEE ? '' : ', à confirmer sur l\'écran du wagon'}. Tape une valeur pour la corriger, vide la case pour revenir à la valeur lue. Côté : à relever sur l'écran du wagon, menu « Réglage des lots ».</p>`;
  if (ed) {
    const rec = [...new Set([...(dp.preparations || []).map(x => x.recette), ...(dp.profils || []).map(x => x.nom)])];
    const gr = [...new Set((dp.profils || []).filter(x => x.groupes).map(x => `Groupe ${x.groupes} (${x.nom})`))];
    h += `<datalist id="dlRec">${rec.map(x => `<option value="${esc(x)}">`).join('')}</datalist><datalist id="dlGr">${gr.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
  }
  if (ed) h += `<div id="noms" class="noms${br ? '' : ' hidden'}"><span>Modifications pas encore enregistrées</span><button id="nAnnuler" class="gris">Annuler</button><button id="nOk">Enregistrer</button></div>`;
  if (dp.preparations || dp.profils) h += '<h3>Données DelPro</h3>';
  if (dp.preparations) h += `<p><b>Préparations</b> lues dans le rapport groupe (${esc(dp.jours.join(' et '))}) : pour chacune, sa dernière ligne. L'heure est le début réel, pas l'heure programmée. Le N° est le « N° lot » du rapport, pas un lot du wagon.</p>
    <table class="lots"><tr><th>N°</th><th>Début réel</th><th>Recette</th><th>Poids objectif (kg)</th><th>Séquence</th></tr>${dp.preparations.map(x => `<tr><td>${x.n}</td><td>${esc(x.jour)} ${esc(x.heure)}</td><td class="lc">${esc(x.recette)}</td><td>${x.poids === null ? '?' : x.poids}</td><td>${tri(seqs).filter(n => recetteDe(n) === x.recette).map(n => n + (seqDe(n).ok ? '' : ' (supposé)')).join(', ')}</td></tr>`).join('')}</table>`;
  if (dp.profils) h += `<p><b>Profils aliment</b></p><table class="lots"><tr><th>N°</th><th>Profil</th><th>Groupe DelPro</th></tr>${dp.profils.map(x => `<tr><td>${x.n === null ? '' : x.n}</td><td class="lc">${esc(x.nom)}${x.actif ? '' : ' (inactif)'}</td><td>${esc(x.groupes)}</td></tr>`).join('')}</table>`;
  if (r && r.journal.length) h += `<h3>Trace des validations</h3><ul class="ecarts">${r.journal.map(x => `<li>${jourHeure(x.le)}, ${esc(nomQui(x.par))} : ${esc(x.quoi)}</li>`).join('')}</ul>`;
  return h + '</div>';
}
function referenceActions() {
  if (!peutEditer) return;
  const s = saves[+document.getElementById('selMain').value] || saves[0];
  document.getElementById('rValider').onclick = () => {
    if (!confirm(`La sauvegarde du ${jourDe(s.date)} devient le réglage validé de ce wagon ?`)) return;
    setReference(s, false, `sauvegarde du ${jourDe(s.date)} validée`);
    apresReference();
  };
  const c = document.getElementById('rCorriger');
  if (c) c.onclick = fenetreCorriger;
  // saisie : gardée dans le brouillon jusqu'à « Enregistrer ». Un nom changé redevient « supposé ».
  document.querySelectorAll('#panel [data-nom]').forEach(x => {
    const t = x.dataset.nom, n = x.dataset.n, st = document.querySelector(`#panel [data-st="${t}"][data-n="${n}"]`);
    const cartes = t === 'seq' && document.querySelector(`#panel [data-cartes="${n}"]`);
    const cote = document.querySelector(`#panel [data-cote="${n}"]`), morte = document.querySelector(`#panel [data-morte="${n}"]`);
    const note = () => {
      if (!brouillonDe()) brouillon = { id: serial, seq: {}, lot: {} };
      const nom = x.value.trim();
      st.disabled = !nom;
      st.options[0].textContent = nom ? 'supposé' : '';
      brouillon[t][n] = { nom, ok: !!(nom && st.value) };
      if (cartes) brouillon.seq[n].cartes = cartes.value.trim();
      if (t === 'lot') Object.assign(brouillon.lot[n], { cote: cote.value, morte: morte.value.trim() });
      document.getElementById('noms').classList.remove('hidden');
    };
    x.oninput = () => { st.value = ''; note(); };
    st.onchange = note;
    if (cartes) cartes.oninput = note;
    if (t === 'lot') { cote.onchange = note; morte.oninput = note; }
  });
  document.getElementById('nAnnuler').onclick = () => { brouillon = null; render(); };
  document.getElementById('nOk').onclick = fenetreValiderSaisie;
  document.getElementById('dpIn').onchange = async e => {
    const fl = [...e.target.files], ko = [], lu = {};
    e.target.value = '';
    for (const f of fl) {
      let txt = '';
      try {
        const b = await f.arrayBuffer();
        txt = new TextDecoder().decode(b);
        if (txt.includes('\uFFFD')) txt = new TextDecoder('windows-1252').decode(b);   // CSV réenregistré par Excel
      } catch (x) {}
      const d = lireDelpro(txt);
      if (d) lu[d.type] = d.lignes; else ko.push(f.name);
    }
    if (lu.profils || lu.rapport) setMeta(m => {
      m.delpro = { ...(m.delpro || {}), le: Date.now(), par: qui() };
      if (lu.profils) m.delpro.profils = lu.profils;
      if (lu.rapport) { const p = preparationsDe(lu.rapport); m.delpro.preparations = p.liste; m.delpro.jours = p.jours; }
    });
    render();
    if (ko.length) alert('Rien n\'a été importé de : ' + ko.join(', ') + '. L\'outil lit seulement les exports Profils aliment et Rapport groupe.');
  };
}
