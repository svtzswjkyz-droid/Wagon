// Lecture des sauvegardes .ims des wagons OptiWagon (robot Lucas G)

const TYPES = {1:'Lot', 2:'Attente', 3:'Vitesse', 4:'Station (parking)', 6:'Vidange'};
const VIT = ['Petite','Inter 1','Inter 2','Grande'];

function parseIms(text, name) {
  const lines = text.split(/\r?\n/);
  let ts = null, version = '', target = '';
  const circuits = {}, counts = {};
  for (const l of lines) {
    const q = l.trim().replace(/;$/, '').split(';');
    const k = +q[0];
    // 321, 323, ... : nombre de plots réellement programmés dans chaque circuit
    if (k >= 321 && k <= 337 && k % 2 === 1 && q.length === 2) counts[(k - 321) / 2 + 1] = +q[1];
  }
  for (const l of lines) {
    const p = l.trim().replace(/;$/, '').split(';');
    if (p[0] === 'timestamp') ts = +p[1];
    else if (p[0] === 'KSP_Version') version = p[1];
    else if (p[0] === 'Target_Type') target = p[1];
    else {
      const id = +p[0];
      if (id >= 322 && id <= 338 && id % 2 === 0 && p.length > 16) {
        const n = (id - 322) / 2 + 1;
        const v = p.slice(1).map(Number);
        const plots = [];
        const max = counts[n] !== undefined ? counts[n] : Infinity;
        for (let i = 0; i + 16 <= v.length && i / 16 < max; i += 16) {
          const r = v.slice(i, i + 16);
          if (r.every(x => x === 0)) break;
          const badge = String.fromCharCode(...r.slice(0, 8));
          const f = r.slice(8);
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
        if (plots.length) circuits[n] = plots;
      }
    }
  }
  if (!target.includes('ROBOT_LG')) throw new Error(name + " : ce fichier ne ressemble pas à une sauvegarde de wagon Lucas.");
  const date = ts ? new Date(ts * 1000) : null;
  return { name, date, version, circuits };
}

function checks(p, plots, i) {
  const w = {};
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
