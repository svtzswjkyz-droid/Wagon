// Lecture des exports CSV de DelPro (séparateur ;), sur PC, à la mise en route ou en cas de problème.
// Formats vérifiés sur de vrais exports du 31/12/2026 :
// - Profils aliment : N° de Profil, Nom du Profil, Actif, Numéro de groupe(s) associé(s)
// - Rapport groupe : une ligne par préparation (attention, son « N° lot » est le numéro de la préparation, pas un lot du wagon)
// - Historique de l'état de la balance (SI8000) : date à la minute, état en anglais, poids
// Les profils et la liste de préparation vont dans la référence. Le dépannage est calculé à la demande et n'est pas enregistré.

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
  c = col(['Date', 'N° lot', 'Nom de la recette', 'Heure de début', 'Heure fin', 'Poids objectif', 'Poids réel', 'Poids déchargé']);
  if (c) return { type: 'rapport', lignes: corps.map(x => ({ jour: x[c[0]].trim(), n: csvNombre(x[c[1]]), recette: x[c[2]].trim(), heure: x[c[3]].trim().slice(0, 5),
    debut: csvDate(x[c[0]].trim(), x[c[3]].trim()), fin: csvDate(x[c[0]].trim(), x[c[4]].trim()), objectif: csvNombre(x[c[5]]), reel: csvNombre(x[c[6]]), decharge: csvNombre(x[c[7]]) })).filter(x => x.debut) };
  c = col(['Date et heure', 'État de la balance', 'Poids actuel']);
  if (c) return { type: 'balance', lignes: corps.map(x => { const [j, h] = x[c[0]].trim().split(' '); return { t: csvDate(j, h), etat: x[c[1]].trim(), poids: csvNombre(x[c[2]]) }; }).filter(x => x.t) };
  return null;
}

// Liste de préparation relevée dans les rapports : préparations des deux derniers jours du fichier,
// avec l'heure de début la plus fréquente sur les 4 derniers jours et le dernier poids objectif.
function preparationsDe(rapport) {
  const l = [...rapport].sort((a, b) => a.debut - b.debut), jours = [...new Set(l.map(x => x.jour))], gardes = jours.slice(-2), recents = jours.slice(-4), out = new Map();
  for (const x of l) if (gardes.includes(x.jour)) {
    const meme = l.filter(y => recents.includes(y.jour) && y.n === x.n && y.recette === x.recette), nb = {};
    for (const y of meme) nb[y.heure] = (nb[y.heure] || 0) + 1;
    const max = Math.max(...Object.values(nb));
    // à égalité, une heure ronde d'abord (un départ relancé à la main tombe rarement dessus), puis la plus tôt
    const rond = h => +h.slice(3) % 15 ? 1 : 0;
    out.set(x.n + '|' + x.recette, { n: x.n, recette: x.recette, poids: x.objectif, heure: Object.keys(nb).filter(h => nb[h] === max).sort((p, q) => rond(p) - rond(q) || p.localeCompare(q))[0] });
  }
  return { jours: gardes, liste: [...out.values()].sort((a, b) => a.heure.localeCompare(b.heure) || a.n - b.n) };
}

// ---- Dépannage ----
// Seuils de l'outil (pas des valeurs constructeur)
const DEP = { chargement: 20, decharge: 10, dechargeKg: 20, vidage: 5, reste: 50, vide: -10 };
function depannage(rapport, balance) {
  const r = [...(rapport || [])].sort((a, b) => a.debut - b.debut), b = [...(balance || [])];
  const h = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), kg = x => String(x).replace('.', ',') + ' kg';
  const problemes = [];
  r.forEach((x, i) => {
    const quoi = [];
    if (!x.reel) quoi.push('rien de chargé');
    else {
      if (x.objectif && Math.abs(x.reel - x.objectif) / x.objectif * 100 >= DEP.chargement)
        quoi.push(`${kg(x.reel)} chargés pour ${kg(x.objectif)} prévus`);
      if (x.decharge !== null && Math.abs(x.decharge - x.reel) >= Math.max(DEP.dechargeKg, x.reel * DEP.decharge / 100))
        quoi.push(`${kg(x.reel)} chargés mais ${kg(x.decharge)} déchargés`);
      const suivant = r[i + 1] ? r[i + 1].debut : Infinity;
      const v = b.filter(y => y.t >= x.debut && y.t < suivant && /(^|, )Unloading(,|$)/.test(y.etat));
      if (v.length) {
        const min = Math.round((v[v.length - 1].t - v[0].t) / 60000), reste = v[v.length - 1].poids;
        if (min >= DEP.vidage) quoi.push(`vidage étalé sur ${min} min (${h(v[0].t)} à ${h(v[v.length - 1].t)})`);
        if (reste >= DEP.reste) quoi.push(`${kg(reste)} encore dans la mélangeuse à la dernière lecture du vidage (${h(v[v.length - 1].t)})`);
      }
    }
    if (quoi.length) problemes.push({ t: x.debut, nom: `${x.recette} (préparation ${x.n})`, quoi });
  });
  const alarmes = b.filter(x => /Alarm|Block/.test(x.etat) && !/StartAlarm/.test(x.etat));
  const bas = b.filter(x => x.poids !== null).reduce((m, x) => !m || x.poids < m.poids ? x : m, null);
  return { nb: r.length, problemes: problemes.reverse(), alarmes: alarmes.reverse(), bas: bas && bas.poids <= DEP.vide ? bas : null };
}
function depannageHtml(d) {
  const q = t => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return `<h3>Dépannage d'après les exports DelPro</h3>
    <p class="petit-gris">Pas enregistré dans l'outil. Repères choisis par l'outil : écart de chargement de ${DEP.chargement} % ou plus, écart entre chargé et déchargé de ${DEP.decharge} % ou plus (et ${DEP.dechargeKg} kg), vidage de ${DEP.vidage} min ou plus, ${DEP.reste} kg ou plus de reste.</p>`
    + (d.nb ? `<p><b>${pluriel(d.problemes.length, 'préparation')} à regarder sur ${d.nb}</b></p><ul class="ecarts">${d.problemes.map(x => `<li><b>${q(x.t)} · ${esc(x.nom)} :</b> ${esc(x.quoi.join(' ; '))}</li>`).join('')}</ul>` : '<p>Ajoute le rapport groupe pour voir les préparations à regarder.</p>')
    + (d.bas ? `<p><b>Poids à vide :</b> la balance est descendue à ${d.bas.poids} kg le ${q(d.bas.t)}. Tare à contrôler.</p>` : '')
    + (d.alarmes.length ? `<p><b>Alarmes de la balance</b> (libellés DelPro, sens à confirmer)</p><ul class="ecarts">${d.alarmes.map(x => `<li>${q(x.t)} · ${esc(x.etat)} · ${x.poids === null ? '?' : x.poids} kg</li>`).join('')}</ul>` : '');
}
