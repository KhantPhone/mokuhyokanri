// Phone-first touches for the login pages: a show-password eye,
// and the colour wash leaning a little as the phone tilts.
(function () {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- show / hide password ---------- */
  const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.6 6.6A17.4 17.4 0 0 0 2 12s3.6 7 10 7a9.9 9.9 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  document.querySelectorAll('input[type="password"]').forEach(input => {
    const wrap = document.createElement('span');
    wrap.className = 'pw';
    input.before(wrap);
    wrap.append(input);
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'eye';
    eye.setAttribute('aria-label', 'パスワードを表示');
    eye.innerHTML = EYE;
    eye.addEventListener('click', e => {
      e.preventDefault();
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      eye.innerHTML = show ? EYE_OFF : EYE;
      eye.setAttribute('aria-label', show ? 'パスワードを隠す' : 'パスワードを表示');
      eye.classList.toggle('on', show);
    });
    wrap.append(eye);
  });

  /* ---------- the colour wash follows the phone's tilt ---------- */
  const glow = document.querySelector('.glow');
  if (!glow || reduced) return;
  let tx = 0, ty = 0, x = 0, y = 0, running = false;
  function loop() {
    x += (tx - x) * 0.06; y += (ty - y) * 0.06;
    glow.style.transform = `translate(${(x * 6).toFixed(2)}%, ${(y * 5).toFixed(2)}%)`;
    if (Math.abs(tx - x) > 0.002 || Math.abs(ty - y) > 0.002) requestAnimationFrame(loop);
    else running = false;
  }
  function onTilt(e) {
    if (e.gamma == null) return;
    tx = Math.max(-1, Math.min(1, e.gamma / 30));               // left / right
    ty = Math.max(-1, Math.min(1, (e.beta - 45) / 30));         // toward / away (phones are held ~45°)
    if (!running) { running = true; requestAnimationFrame(loop); }
  }
  const listen = () => addEventListener('deviceorientation', onTilt);
  const D = window.DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') {
    // iPhone: motion needs the person's OK, asked on their first tap on the page (not on a field or button)
    const ask = e => {
      if (e.target.closest('input, button, label')) return;
      document.removeEventListener('touchend', ask);
      D.requestPermission().then(s => { if (s === 'granted') listen(); }).catch(() => {});
    };
    document.addEventListener('touchend', ask);
  } else if (D) {
    listen();
  }
})();
