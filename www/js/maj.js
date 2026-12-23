// Mise à jour : la version en ligne est comparée à celle de cet appareil (version.json, écrit à chaque
// publication). Sur le site, un bandeau propose de recharger ; dans l'appli Android, de télécharger
// la nouvelle APK (Android demande toujours de confirmer l'installation).
(async function majAuto() {
  let ici;
  try { ici = await (await fetch('version.json', { cache: 'no-store' })).json(); } catch (e) { return; }
  if (!ici || !ici.v || ici.v === 'dev') return;
  const natif = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
  let montre = false;
  const verifier = async () => {
    if (montre || !navigator.onLine) return;
    try {
      const la = await (await fetch(URL_WEB + 'version.json?t=' + Date.now(), { cache: 'no-store' })).json();
      if (!la.v || la.v === ici.v) return;
      montre = true;
      const b = document.createElement('div');
      b.id = 'majBan';
      b.innerHTML = natif
        ? '<span>Une mise à jour de l\'appli est disponible.</span><button>Télécharger</button>'
        : '<span>Une nouvelle version de l\'outil est en ligne.</span><button>Recharger</button>';
      document.body.appendChild(b);
      b.querySelector('button').onclick = () => {
        // dans l'appli : on ouvre la page de téléchargement dans le navigateur du téléphone
        // (Capacitor envoie toute adresse extérieure vers le navigateur), pas dans l'appli
        if (natif) location.href = URL_APK_COURT;
        else location.replace(location.pathname + '?v=' + la.v);
      };
    } catch (e) {}
  };
  verifier();
  setInterval(verifier, 30 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) verifier(); });
})();
