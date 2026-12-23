// Export PDF pour le technicien et l'éleveur : vue de la ferme avec tous les fils,
// puis une page par circuit (carte + tableau des plots), plots Lot mis en évidence, et les lots.
// Les cartes sont dessinées ici, sur un canevas, à partir des mêmes images IGN que la carte
// (gardées dans l'appareil si possible, sinon téléchargées).

const PDF_ORANGE = [255, 212, 0];

async function pdfTuile(z, x, y) {
  let b = await tuileLire(z + '/' + x + '/' + y);
  if (!b) {
    try {
      const r = await fetch(IGN_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y), { mode: 'cors' });
      if (r.ok) b = await r.blob();
    } catch (e) {}
  }
  if (!b) return null;
  try { return await createImageBitmap(b); } catch (e) { return null; }
}
function pdfImage(url) {
  return new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });
}

// Dessine la carte d'un fond avec les circuits nums. focus = circuit mis en avant (ou null pour la vue d'ensemble).
// Renvoie { url, ko } (ko = nombre d'images aériennes manquantes) ou null s'il n'y a aucun fil.
async function pdfCarte(fond, nums, focus, W, H) {
  const s = saves[+$('selMain').value];
  const items = nums.map(n => ({ n, plots: s.circuits[n], g: geometrie(n, s.circuits[n], fond) })).filter(x => x.g.C.pts.length > 1);
  const cadre = focus ? items.filter(x => x.n === focus) : items;
  if (!cadre.length) return null;
  const pts = [];
  for (const x of cadre) { x.g.C.pts.forEach(p => pts.push(x.g.R.ll(p))); x.g.pos.forEach(p => p && pts.push(p.ll)); }

  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#d9d9d9'; ctx.fillRect(0, 0, W, H);
  let P, mpp = null, ko = 0;

  if (estPlan(fond)) {
    const id = fond.slice(5), inf = planInfos()[id], img = await pdfImage(plansAll()[id]);
    const xy = ll => [ll[1], inf.h - ll[0]];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    pts.forEach(ll => { const [x, y] = xy(ll); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
    const dx = Math.max(x1 - x0, 20) * 1.15, dy = Math.max(y1 - y0, 20) * 1.15;
    const k = Math.min(W / dx, H / dy), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    P = ll => { const [x, y] = xy(ll); return [(x - cx) * k + W / 2, (y - cy) * k + H / 2]; };
    if (img) ctx.drawImage(img, W / 2 - cx * k, H / 2 - cy * k, inf.w * k, inf.h * k);
  } else {
    const pr = ll => L.CRS.EPSG3857.latLngToPoint(L.latLng(ll[0], ll[1]), 0);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    pts.forEach(ll => { const p = pr(ll); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); });
    // au moins ~40 m de large, 15 % de marge
    const mini = 40 / (40075016 / 256);
    const dx = Math.max(x1 - x0, mini) * 1.15, dy = Math.max(y1 - y0, mini) * 1.15;
    const zf = Math.min(21.5, Math.log2(Math.min(W / dx, H / dy)));
    const zt = Math.min(IGN_ZMAX, Math.ceil(zf)), sc = Math.pow(2, zf - zt);
    const f = Math.pow(2, zf), ox = (x0 + x1) / 2 * f - W / 2, oy = (y0 + y1) / 2 * f - H / 2;
    P = ll => { const p = pr(ll); return [p.x * f - ox, p.y * f - oy]; };
    const oxt = ox / sc, oyt = oy / sc, tx0 = Math.floor(oxt / 256), ty0 = Math.floor(oyt / 256);
    const tx1 = Math.floor((oxt + W / sc) / 256), ty1 = Math.floor((oyt + H / sc) / 256);
    const liste = [];
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) liste.push([tx, ty]);
    let i = 0;
    const unAUn = async () => {
      while (i < liste.length) {
        const [tx, ty] = liste[i++], im = await pdfTuile(zt, tx, ty);
        if (im) ctx.drawImage(im, (tx * 256 - oxt) * sc, (ty * 256 - oyt) * sc, 256 * sc + 0.5, 256 * sc + 0.5);
        else ko++;
      }
    };
    await Promise.all([1, 2, 3, 4, 5, 6].map(unAUn));
    const lat = pts[0][0] * Math.PI / 180;
    mpp = 40075016 * Math.cos(lat) / Math.pow(2, zf + 8);
  }

  // fils : les autres circuits d'abord, plus discrets
  const ordre = items.slice().sort((a, b) => (a.n === focus) - (b.n === focus));
  for (const x of ordre) {
    const fort = !focus || x.n === focus;
    ctx.save();
    ctx.globalAlpha = fort ? 1 : 0.45;
    ctx.lineJoin = ctx.lineCap = 'round';
    const trace = () => { ctx.beginPath(); x.g.C.pts.forEach((p, k) => { const q = P(x.g.R.ll(p)); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.stroke(); };
    ctx.strokeStyle = '#fff'; ctx.lineWidth = fort ? 10 : 6; trace();
    ctx.strokeStyle = coul(x.n); ctx.lineWidth = fort ? 6 : 3.5; trace();
    ctx.restore();
    if (fort) pdfFleches(ctx, x, P, focus ? 130 : 160);
  }
  // plots
  for (const x of ordre) {
    const fort = x.n === focus;
    if (!fort) {
      x.g.pos.forEach((p, i) => {
        if (!p) return;
        const [u, v] = P(p.ll), lot = estLot(x.plots[i]);
        ctx.globalAlpha = focus ? 0.6 : 1;
        ctx.fillStyle = coul(x.n); ctx.strokeStyle = lot ? '#ffd400' : '#fff'; ctx.lineWidth = lot ? 3 : 1.5;
        ctx.beginPath(); lot ? ctx.rect(u - 5, v - 5, 10, 10) : ctx.arc(u, v, 4.5, 0, 7); ctx.fill(); ctx.stroke();
        ctx.globalAlpha = 1;
      });
      // vue d'ensemble : la station repérée par le numéro du circuit
      if (!focus && x.g.pos[0]) pdfEtiquette(ctx, P(x.g.pos[0].ll), 'C' + x.n, coul(x.n), false, true, 17);
      continue;
    }
    pdfPlotsNumerotes(ctx, x, P);
  }
  // échelle et source
  ctx.font = 'bold 22px Helvetica, Arial, sans-serif';
  if (mpp) {
    const choix = [5, 10, 20, 25, 50, 100, 200, 500], m = choix.find(c => c / mpp > W * 0.08) || 500, l = m / mpp;
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(16, H - 62, l + 110, 46);
    ctx.fillStyle = '#000'; ctx.fillRect(30, H - 34, l, 7);
    ctx.fillText(m + ' m', 40 + l, H - 25);
    ctx.fillText('N ↑', 30, H - 40);
    ctx.font = '18px Helvetica, Arial, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(W - 220, H - 34, 210, 26);
    ctx.fillStyle = '#333'; ctx.fillText('Photo : © IGN Géoplateforme', W - 212, H - 15);
  }
  return { url: cv.toDataURL('image/jpeg', 0.86), ko };
}

function pdfFleches(ctx, x, P, pasPx) {
  const C = x.g.C, lp = C.L;
  // pas en mètres de fil correspondant à ~pasPx pixels
  let pxParM = 0, n = 0;
  for (let k = 1; k < C.pts.length; k += Math.max(1, Math.floor(C.pts.length / 50))) {
    const u = P(x.g.R.ll(C.pts[k - 1])), v = P(x.g.R.ll(C.pts[k])), d = dist2(C.pts[k - 1], C.pts[k]);
    if (d > 0) { pxParM += Math.hypot(u[0] - v[0], u[1] - v[1]) / d; n++; }
  }
  pxParM = n ? pxParM / n : 1;
  const pas = pasPx / pxParM;
  ctx.save();
  ctx.fillStyle = coul(x.n); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  for (let d = pas / 2; d < lp; d += pas) {
    const q = surCourbe(C, d), q2 = surCourbe(C, Math.min(C.L, d + 0.3));
    if (!q || !q2) continue;
    const u = P(x.g.R.ll(q.p)), v = P(x.g.R.ll(q2.p)), ang = Math.atan2(v[1] - u[1], v[0] - u[0]);
    ctx.save(); ctx.translate(u[0], u[1]); ctx.rotate(ang);
    ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(-8, -8); ctx.lineTo(-3, 0); ctx.lineTo(-8, 8); ctx.closePath();
    ctx.stroke(); ctx.fill(); ctx.restore();
  }
  ctx.restore();
}

function pdfEtiquette(ctx, [u, v], txt, c, lot, sta, r, charg) {
  ctx.save();
  ctx.lineWidth = lot || charg ? 5 : 3;
  ctx.fillStyle = c; ctx.strokeStyle = lot ? '#ffd400' : charg ? '#111' : '#fff';
  ctx.beginPath();
  if (lot) { const k = r + 1; ctx.roundRect ? ctx.roundRect(u - k, v - k, 2 * k, 2 * k, 5) : ctx.rect(u - k, v - k, 2 * k, 2 * k); }
  else ctx.arc(u, v, r, 0, 7);
  ctx.fill(); ctx.stroke();
  if (sta) { ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(u, v, r + 6, 0, 7); ctx.stroke(); }
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${txt.length > 2 ? Math.round(r * 0.95) : Math.round(r * 1.15)}px Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(txt, u, v + 1);
  ctx.restore();
}

// Numéros des plots du circuit mis en avant. Quand deux plots se touchent, l'étiquette est décalée
// sur le côté du fil avec un trait vers la vraie position.
function pdfPlotsNumerotes(ctx, x, P) {
  const r = 12, poses = [], chg = chargementDe(x.plots);
  const libre = (u, v) => poses.every(([a, b]) => Math.hypot(a - u, b - v) > 2 * r + 3);
  x.g.pos.forEach((p, i) => {
    if (!p) return;
    const [u, v] = P(p.ll);
    let ang = 0;
    const q = surCourbe(x.g.C, p.s), q2 = surCourbe(x.g.C, Math.min(x.g.C.L, p.s + 0.3)) || surCourbe(x.g.C, Math.max(0, p.s - 0.3));
    if (q && q2) { const a = P(x.g.R.ll(q.p)), b = P(x.g.R.ll(q2.p)); ang = Math.atan2(b[1] - a[1], b[0] - a[0]); }
    const nx = -Math.sin(ang), ny = Math.cos(ang);
    let pos = [u, v];
    if (!libre(u, v)) {
      for (const d of [30, -30, 56, -56, 82, -82, 108, -108]) {
        const c = [u + nx * d, v + ny * d];
        if (libre(c[0], c[1])) { pos = c; break; }
      }
    }
    if (pos[0] !== u || pos[1] !== v) {
      ctx.save(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(u, v); ctx.lineTo(pos[0], pos[1]); ctx.stroke();
      ctx.strokeStyle = coul(x.n); ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = coul(x.n); ctx.beginPath(); ctx.arc(u, v, 5, 0, 7); ctx.fill(); ctx.restore();
    }
    poses.push(pos);
    pdfEtiquette(ctx, pos, String(i), coul(x.n), estLot(x.plots[i]), i === 0, r, i > 0 && i === chg);
  });
}

// ---------- document ----------
async function exportPdf() {
  const s = saves[+$('selMain').value];
  const btn = $('btnPdf'), txt = btn.textContent;
  btn.disabled = true; btn.textContent = 'PDF en cours…';
  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const PW = 297, PH = 210, M = 10;
    const nums = Object.keys(s.circuits).map(Number).sort((a, b) => a - b);
    const lots = s.lots || [];
    const mt = meta();
    const fr = (v, d = 1) => v.toFixed(d).replace('.', ',');
    const dateS = s.date ? s.date.toLocaleDateString('fr-FR') : '?';
    let ko = 0;
    const titre = (t, sous) => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.setTextColor(31, 63, 166);
      doc.text(t, M, M + 6);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(60);
      if (sous) doc.text(sous, M, M + 12);
      doc.setTextColor(0);
    };
    const image = (r, x, y, w, h) => {
      if (r) { doc.addImage(r.url, 'JPEG', x, y, w, h); doc.setDrawColor(150); doc.rect(x, y, w, h); ko += r.ko; }
      else { doc.setDrawColor(180); doc.setFillColor(242); doc.rect(x, y, w, h, 'FD'); doc.setFontSize(12); doc.setTextColor(120);
        doc.text('Circuit pas encore dessiné sur la carte', x + w / 2, y + h / 2, { align: 'center' }); doc.setTextColor(0); }
    };
    const lotsDe = n => lots.filter(l => l.circuit === n).sort((a, b) => a.debut - b.debut);

    // page 1 : la ferme
    titre('Circuits du wagon ' + serial + (mt.ferme ? ' - ' + mt.ferme : ''),
      [mt.ferme && 'Ferme : ' + mt.ferme, mt.conc && 'Concession : ' + mt.conc, 'Sauvegarde du ' + dateS + (s.version ? ' (logiciel ' + s.version + ')' : ''),
        'Document du ' + new Date().toLocaleDateString('fr-FR')].filter(Boolean).join('   ·   '));
    const fonds = [...new Set(nums.map(n => fondDe(n)))];
    const fondPrincipal = fonds.includes('ign') ? 'ign' : fonds[0];
    // carte seulement si elle est demandée pour ce wagon et qu'au moins un circuit est dessiné
    const avecCarte = !mt.sansCarte;
    const dessine = n => avecCarte && filDe(n).length > 1;
    const vueH = nums.some(dessine) ? 140 : 0;
    if (vueH) image(await pdfCarte(fondPrincipal, nums.filter(n => fondDe(n) === fondPrincipal), null, 2400, Math.round(2400 * vueH / (PW - 2 * M))), M, M + 16, PW - 2 * M, vueH);
    let y = M + 16 + vueH + 7;
    doc.setFontSize(10);
    nums.forEach((n, k) => {
      const col = k % 2, x = M + col * 140;
      if (col === 0 && k) y += 6;
      const pl = s.circuits[n], nl = pl.filter(estLot).length;
      doc.setFillColor(coul(n)); doc.rect(x, y - 3.3, 4, 4, 'F');
      doc.setFont('helvetica', 'bold'); doc.text(cLabel(n), x + 6, y);
      const lw = doc.getTextWidth(cLabel(n));
      doc.setFont('helvetica', 'normal');
      doc.text(`${pl.length} plots · ${fr(longueurEnregistree(pl))} m${nl ? ' · ' + nl + ' plots Lot' : ''}${lotsDe(n).length ? ' · lots ' + lotsDe(n).map(l => l.n).join(', ') : ''}`, x + 6 + lw + 3, y);
    });
    doc.setFontSize(8); doc.setTextColor(110);
    if (vueH) doc.text("Distances enregistrées dans le wagon. Position des plots sur la carte calculée le long du circuit dessiné : repère indicatif, à confirmer sur place.", M, PH - 8);
    doc.setTextColor(0);

    // une page par circuit + son tableau
    for (const n of nums) {
      const pl = s.circuits[n], ls = lotsDe(n);
      if (dessine(n)) {
        doc.addPage('a4', 'landscape');
        titre(cLabel(n), `${pl.length} plots · circuit enregistré ${fr(longueurEnregistree(pl))} m · ${pl.filter(estLot).length} plots Lot`
          + (ls.length ? ' · ' + ls.map(l => `lot ${l.n} : plots ${l.debut} à ${l.fin}`).join(', ') : ''));
        const h = PH - M - 16 - 12;
        image(await pdfCarte(fondDe(n), nums.filter(k => fondDe(k) === fondDe(n)), n, 2400, Math.round(2400 * h / (PW - 2 * M))), M, M + 16, PW - 2 * M, h);
        doc.setFontSize(8);
        doc.setFillColor(coul(n)); doc.circle(M + 2, PH - 9, 1.8, 'F');
        doc.setTextColor(60); doc.text('Plot', M + 5, PH - 8.2);
        doc.setFillColor(coul(n)); doc.setDrawColor(...PDF_ORANGE); doc.setLineWidth(0.7); doc.rect(M + 14, PH - 10.8, 3.6, 3.6, 'FD'); doc.setLineWidth(0.2);
        doc.text('Plot Lot (distribution)', M + 19.5, PH - 8.2);
        doc.setFillColor(coul(n)); doc.setDrawColor(17); doc.setLineWidth(0.7); doc.circle(M + 56, PH - 9, 1.8, 'FD'); doc.setLineWidth(0.2);
        doc.text('Chargement cuisine', M + 59, PH - 8.2);
        doc.text('Flèches : sens de marche du wagon. 0 = station, le wagon y revient en fin de tour.', M + 90, PH - 8.2);
        doc.setTextColor(0);
      }

      doc.addPage('a4', 'landscape');
      titre(cLabel(n) + ' - réglage des plots', (mt.ferme ? mt.ferme + ' · ' : '') + 'wagon ' + serial + ' · sauvegarde du ' + dateS);
      const chg = chargementDe(pl);
      const corps = pl.map((p, i) => {
        const l = [];
        for (const o of ls) { if (o.debut === i) l.push('Début lot ' + o.n); if (o.fin === i) l.push('Fin lot ' + o.n); }
        return [i, typeAffiche(p, pl, i), l.join('\n'), p.vitesse, p.attente === '' ? '' : p.attente, p.profil, p.lame,
          p.dist ? fr(p.dist * UNITE_M, 2) : '', p.tel, Object.values(checks(p, pl, i)).join(' · ')];
      });
      doc.autoTable({
        startY: M + 16, margin: { left: M, right: M, top: M + 4 },
        head: [['N°', 'Type', 'Lot', 'Vitesse', 'Attente (s)', 'Profil', 'Lame', 'Jusqu\'au suivant (m)', 'Badge', 'Remarques']],
        body: corps,
        styles: { font: 'helvetica', fontSize: 9, cellPadding: 1.4, halign: 'center', valign: 'middle', lineColor: 180, lineWidth: 0.1 },
        headStyles: { fillColor: [31, 63, 166], textColor: 255, fontStyle: 'bold' },
        columnStyles: { 0: { cellWidth: 12, fontStyle: 'bold' }, 1: { cellWidth: 30 }, 2: { cellWidth: 26 }, 3: { cellWidth: 20 }, 4: { cellWidth: 20 },
          5: { cellWidth: 16 }, 6: { cellWidth: 16 }, 7: { cellWidth: 30 }, 8: { cellWidth: 30 }, 9: { halign: 'left', textColor: [185, 119, 14] } },
        didParseCell: d => {
          if (d.section !== 'body') return;
          const p = pl[d.row.index];
          if (estLot(p)) d.cell.styles.fillColor = [255, 243, 176];
          if (d.row.index === 0 || d.row.index === chg) d.cell.styles.fontStyle = 'bold';
          if (d.row.index === chg) d.cell.styles.fillColor = [214, 234, 248];
        }
      });
    }

    // lots
    if (lots.length) {
      doc.addPage('a4', 'landscape');
      titre('Lots', 'Lots programmés dans le wagon, avec les plots où ils sont distribués');
      doc.autoTable({
        startY: M + 16, margin: { left: M, right: M },
        head: [['Lot', 'Circuit', 'Du plot', 'Au plot', 'Longueur (m)', 'Remarques']],
        body: [...lots].sort((a, b) => a.n - b.n).map(l => {
          const pl = s.circuits[l.circuit];
          const lg = pl.slice(l.debut, l.fin).reduce((a, p) => a + p.dist * UNITE_M, 0);
          return [l.n, cLabel(l.circuit), l.debut, l.fin, fr(lg), lotRemarques(l, lots, s).join(' · ')];
        }),
        styles: { font: 'helvetica', fontSize: 10, cellPadding: 1.8, halign: 'center', lineColor: 180, lineWidth: 0.1 },
        headStyles: { fillColor: [31, 63, 166], textColor: 255 },
        columnStyles: { 1: { halign: 'left' }, 5: { halign: 'left' } }
      });
    }

    // QR code pour l'appli du téléphone (fils dessinés sur la photo aérienne)
    const txQr = Object.keys(qrDonnees(serial).k).length ? await qrTextes(serial) : [];
    if (avecCarte && txQr.length && txQr.length <= QR_MAX) {
      const tx = txQr;
      doc.addPage('a4', 'landscape');
      titre("QR code pour l'appli", "À scanner avec l'appli OptiWagon du téléphone (page d'accueil, « Scanner le QR code d'un wagon »). Il donne la ferme, le nom des circuits et leur tracé.");
      const c = Math.min(120, (PW - 2 * M - (tx.length - 1) * 10) / tx.length);
      tx.forEach((t, i) => {
        const x = M + i * (c + 10);
        doc.addImage(qrImage(t, 900), 'PNG', x, M + 24, c, c);
        if (tx.length > 1) { doc.setFontSize(12); doc.text(`${i + 1} / ${tx.length}`, x + c / 2, M + 30 + c, { align: 'center' }); }
      });
      doc.setFontSize(9); doc.setTextColor(110);
      doc.text('Circuits dessinés le ' + new Date(qrDonnees(serial).t * 60000).toLocaleDateString('fr-FR') + '. Les réglages viennent de la sauvegarde .ims du wagon, lue sur place.', M, M + 40 + c);
      doc.setTextColor(0);
    }

    // pied de page
    const nb = doc.getNumberOfPages();
    for (let i = 1; i <= nb; i++) {
      doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120);
      doc.text(`Wagon ${serial}${mt.ferme ? ' · ' + mt.ferme : ''} · page ${i} / ${nb}`, PW - M, PH - 4, { align: 'right' });
    }
    if (ko) alert(`${ko} images aériennes n'ont pas pu être chargées (pas de réseau ?) : certaines cartes du PDF ont des zones grises.`);
    const d = s.date ? s.date.toISOString().slice(0, 10) : 'sauvegarde';
    const fe = (mt.ferme || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim();
    await enregistrer(`Circuits OptiWagon ${fe ? fe + ' ' : ''}${serial} ${d}.pdf`, doc.output('blob'));
  } catch (e) {
    alert('Impossible de créer le PDF : ' + (e && e.message || e));
  } finally {
    btn.disabled = false; btn.textContent = txt;
  }
}
$('btnPdf').onclick = exportPdf;
