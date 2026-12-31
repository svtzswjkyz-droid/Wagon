// Lecture des exports CSV de DelPro (séparateur ;), sur PC. Rien n'est déduit : l'outil montre ce qui est dans les fichiers.
// Formats vérifiés sur de vrais exports du 31/12/2026 :
// - Profils aliment : N° de Profil, Nom du Profil, Actif, Numéro de groupe(s) associé(s)
// - Rapport groupe : une ligne par préparation (attention, son « N° lot » est le numéro de la préparation, pas un lot du wagon)

function csvLignes(txt) {
  const out = [];
  let l = [''], q = false;
  const t = txt.replace(/^\uFEFF/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c !== '"') l[l.length - 1] += c; else if (t[i + 1] === '"') { l[l.length - 1] += '"'; i++; } else q = false; }
    else if (c === '"') q = true;
    else if (c === ';') l.push('');
    else if (c === '\n') { out.push(l); l = ['']; }
    else if (c !== '\r') l[l.length - 1] += c;
  }
  if (l.length > 1 || l[0]) out.push(l);
  return out.filter(x => x.some(y => y.trim()));
}
const csvNombre = t => { const v = String(t || '').replace(/[\s\u00A0\u202F%€]/g, '').replace(',', '.'); return v === '' || isNaN(v) ? null : +v; };
const csvDate = (j, h) => { const a = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(j), b = /^(\d{1,2}):(\d{2})/.exec(h || ''); return a && b ? +new Date(+a[3], a[2] - 1, +a[1], +b[1], +b[2]) : null; };

// Reconnaît un export à ses titres de colonnes. Renvoie { type, lignes } ou null si le format n'est pas connu.
function lireDelpro(txt) {
  const l = csvLignes(txt);
  if (l.length < 2) return null;
  const t = l[0].map(x => x.trim()), corps = l.slice(1);
  const col = noms => { const i = noms.map(n => t.indexOf(n)); return i.includes(-1) ? null : i; };
  let c = col(['N° de Profil', 'Nom du Profil', 'Actif', 'Numéro de groupe(s) associé(s)']);
  if (c) return { type: 'profils', lignes: corps.map(x => ({ n: csvNombre(x[c[0]]), nom: x[c[1]].trim(), actif: x[c[2]].trim() === 'Cochée', groupes: (x[c[3]] || '').trim() })).filter(x => x.nom) };
  c = col(['Date', 'N° lot', 'Nom de la recette', 'Heure de début', 'Poids objectif']);
  if (c) return { type: 'rapport', lignes: corps.map(x => ({ jour: x[c[0]].trim(), n: csvNombre(x[c[1]]), recette: x[c[2]].trim(), heure: x[c[3]].trim().slice(0, 5),
    debut: csvDate(x[c[0]].trim(), x[c[3]].trim()), objectif: csvNombre(x[c[4]]) })).filter(x => x.debut) };
  return null;
}

// Préparations des deux derniers jours du fichier : pour chacune, sa dernière ligne du rapport, sans rien déduire
// (le rapport donne l'heure de début réelle, pas l'heure programmée).
function preparationsDe(rapport) {
  const l = [...rapport].sort((a, b) => a.debut - b.debut), jours = [...new Set(l.map(x => x.jour))].slice(-2), out = new Map();
  for (const x of l) if (jours.includes(x.jour)) out.set(x.n + '|' + x.recette, { n: x.n, recette: x.recette, poids: x.objectif, jour: x.jour, heure: x.heure });
  return { jours, liste: [...out.values()].sort((a, b) => a.n - b.n) };
}
