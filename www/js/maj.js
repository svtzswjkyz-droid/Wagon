// Mise à jour : la version en ligne est comparée à celle de cet appareil (version.json, écrit à chaque
// publication). Sur le site, un bandeau propose de recharger ; dans l'appli Android, de télécharger
// la nouvelle APK (Android demande toujours de confirmer l'installation).
(async function majAuto() {
  let ici;
  try { ici = await (await fetch('version.json', { cache: 'no-store' })).json(); } catch (e) { return; }
  const natif = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
  // version affichée en bas de l'accueil
  const zone = document.getElementById('appVer');
  if (zone) {
    let txt = ici && ici.d ? 'version du ' + ici.d : (ici && ici.v === 'dev' ? 'version de développement' : '');
    if (natif && Capacitor.Plugins.App) {
      try { const inf = await Capacitor.Plugins.App.getInfo(); txt = 'Appli ' + inf.version + (ici && ici.d ? ' · ' + txt : ''); } catch (e) {}
    }
    zone.textContent = txt ? 'OptiWagon · ' + txt : '';
  }
  if (!ici || !ici.v || ici.v === 'dev') return;
  let montre = false;
  const verifier = async () => {
    if (montre || !navigator.onLine) return;
    try {
      // appli : on compare à la dernière APK publiée (elle sort quelques minutes après le site)
      const la = natif
        ? await fetch('https://api.github.com/repos/svtzswjkyz-droid/Wagon/releases/tags/apk', { cache: 'no-store' })
            .then(r => r.json()).then(r => ({ v: r && r.assets && r.assets.length ? r.target_commitish : '' }))
        : await (await fetch(URL_WEB + 'version.json?t=' + Date.now(), { cache: 'no-store' })).json();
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
        if (natif) {
          const P = Capacitor.Plugins.NfcUid;
          if (!P || !P.ouvrirNavigateur) { location.href = URL_APK_COURT; return; }
          P.ouvrirNavigateur({ url: URL_APK_COURT, chrome: true }).then(r => { if (!r || !r.ouvert) popupChrome(P); })
            .catch(() => popupChrome(P));
        }
        else location.replace(location.pathname + '?v=' + la.v);
      };
    } catch (e) {}
  };
  verifier();
  setInterval(verifier, 30 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) verifier(); });
})();

// Chrome absent du téléphone : on explique quoi faire, avec un bouton vers le Play Store
function popupChrome(P) {
  const box = document.getElementById('qrBox');
  box.innerHTML = `<div class="qrin"><h2>Chrome est nécessaire</h2>
    <p>Pour télécharger la mise à jour, l'appli a besoin de <b>Google Chrome</b>. Sur les téléphones pros, Edge bloque souvent les téléchargements.</p>
    <p>Installe Chrome depuis le Play Store, puis appuie de nouveau sur « Télécharger ».</p>
    <div class="qrb"><button id="pcEssai" class="del">Essayer avec un autre navigateur</button><button id="pcStore">Installer Chrome</button><button id="qrClose">Fermer</button></div></div>`;
  box.classList.remove('hidden');
  document.getElementById('qrClose').onclick = () => box.classList.add('hidden');
  document.getElementById('pcStore').onclick = () => P.ouvrirNavigateur({ url: 'https://play.google.com/store/apps/details?id=com.android.chrome', chrome: false });
  document.getElementById('pcEssai').onclick = () => P.ouvrirNavigateur({ url: URL_APK_COURT, chrome: false });
}
