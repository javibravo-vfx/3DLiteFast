// Números que se arrastran de costado (como en toda 3D Camera Pin, js/panel.js de BackplateLab): click sin mover
// para escribir, flechas arriba / abajo de a un paso (Shift ×10, Alt ×0,1), con su unidad al lado. Y el menú de FPS.
export function enhanceNumbers(root) {
  root.querySelectorAll('input[type=number]:not([data-enh])').forEach(inp => {
    inp.dataset.enh = '1';
    const noScrub = !!inp.dataset.noscrub;
    const w = document.createElement('span'); w.className = 'numw';
    inp.parentNode.insertBefore(w, inp); w.appendChild(inp);
    if (inp.dataset.unit) { w.classList.add('has-u'); const u = document.createElement('span'); u.className = 'u'; u.textContent = inp.dataset.unit; w.appendChild(u); }
    let sx = null, start = 0, moved = false;
    const dec = () => { const t = String(inp.step || '0.01'); return t.includes('.') ? t.split('.')[1].length : 0; };
    const clampV = (v) => { if (inp.min !== '') v = Math.max(+inp.min, v); if (inp.max !== '') v = Math.min(+inp.max, v); return v; };
    const fire = () => { inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); };
    inp.addEventListener('pointerdown', e => {
      if (noScrub || inp.disabled || document.activeElement === inp || e.button !== 0) return;
      e.preventDefault(); sx = e.clientX; start = parseFloat(inp.value) || 0; moved = false; inp.setPointerCapture(e.pointerId);
    });
    inp.addEventListener('pointermove', e => {
      if (sx === null) return;
      const dx = e.clientX - sx;
      if (!moved && Math.abs(dx) < 3) return;
      moved = true; w.classList.add('scrubbing');
      const stp = parseFloat(inp.step) || 0.01, k = e.shiftKey ? 0.1 : e.ctrlKey ? 10 : 1;
      inp.value = +clampV(start + dx * stp * k).toFixed(dec() + (e.shiftKey ? 1 : 0));
      fire();
    });
    const end = () => { if (sx === null) return; sx = null; w.classList.remove('scrubbing'); if (!moved) { inp.focus(); inp.select(); } };
    inp.addEventListener('pointerup', end); inp.addEventListener('pointercancel', end);
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { inp.blur(); return; }
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault(); e.stopPropagation();
      const stp = (parseFloat(inp.step) || 0.01) * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
      inp.value = +clampV((parseFloat(inp.value) || 0) + (e.key === 'ArrowUp' ? stp : -stp)).toFixed(dec() + (e.altKey ? 1 : 0));
      fire();
    });
  });
}
// FPS de una barra de play: un click abre los frame rates comunes (el número se puede seguir escribiendo)
const FPS_LIST = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60];
export function fpsMenu(inp) {
  if (!inp || inp.dataset.fps) return; inp.dataset.fps = '1';
  let pop = null;
  const close = () => { if (pop) { pop.remove(); pop = null; document.removeEventListener('pointerdown', outside, true); } };
  const outside = (e) => { if (pop && !pop.contains(e.target) && e.target !== inp) close(); };
  inp.addEventListener('click', () => {
    if (pop) return;
    pop = document.createElement('div'); pop.className = 'fpspop';
    pop.innerHTML = FPS_LIST.map(v => `<button type="button" data-v="${v}" class="${Math.abs(v - +inp.value) < 0.0015 ? 'on' : ''}">${v}</button>`).join('');
    document.body.appendChild(pop);
    const r = inp.getBoundingClientRect(), ph = pop.offsetHeight;
    pop.style.left = Math.max(4, Math.min(innerWidth - pop.offsetWidth - 4, r.left)) + 'px';
    pop.style.top = (r.bottom + ph + 6 > innerHeight ? r.top - ph - 4 : r.bottom + 4) + 'px';
    pop.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; inp.value = b.dataset.v; inp.dispatchEvent(new Event('change', { bubbles: true })); close(); inp.blur(); });
    document.addEventListener('pointerdown', outside, true);
  });
  inp.addEventListener('keydown', e => { if (e.key !== 'Tab') close(); });
  window.addEventListener('resize', close);
}
