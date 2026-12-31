// Lecture des sauvegardes .ims des wagons OptiWagon (robot Lucas G)

const TYPES = {1:'Lot', 2:'Attente', 3:'Vitesse', 4:'Station (parking)', 6:'Vidange'};
const VIT = ['Petite','Inter 1','Inter 2','Grande'];
// versions du logiciel wagon sur lesquelles le décodage a été vérifié
const VERSIONS_VERIFIEES = ['2.07'];

// Version de lecture gardée avec chaque sauvegarde : une même date relue par une version plus récente remplace l'ancienne.
// 2 (31/12/2026) : le code des séquences est gardé.
const FMT = 2;

// Renvoie { name, date, version, circuits:{n:[plots]}, alertes:[texte], bloques:{n:raison} }.
// Un circuit dont la structure est incohérente va dans "bloques" et n'est pas affiché,
// pour ne jamais montrer de valeurs fausses.
function parseIms(text, name) {
  const lines = text.split(/\r?\n/).map(l => l.trim().replace(/;$/, '').split(';'));
  let ts = null, version = '', target = '';
  const circuits = {}, counts = {}, bloques = {}, alertes = [], vus = new Set();
  // 321, 323, ... : nombre de plots réellement programmés dans chaque circuit
  for (const q of lines) {
    const k = +q[0];
    if (k >= 321 && k <= 337 && k % 2 === 1 && q.length === 2) counts[(k - 321) / 2 + 1] = +q[1];
  }
  for (const p of lines) {
    if (p[0] === 'timestamp') ts = +p[1];
    else if (p[0] === 'KSP_Version') version = p[1];
    else if (p[0] === 'Target_Type') target = p[1];
    else {
      const id = +p[0];
      if (!(id >= 322 && id <= 338 && id % 2 === 0 && p.length > 16)) continue;
      const n = (id - 322) / 2 + 1, v = p.slice(1).map(Number), cnt = counts[n];
      vus.add(n);
      let raison = null;
      if (v.some(x => !Number.isInteger(x) || x < 0 || x > 255)) raison = 'valeurs hors de la plage 0-255';
      else if (v.length % 16) raison = `ligne ${id} de ${v.length} valeurs, pas un multiple de 16`;
      else if (cnt === undefined) {
        if (v.some(x => x)) raison = `nombre de plots absent (ligne ${id - 1})`;
      }
      else if (!Number.isInteger(cnt) || cnt < 0 || cnt * 16 > v.length) raison = `${cnt} plots annoncés, la ligne ${id} n'en contient que ${v.length / 16}`;
      const plots = [];
      for (let i = 0; !raison && i < (cnt || 0); i++) {
        const r = v.slice(i * 16, i * 16 + 16);
        if (r.every(x => x === 0)) { raison = `${cnt} plots annoncés, mais le plot ${i} est vide`; break; }
        const badge = String.fromCharCode(...r.slice(0, 8));
        if (!/^[0-9A-F]{8}$/.test(badge)) { raison = `badge illisible au plot ${i}`; break; }
        const f = r.slice(8);
        if (f[6] > 3) { raison = `profil de sécurité ${f[6] + 1} au plot ${i} (attendu 1 à 4)`; break; }
        plots.push({
          badge, raw: f,
          tel: badge.match(/../g).reverse().join(':'),
          type: TYPES[f[0]] || ('Type ' + f[0]),
          vitesse: VIT[(f[7] >> 2) & 3],
          attente: f[4] || '',
          cote: '--',
          profil: f[6] + 1,
          lame: (f[7] & 16) ? 'Oui' : 'Non',
          dist: f[2] + 256 * f[3]
        });
      }
      if (raison) { bloques[n] = raison; continue; }
      if (plots.length) {
        circuits[n] = plots;
        if (plots[0].raw[0] !== 4) alertes.push(`Circuit ${n} : le plot 0 n'est pas la station, à vérifier.`);
      }
    }
  }
  if (!target.includes('ROBOT_LG')) throw new Error(name + " : ce fichier ne ressemble pas à une sauvegarde de wagon Lucas.");
  for (const n in counts) if (counts[n] > 0 && !vus.has(+n)) bloques[n] = `${counts[n]} plots annoncés, mais aucune ligne de plots`;
  if (!version) alertes.unshift('Version du logiciel absente du fichier.');
  else if (!VERSIONS_VERIFIEES.includes(version)) alertes.unshift(`Logiciel ${version} : le décodage n'a été vérifié que sur la version ${VERSIONS_VERIFIEES.join(', ')}. Contrôle quelques plots sur le wagon avant de te fier aux valeurs.`);
  if (!ts) alertes.push('Date de sauvegarde absente du fichier.');
  for (const n of Object.keys(bloques)) alertes.push(`Circuit ${n} non affiché, structure inattendue : ${bloques[n]}.`);
  const lots = lireLots(lines, circuits, alertes);
  const distribution = lireDistribution(lines, alertes);
  const date = ts ? new Date(ts * 1000) : null;
  return { name, date, version, circuits, alertes, bloques, lots, distribution, fmt: FMT };
}

// Ligne 302 : table des lots. Premier nombre à part (19 sur le wagon testé, sens inconnu),
// puis 8 valeurs par lot, lot 1, 2, 3… dans l'ordre :
// [circuit - 1, plot de début, plot de fin, longueur morte en dixièmes de mètre, poids bas, poids haut, ?, ?]
// Longueur morte : PAS ENCORE CONFIRMÉE sur l'écran du wagon (à contrôler sur Réglage des lots).
// Circuit et plots vérifiés (les lots s'enchaînent bout à bout sur des plots Lot).
// Le poids est gardé en valeur brute : unité pas encore confirmée sur l'écran du wagon.
// Un lot qui ne tombe pas dans un circuit lu correctement n'est pas affiché.
function lireLots(lines, circuits, alertes) {
  const q = lines.find(l => l[0] === '302');
  if (!q) return null;
  const v = q.slice(2).map(Number), lots = [];
  if (v.some(x => !Number.isInteger(x) || x < 0 || x > 255)) { alertes.push('Table des lots illisible (ligne 302) : lots non affichés.'); return null; }
  for (let k = 0; k + 8 <= v.length; k += 8) {
    const r = v.slice(k, k + 8);
    if (r.every(x => x === 0)) continue;
    const n = k / 8 + 1, c = r[0] + 1, pl = circuits[c];
    if (!pl || r[1] > r[2] || r[2] >= pl.length) { alertes.push(`Lot ${n} non affiché : il pointe vers le circuit ${c}, plots ${r[1]} à ${r[2]}, qui n'existe pas dans ce fichier.`); continue; }
    // Reste d'un ancien lot effacé sur le wagon : il ne commence pas sur un plot Lot (station, vitesse…).
    if (pl[r[1]].raw[0] !== 1) continue;
    lots.push({ n, circuit: c, debut: r[1], fin: r[2], poids: r[4] + 256 * r[5], raw: r });
  }
  return lots;
}

// Longueur morte d'un lot, en mètres (null si inconnue). Lue aussi dans les sauvegardes déjà enregistrées, qui gardent les valeurs brutes.
// morte : valeur mise à la main dans un réglage validé.
// Passer MORTE_CONFIRMEE à true retire la mention « (à confirmer) » partout.
const MORTE_CONFIRMEE = false;
const TITRE_MORTE = 'Longueur morte' + (MORTE_CONFIRMEE ? '' : ' (à confirmer)');
const morteLue = l => !l ? null : l.morte !== undefined ? l.morte : l.raw ? l.raw[3] / 10 : null;

// Densité d'une séquence : décodage PAS ENCORE CONFIRMÉ sur l'écran du wagon.
// surDeuxOctets true  : densité = densA + 256 × densB (kg/m³)
// surDeuxOctets false : densité = densA seule, densB = type de ration
// Les deux valeurs brutes sont gardées avec la sauvegarde : changer cette ligne suffit,
// sans rouvrir les fichiers. Passer confirmee à true retire la mention « (à confirmer) ».
const DENSITE_SEQ = { surDeuxOctets: true, confirmee: false };
const densiteSequence = q => DENSITE_SEQ.surDeuxOctets ? { valeur: q.densA + 256 * q.densB, ration: null } : { valeur: q.densA, ration: q.densB };

// Distribution : cartes de voyage et séquences.
// 303       : 15 cartes × 20 valeurs (10 numéros de lot, puis 10 pourcentages dans le même ordre)
// 304 à 318 : poids cible des cartes 1 à 15, en kg
// 319       : séquences, 19 valeurs chacune : [0, 0, 0, 0, heure bas, heure haut, code 60/61, densité A, densité B, carte 1 à 10]
//             (heure = reste du mode Horaire, pas gardée ; code gardé avec la sauvegarde mais affiché nulle part tant que son sens n'est pas connu)
// La ligne 320 (départs manuels, lancés depuis la SI8000) n'est pas lue : sans intérêt ici.
// Renvoie null si les lignes manquent ou n'ont pas la forme attendue, pour ne jamais montrer de valeurs fausses.
function lireDistribution(lines, alertes) {
  const ligne = id => { const q = lines.find(l => l[0] === String(id)); return q && q.slice(1).map(x => x === '' ? NaN : Number(x)); };
  const L303 = ligne(303), L319 = ligne(319);
  if (!L303 && !L319) return null;
  const entiers = v => v.every(x => Number.isInteger(x) && x >= 0);
  // découpe en enregistrements de "taille" valeurs ; ce qui dépasse doit être à 0
  const decoupe = (v, taille, nb) => {
    if (!v || !entiers(v)) return null;
    const n = nb || Math.floor(v.length / taille);
    if (!n || v.length < n * taille || v.slice(n * taille).some(x => x)) return null;
    return Array.from({ length: n }, (_, i) => v.slice(i * taille, (i + 1) * taille));
  };
  const rc = decoupe(L303, 20, 15), rs = decoupe(L319, 19);
  const ko = [[rc, 303], [rs, 319]].filter(x => !x[0]).map(x => x[1]);
  if (ko.length) { alertes.push(`Distribution non affichée : ligne${ko.length > 1 ? 's' : ''} ${ko.join(', ')} absente${ko.length > 1 ? 's' : ''} ou de forme inattendue.`); return null; }
  const cartes = [], sequences = [];
  rc.forEach((r, i) => {
    const lots = [];
    for (let k = 0; k < 10; k++) if (r[k] || r[k + 10]) lots.push({ lot: r[k], pct: r[k + 10] });
    if (!lots.length) return;
    const p = ligne(304 + i), poids = p && p.length === 1 && entiers(p) ? p[0] : null;
    if (poids === null) alertes.push(`Poids cible de la carte ${i + 1} illisible (ligne ${304 + i}).`);
    cartes.push({ n: i + 1, poids, lots });
  });
  rs.forEach((r, i) => { const c = r.slice(9).filter(x => x); if (c.length) sequences.push({ n: i + 1, densA: r[7], densB: r[8], code: r[6], cartes: c }); });
  return { cartes, sequences };
}

// Plot de chargement par la cuisine DeLaval. Après la station, le wagon passe en général sur deux plots
// d'attente (parfois un autre plot avant) : celui des deux qui a la plus longue attente est le chargement.
function chargementDe(plots) {
  const att = [];
  for (let i = 1; i < Math.min(plots.length, 5) && att.length < 2; i++) if (plots[i].type === 'Attente') att.push(i);
  if (!att.length) return -1;
  return att.reduce((a, b) => (+plots[b].attente || 0) > (+plots[a].attente || 0) ? b : a);
}
const typeAffiche = (p, plots, i) => p.type + (i > 0 && i === chargementDe(plots) ? ' (chargement)' : '');

function checks(p, plots, i) {
  const w = {};
  if (i === 0 && plots.length > 2 && chargementDe(plots) < 0) w.type = 'Pas de plot d\'attente de chargement juste après la station';
  if (p.type === 'Lot' && p.lame === 'Non') w.lame = 'Lot sans lame';
  if (p.type !== 'Lot' && p.lame === 'Oui') w.lame = 'Lame sur un plot qui n\'est pas un lot';
  if (p.type === 'Attente' && !p.attente) w.attente = 'Attente à 0 s';
  if (p.type !== 'Attente' && p.attente) w.attente = 'Temps d\'attente hors plot Attente';
  if ((p.type.startsWith('Station') || p.type === 'Attente') && p.profil < 3) w.profil = 'Profil bas sur ' + (p.type.startsWith('Station') ? 'la station' : 'une attente');
  if (p.type.startsWith('Type ')) w.type = 'Type de plot inconnu';
  const dup = plots.findIndex((q, j) => j !== i && q.badge === p.badge);
  if (dup >= 0 && !(i === plots.length - 1 && dup === 0)) w.badge = 'Badge aussi utilisé au plot ' + dup;
  return w;
}

// Retire les restes de lots effacés des sauvegardes déjà enregistrées (lues avant ce filtre).
const lotsReels = s => s.lots ? { ...s, lots: s.lots.filter(l => { const p = (s.circuits[l.circuit] || [])[l.debut]; return p && p.raw[0] === 1; }) } : s;
