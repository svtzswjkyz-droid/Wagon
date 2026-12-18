// Code d'accès commun, demandé une fois par appareil puis retenu.
// Il décourage les curieux, mais ne protège pas vraiment : le code de l'outil reste lisible.
// Pour changer le code : remplacer CODE_EMPREINTE par sha256('optiwagon:' + nouveau code).
const CODE_EMPREINTE = 'd9b793584343e39d0b9ebb3cfcab95a617eab5e1d48459341b69cdc80bbf64b6';
(function () {
  let ok = false;
  try { ok = localStorage.getItem('owAcces') === CODE_EMPREINTE; } catch (e) {}
  if (ok) return;
  const box = document.createElement('div');
  box.id = 'acces';
  box.innerHTML = `<form><img src="img/logo.svg" alt=""><h1>OptiWagon</h1>
    <label>Code d'accès<input id="accCode" type="password" inputmode="numeric" autocomplete="off" autofocus></label>
    <button>Entrer</button><p id="accErr"></p></form>`;
  document.body.appendChild(box);
  document.body.classList.add('verrou');
  box.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const v = box.querySelector('#accCode').value.trim();
    const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('optiwagon:' + v))))
      .map(b => b.toString(16).padStart(2, '0')).join('');
    if (h !== CODE_EMPREINTE) { box.querySelector('#accErr').textContent = 'Code incorrect.'; box.querySelector('#accCode').value = ''; return; }
    try { localStorage.setItem('owAcces', h); } catch (e) {}
    box.remove(); document.body.classList.remove('verrou');
  };
})();
