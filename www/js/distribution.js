// Onglet Distribution : séquences et cartes de voyage du wagon (lecture seule),
// avec contrôles de cohérence. Les mêmes données servent à l'écran, à l'Excel et au PDF.
// En mode « Comparer avec », l'ancienne valeur est barrée, comme pour les plots.
// Les noms de recettes et de groupes se saisissent dans l'onglet Réglage (sur PC).

const DENSITE_MINI = 50;        // kg/m³ : en dessous, la densité d'une séquence est signalée
const recetteDe = n => ((meta().recettes || {})[n] || '').trim();
// Nom et statut : ok = { le, par } si la ligne a été confirmée sur place, sinon elle est supposée
const seqDe = n => ({ nom: recetteDe(n), ok: (meta().recettesOk || {})[n] });
const groupeDe = n => { const g = (meta().groupes || {})[n] || {}; return { nom: g.nom || '', ok: g.ok }; };
// Côté de déchargement : relevé à la main sur l'écran du wagon, l'outil ne le lit pas. Longueur morte : lue dans la sauvegarde,
// morte n'est là que si quelqu'un l'a corrigée à la main.
// meta.lotsMain[n] = { cote:'Gauche' | 'Droite', morte: mètres, le, par }
const lotMain = n => (meta().lotsMain || {})[n] || {};
const texteMorte = v => v === undefined || v === null ? '' : v.toFixed(1).replace('.', ',') + ' m';
// « 3,3 m », ou « 3,6 m (à la main, lu 3,3 m) » si quelqu'un a mis une autre valeur
const morteTexte = l => {
  const lu = morteLue(l), main = lotMain(l.n).morte;
  return main === undefined || main === null || main === lu ? texteMorte(lu) : `${texteMorte(main)} (à la main${lu === null ? '' : ', lu ' + texteMorte(lu)})`;
};
const nomTexte = x => x.nom ? x.nom + (x.ok ? '' : ' (supposé)') : '';
const nomHtml = x => x.nom ? `${esc(x.nom)} ${x.ok ? '<span class="st ok" title="Confirmé sur place">confirmé</span>' : '<span class="st">supposé</span>'}` : '';
const groupesDesCartes = (s, nums) => [...new Set(((s.distribution || {}).cartes || []).filter(c => nums.includes(c.n)).flatMap(c => c.lots.map(x => groupeDe(x.lot).nom)))].filter(Boolean).join(', ');
const texteDensite = d => d.valeur + ' kg/m³' + (d.ration === null ? '' : ', ration ' + d.ration) + (DENSITE_SEQ.confirmee ? '' : ' (à confirmer)');

// Met en forme la distribution d'une sauvegarde et ajoute les contrôles.
// rem… = texte du contrôle (case orange), vide si tout va bien.
function distInfos(s) {
  const d = s.distribution, cartes = {};
  const remVide = l => l.filter(n => !cartes[n]).map(n => `Carte ${n} vide`).join(' · ');
  for (const c of d.cartes) {
    const total = c.lots.reduce((a, x) => a + x.pct, 0);
    cartes[c.n] = {
      n: c.n, poids: c.poids, total,
      remTotal: total === 100 ? '' : `Total de ${total} % au lieu de 100 %`,
      lots: c.lots.map(x => {
        const l = (s.lots || []).find(y => y.n === x.lot) || null;
        return { ...x, l, rem: l || !s.lots ? '' : `Lot ${x.lot} inexistant ou ignoré` };
      }),
      seqs: d.sequences.filter(q => q.cartes.includes(c.n)).map(q => q.n)
    };
  }
  return {
    cartes: Object.values(cartes),
    sequences: d.sequences.map(q => {
      const dens = densiteSequence(q);
      return { n: q.n, cartes: q.cartes, dens, remCarte: remVide(q.cartes), remDens: dens.valeur < DENSITE_MINI ? `Densité sous ${DENSITE_MINI} kg/m³` : '' };
    })
  };
}
const joindre = l => l.filter(Boolean).join(' · ');
// « Appelée par : séquences 1, 5 »
const texteAppels = c => c.seqs.length ? (c.seqs.length > 1 ? 'séquences ' : 'séquence ') + c.seqs.join(', ') : '';
const SANS_APPEL = 'Appelée par aucune séquence';
const textePoids = p => p === null ? '?' : p + ' kg';
const textePlots = l => l.debut + ' à ' + l.fin;

function distributionHtml(s, c) {
  if (s.distribution === undefined) return '<div class="stop">Rouvre les fichiers .ims de ce wagon pour voir la distribution.</div>';
  if (!s.distribution) return '<div class="stop">La distribution n\'a pas pu être lue dans cette sauvegarde.</div>';
  const d = distInfos(s), av = c && c.distribution;
  // sur téléphone, la remarque passe sous la valeur (pas de place pour une colonne de plus)
  // o = ancienne valeur : undefined si rien à comparer, null si la ligne n'existait pas
  const sansConf = t => String(t).replace(/(<br class="tel">)? \(à confirmer\)/, '');
  const td = (v, rem, o, cl) => {
    const chg = o !== undefined && o !== v;
    return `<td class="${[chg ? 'chg' : rem ? 'warn' : '', cl || ''].join(' ').trim()}">${chg && o !== null ? `<span class="old">${sansConf(o)}</span>` : ''}${v}${rem ? `<div class="remtel">${esc(rem)}</div>` : ''}</td>`;
  };
  const table = (tetes, lignes) => {
    const avecRem = lignes.some(x => x.rem);
    return `<table class="lots"><tr>${tetes.map(t => `<th>${t}</th>`).join('')}${avecRem ? '<th class="rem">Remarques</th>' : ''}</tr>`
      + lignes.map(x => `<tr>${x.h}${avecRem ? `<td class="${x.rem ? 'warn ' : ''}rem">${esc(x.rem || '')}</td>` : ''}</tr>`).join('') + '</table>';
  };
  let h = '<div class="dist">';
  if (c && !av) h += '<p class="petit-gris">La distribution n\'est pas lisible dans la sauvegarde choisie pour comparer : aucune différence affichée ici.</p>';
  h += '<h3>Séquences utilisées</h3>';
  const dens = q => texteDensite(densiteSequence(q)).replace(' (', '<br class="tel"> (');
  const lignes = d.sequences.map(q => {
    const brut = s.distribution.sequences.find(x => x.n === q.n), o = av ? av.sequences.find(x => x.n === q.n) || null : undefined;
    const old = f => o ? f(o) : o, gr = groupesDesCartes(s, q.cartes);
    return { n: q.n, rem: joindre([q.remCarte, q.remDens]),
      h: `<td${o === null ? ' class="chg"' : ''}><b>${q.n}</b></td>${td(q.cartes.join(', '), q.remCarte, old(x => x.cartes.join(', ')))}${td(dens(brut), q.remDens, old(dens))}`
        + `<td class="lc">${nomHtml(seqDe(q.n))}${gr ? `<div class="petit-gris">${esc(gr)}</div>` : ''}</td>` };
  });
  for (const o of av ? av.sequences.filter(x => !s.distribution.sequences.some(q => q.n === x.n)) : [])
    lignes.push({ n: o.n, h: `<td class="chg"><b>${o.n}</b></td><td class="chg"><span class="old">${o.cartes.join(', ')}</span>vidée</td><td class="chg"><span class="old">${sansConf(dens(o))}</span></td><td class="lc">${nomHtml(seqDe(o.n))}</td>` });
  lignes.sort((a, b) => a.n - b.n);
  h += lignes.length ? table(['Séquence', 'Carte', 'Densité', 'Recette / groupe'], lignes) : '<p>Aucune séquence programmée.</p>';
  h += '<h3>Cartes de voyage</h3>';
  const boites = d.cartes.map(k => {
    const o = av ? av.cartes.find(x => x.n === k.n) || null : undefined, appels = appelsHtml(k);
    const ol = l => o ? o.lots.find(y => y.lot === l) || null : o;
    const avecGr = k.lots.some(x => groupeDe(x.lot).nom);
    const li = k.lots.map(x => { const y = ol(x.lot); return { rem: x.rem,
      h: `${td(`<b>${x.lot}</b>`, x.rem, y === null ? null : undefined)}${td(String(x.pct), '', y && String(y.pct))}`
        + (avecGr ? `<td class="lc">${nomHtml(groupeDe(x.lot))}</td>` : '')
        + (x.l ? `<td class="lc">${esc(cLabel(x.l.circuit))}</td><td>${textePlots(x.l)}</td>` : '<td></td><td></td>') }; });
    for (const y of o ? o.lots.filter(y => !k.lots.some(x => x.lot === y.lot)) : [])
      li.push({ h: `<td class="chg"><span class="old">${y.lot}</span></td><td class="chg"><span class="old">${y.pct}</span></td><td class="chg" colspan="${2 + avecGr}">retiré</td>` });
    const p = textePoids(k.poids), op = o ? textePoids(o.poids) : p;
    return [k.n, `<div class="cv" data-carte="${k.n}"><div class="cvt"><b>Carte ${k.n}${o === null ? ' (ajoutée)' : ''}</b><span${op !== p ? ' class="cvchg"' : ''}>Poids cible : ${op !== p ? `<span class="old">${op}</span>` : ''}${p}</span></div>
      <div class="petit-gris">${appels ? 'Appelée par : ' + appels : SANS_APPEL}</div>`
      + table(['Lot', '%', ...(avecGr ? ['Groupe'] : []), 'Circuit', 'Plots'], li)
      + (k.remTotal ? `<div class="cvw">${k.remTotal}</div>` : '') + '</div>'];
  });
  for (const o of av ? av.cartes.filter(x => !d.cartes.some(k => k.n === x.n)) : [])
    boites.push([o.n, `<div class="cv" data-carte="${o.n}"><div class="cvt"><b>Carte ${o.n}</b><span class="cvchg">vidée</span></div><p><span class="old">${esc(texteLots(o.lots))}, poids cible ${textePoids(o.poids)}</span></p></div>`]);
  h += boites.length ? '<div class="cartes">' + boites.sort((a, b) => a[0] - b[0]).map(x => x[1]).join('') + '</div>' : '<p>Aucune carte de voyage programmée.</p>';
  return h + '</div>';
}
const appelsHtml = k => k.seqs.map(n => `séquence ${n}${recetteDe(n) ? ` (${esc(recetteDe(n))})` : ''}`).join(', ');

// ---- Excel : un onglet avec les deux tableaux à la suite ----
function addDistributionSheet(wb, s) {
  if (!s.distribution) return;
  const d = distInfos(s), F = { name:'Arial', sz:10 };
  const thin = { style:'thin', color:{ rgb:'808080' } }, border = { top:thin, bottom:thin, left:thin, right:thin };
  const alignment = { horizontal:'center', vertical:'center', wrapText:true };
  const S = {
    titre: { font:{ ...F, sz:12, bold:true } },
    tete: { font:{ ...F, bold:true, color:{ rgb:'FFFFFF' } }, fill:{ fgColor:{ rgb:'1F3FA6' } }, alignment, border },
    case: { font:F, alignment, border },
    orange: { font:F, fill:{ fgColor:{ rgb:'FDEBD0' } }, alignment, border },
    gris: { font:{ ...F, color:{ rgb:'666666' } }, alignment, border }
  };
  const rows = [], styles = [];
  const ajoute = (vals, st) => { rows.push(vals); styles.push(vals.map((_, i) => S[Array.isArray(st) ? st[i] : st])); };
  const o = r => r ? 'orange' : 'case';
  ajoute(['Séquences utilisées'], 'titre');
  ajoute(['Séquence', 'Carte', 'Densité', 'Recette / groupe', 'Remarques'], 'tete');
  for (const q of d.sequences) ajoute([q.n, q.cartes.length === 1 ? q.cartes[0] : q.cartes.join(', '), texteDensite(q.dens), joindre([nomTexte(seqDe(q.n)), groupesDesCartes(s, q.cartes)]), joindre([q.remCarte, q.remDens])],
    ['case', o(q.remCarte), o(q.remDens), 'case', o(q.remCarte || q.remDens)]);
  ajoute([], 'case');
  ajoute(['Cartes de voyage'], 'titre');
  ajoute(['Carte', 'Poids cible (kg)', 'Lot', '%', 'Circuit', 'Plots', 'Groupe', 'Appelée par', 'Remarques'], 'tete');
  for (const c of d.cartes) c.lots.forEach((x, i) => {
    const appels = texteAppels(c), rem = joindre([x.rem, i === 0 && c.remTotal]);
    ajoute([c.n, c.poids === null ? '?' : c.poids, x.lot, x.pct, x.l ? cLabel(x.l.circuit) : '', x.l ? textePlots(x.l) : '', nomTexte(groupeDe(x.lot)), appels || 'aucune séquence', rem],
      ['case', 'case', o(x.rem), o(c.remTotal), 'case', 'case', 'case', appels ? 'case' : 'gris', o(rem)]);
  });
  const ws = XLSX.utils.aoa_to_sheet(rows);
  styles.forEach((l, r) => l.forEach((st, c) => {
    const ref = XLSX.utils.encode_cell({ r, c });
    if (!ws[ref]) ws[ref] = { t:'s', v:'' };
    ws[ref].s = st;
  }));
  ws['!cols'] = [12, 16, 26, 26, 28, 12, 28, 34, 34].map(w => ({ wch:w }));
  XLSX.utils.book_append_sheet(wb, ws, 'Distribution');
}

// ---- PDF : séquences à gauche, cartes de voyage à droite ----
function pdfDistribution(doc, s, titre, PW, M) {
  if (!s.distribution) return;
  const d = distInfos(s), ORANGE = [253, 235, 208], LG = 118, y0 = M + 22;
  doc.addPage('a4', 'landscape');
  titre('Distribution', 'Séquences et cartes de voyage programmées dans le wagon');
  const page = doc.getNumberOfPages();
  const base = {
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 1, halign: 'center', valign: 'middle', lineColor: 180, lineWidth: 0.1 },
    headStyles: { fillColor: [31, 63, 166], textColor: 255 }, rowPageBreak: 'avoid'
  };
  const sousTitre = (t, x, y) => { doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(t, x, y); doc.setFont('helvetica', 'normal'); };
  const cell = (content, rem) => rem ? { content, styles: { fillColor: ORANGE } } : content;
  const gauche = { left: M, right: PW - M - LG, top: M + 4, bottom: 12 }, droite = { left: M + LG + 6, right: M, top: M + 4, bottom: 12 };

  sousTitre('Séquences utilisées', M, y0 - 2);
  doc.autoTable({ ...base, startY: y0, margin: gauche,
    head: [['Séq.', 'Carte', 'Densité', 'Recette / groupe', 'Remarques']],
    body: d.sequences.map(q => [q.n, cell(q.cartes.join(', '), q.remCarte), cell(texteDensite(q.dens), q.remDens), joindre([nomTexte(seqDe(q.n)), groupesDesCartes(s, q.cartes)]), joindre([q.remCarte, q.remDens])]),
    columnStyles: { 0: { cellWidth: 11, fontStyle: 'bold' }, 1: { cellWidth: 13 }, 2: { cellWidth: 34 }, 4: { cellWidth: 28, textColor: [185, 119, 14] } } });
  doc.setPage(page);
  sousTitre('Cartes de voyage', droite.left, y0 - 2);
  doc.autoTable({ ...base, startY: y0, margin: droite,
    head: [['Carte', 'Poids cible', 'Lots, dans l\'ordre', 'Appelée par', 'Remarques']],
    body: d.cartes.map(c => {
      const appels = texteAppels(c), rem = joindre([c.remTotal, ...c.lots.map(x => x.rem)]);
      return [c.n, textePoids(c.poids),
        cell(c.lots.map(x => `Lot ${x.lot}${groupeDe(x.lot).nom ? ' ' + nomTexte(groupeDe(x.lot)) : ''} : ${x.pct} %` + (x.l ? ` · ${cLabel(x.l.circuit)} · plots ${textePlots(x.l)}` : '')).join('\n'), rem),
        appels || { content: 'aucune séquence', styles: { textColor: 120 } }, rem];
    }),
    columnStyles: { 0: { cellWidth: 11, fontStyle: 'bold' }, 1: { cellWidth: 16 }, 2: { halign: 'left' }, 3: { cellWidth: 30 }, 4: { cellWidth: 26, textColor: [185, 119, 14] } } });
}
