// Comparaison de deux sauvegardes d'un même wagon, en phrases simples.
// Sert à l'historique des réglages, au bandeau à l'ouverture, à la référence et à l'accueil.

const pluriel = (n, mot) => n + ' ' + mot + (n > 1 ? 's' : '');
const texteCartes = l => l.length ? (l.length > 1 ? 'cartes ' : 'carte ') + l.join(', ') : 'aucune carte';
const texteLots = l => (l.length > 1 ? 'lots ' : 'lot ') + l.map(x => `${x.lot} (${x.pct} %)`).join(', ');
const texteLot = l => `circuit ${l.circuit}, plots ${l.debut} à ${l.fin}`;
const A_CONFIRMER = DENSITE_SEQ.confirmee ? '' : ' (à confirmer)';

// Renvoie { liste:[{ cle:'seq:5', nom:'Séquence 5', quoi:['carte 9 → carte 7'] }], notes:[ce qui n'a pas pu être comparé] }
// s = sauvegarde récente, c = sauvegarde d'avant (ou la référence)
function ecarts(s, c) {
  const liste = [], notes = [];
  const add = (cle, nom, quoi) => { if (quoi.length) liste.push({ cle, nom, quoi }); };
  const paires = (a, b) => [...new Set([...a, ...b].map(x => x.n))].sort((x, y) => x - y)
    .map(n => [n, a.find(x => x.n === n), b.find(x => x.n === n)]);

  const ds = s.distribution, dc = c.distribution;
  if (ds && dc) {
    for (const [n, q, o] of paires(ds.sequences, dc.sequences)) {
      const quoi = [];
      if (!q) quoi.push(`vidée (avant : ${texteCartes(o.cartes)})`);
      else if (!o) quoi.push(`programmée avec ${texteCartes(q.cartes)}, densité ${densiteSequence(q).valeur}${A_CONFIRMER}`);
      else {
        if (q.cartes.join() !== o.cartes.join()) quoi.push(`${texteCartes(o.cartes)} → ${texteCartes(q.cartes)}`);
        if (q.densA !== o.densA || q.densB !== o.densB) quoi.push(`densité ${densiteSequence(o).valeur} → ${densiteSequence(q).valeur}${A_CONFIRMER}`);
      }
      add('seq:' + n, 'Séquence ' + n, quoi);
    }
    for (const [n, q, o] of paires(ds.cartes, dc.cartes)) add('carte:' + n, 'Carte ' + n, ecartsCarte(q, o));
  } else notes.push('Séquences et cartes non comparées : illisibles dans une des sauvegardes.');

  if (s.lots && c.lots) {
    for (const [n, q, o] of paires(s.lots, c.lots))
      add('lot:' + n, 'Lot ' + n, !q ? [`supprimé (avant : ${texteLot(o)})`] : !o ? [`créé : ${texteLot(q)}`]
        : [...(texteLot(q) !== texteLot(o) ? [`${texteLot(o)} → ${texteLot(q)}`] : []),
          ...(morteLue(q) !== null && morteLue(o) !== null && morteLue(q) !== morteLue(o) ? [`longueur morte ${texteMorte(morteLue(o))} → ${texteMorte(morteLue(q))}${MORTE_CONFIRMEE ? '' : ' (à confirmer)'}`] : [])]);
  } else notes.push('Lots non comparés : illisibles dans une des sauvegardes.');

  const nums = [...new Set([...Object.keys(s.circuits), ...Object.keys(c.circuits)])].map(Number).sort((a, b) => a - b);
  for (const n of nums) {
    if ((s.bloques || {})[n] || (c.bloques || {})[n]) { notes.push(`Circuit ${n} non comparé : illisible dans une des sauvegardes.`); continue; }
    const a = s.circuits[n], b = c.circuits[n];
    add('circuit:' + n, 'Circuit ' + n, !a ? [`effacé (avant : ${pluriel(b.length, 'plot')})`] : !b ? [`créé avec ${pluriel(a.length, 'plot')}`] : ecartsPlots(a, b));
  }
  return { liste, notes };
}

function ecartsCarte(q, o) {
  if (!q) return [`vidée (avant : ${texteLots(o.lots)})`];
  if (!o) return [`programmée avec ${texteLots(q.lots)}, poids cible ${textePoids(q.poids)}`];
  const quoi = [], nq = q.lots.map(x => x.lot), no = o.lots.map(x => x.lot);
  const commun = nq.filter(x => no.includes(x));
  // tous les lots remplacés, ou un lot présent deux fois : on donne les deux listes entières
  if (!commun.length || new Set(nq).size < nq.length || new Set(no).size < no.length) {
    if (texteLots(q.lots) !== texteLots(o.lots)) quoi.push(`${texteLots(o.lots)} → ${texteLots(q.lots)}`);
  } else {
    for (const x of q.lots) if (!no.includes(x.lot)) quoi.push(`lot ${x.lot} ajouté (${x.pct} %)`);
    for (const x of o.lots) if (!nq.includes(x.lot)) quoi.push(`lot ${x.lot} retiré (il avait ${x.pct} %)`);
    for (const x of q.lots) { const y = o.lots.find(z => z.lot === x.lot); if (y && y.pct !== x.pct) quoi.push(`lot ${x.lot} : ${y.pct} % → ${x.pct} %`); }
    const avant = no.filter(x => nq.includes(x));
    if (avant.join() !== commun.join()) quoi.push(`ordre des lots ${avant.join(', ')} → ${commun.join(', ')}`);
  }
  if (q.poids !== o.poids) quoi.push(`poids cible ${textePoids(o.poids)} → ${textePoids(q.poids)}`);
  return quoi;
}

const CHAMPS_PLOT = [['type', 'type'], ['vitesse', 'vitesse'], ['attente', 'attente (s)'], ['profil', 'profil de sécurité'], ['lame', 'lame'], ['tel', 'badge']];
const valPlot = (p, k) => p[k] === '' ? '0' : p[k];
// Met les plots face à face. Même nombre de plots : un à un. Sinon on suit les badges,
// pour qu'un plot ajouté au milieu ne fasse pas croire que tous les suivants ont changé.
function facePlots(a, b) {
  if (a.length === b.length) return a.map((_, i) => [i, i]);
  const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    L[i][j] = a[i].badge === b[j].badge ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i].badge === b[j].badge) out.push([i++, j++]);
    else if (j >= b.length || (i < a.length && L[i + 1][j] >= L[i][j + 1])) out.push([i++, null]);
    else out.push([null, j++]);
  }
  return out;
}
function ecartsPlots(a, b) {
  const quoi = [];
  for (const [i, j] of facePlots(a, b)) {
    if (j === null) quoi.push(`plot ${i} ajouté (${a[i].type}, badge ${a[i].tel})`);
    else if (i === null) quoi.push(`ancien plot ${j} supprimé (${b[j].type}, badge ${b[j].tel})`);
    else for (const [k, t] of CHAMPS_PLOT) if (String(a[i][k]) !== String(b[j][k])) quoi.push(`plot ${i}, ${t} : ${valPlot(b[j], k)} → ${valPlot(a[i], k)}`);
  }
  return quoi;
}

const nbEcarts = e => e.liste.reduce((n, x) => n + x.quoi.length, 0);
function ecartsHtml(e) {
  return (e.liste.length ? '<ul class="ecarts">' + e.liste.map(x => `<li data-cle="${x.cle}"><b>${x.nom} :</b> ${esc(x.quoi.join(' ; ')).replace(/ (%|→|;)/g, '\u00A0$1')}</li>`).join('') + '</ul>' : '')
    + e.notes.map(n => `<p class="petit-gris">${esc(n)}</p>`).join('');
}

// Dans un bandeau : un appui sur une ligne ouvre l'onglet concerné
function ecartsLiens(box) {
  box.querySelectorAll('li[data-cle]').forEach(li => {
    li.classList.add('va');
    li.onclick = () => {
      const [t, n] = li.dataset.cle.split(':');
      vue = t === 'lot' ? 'lots' : t === 'circuit' ? 'table' : 'distribution';
      if (t === 'circuit') current = +n;
      edition = false;
      render();
      const p = document.getElementById('panel');
      ((t === 'carte' && p.querySelector(`[data-carte="${n}"]`)) || p.querySelector('td.chg') || p).scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
  });
}

// ---- Onglet Historique : ce qui a changé d'une sauvegarde à la suivante, du plus récent au plus ancien ----
function historiqueHtml() {
  const jour = s => s.date ? s.date.toLocaleDateString('fr-FR') : s.name;
  if (saves.length < 2) return '<p>Une seule sauvegarde pour ce wagon. Ajoute les autres avec « Ajouter des sauvegardes » pour voir ce qui a changé.</p>';
  let h = '<div class="histo">';
  for (let i = 0; i < saves.length - 1; i++) {
    if (!memesBadges(saves[i], saves[i + 1])) {
      h += `<section><h3>Sauvegarde du ${esc(fmtDate(saves[i].date))}</h3><p>Pas comparée à celle du ${esc(jour(saves[i + 1]))} : pas les mêmes badges.</p></section>`;
      continue;
    }
    const e = ecarts(saves[i], saves[i + 1]);
    h += `<section><h3>Sauvegarde du ${esc(fmtDate(saves[i].date))}<small>comparée à celle du ${esc(jour(saves[i + 1]))}</small></h3>`
      + (e.liste.length ? '' : '<p>Aucun changement dans les réglages lus par l\'outil.</p>') + ecartsHtml(e) + '</section>';
  }
  return h + `<p class="petit-gris">Plus ancienne sauvegarde enregistrée : ${esc(fmtDate(saves[saves.length - 1].date))}. L'outil garde les ${MAX_SAVES} dernières.</p></div>`;
}
