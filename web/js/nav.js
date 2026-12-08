// Navegación: perfiles de cámara de Maya, 3ds Max, Blender y Houdini, y vuelo con RMB + WASD.
// Portado de src/navigation.h del prototipo nativo (su lógica y sus tests). El visor es siempre Y arriba: los
// modelos Z arriba se rotan al cargarlos, la cámara no.

export const PROFILES = ['maya', 'max', 'blender', 'houdini'];
export const PROFILE_NAMES = { maya: 'Maya', max: '3ds Max', blender: 'Blender', houdini: 'Houdini' };
export const PROFILE_HINTS = {
  maya: 'Alt+LMB orbit · Alt+MMB pan · Alt+RMB dolly',
  max: 'Alt+MMB orbit · MMB pan · Wheel zoom',
  blender: 'MMB orbit · Shift+MMB pan · Ctrl+MMB dolly',
  houdini: 'Space/Alt + LMB orbit · + MMB pan · + RMB dolly',
};

// button: 0 izquierdo, 1 medio, 2 derecho (MouseEvent.button)
export function gesture(profile, button, { alt = false, shift = false, ctrl = false, space = false } = {}) {
  if (profile === 'maya' && alt) {
    if (button === 0) return 'orbit';
    if (button === 1) return 'pan';
    if (button === 2) return 'dolly';
  }
  if (profile === 'max' && button === 1) return alt ? 'orbit' : 'pan';
  if (profile === 'blender' && button === 1) return ctrl ? 'dolly' : shift ? 'pan' : 'orbit';
  if (profile === 'houdini' && (space || alt)) {
    if (button === 0) return 'orbit';
    if (button === 1) return 'pan';
    if (button === 2) return 'dolly';
  }
  if (button === 2 && !alt && !space) return 'fly';
  return null;
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Cámara orbital: centro, yaw, pitch, distancia. Escribe en una PerspectiveCamera de three.
export class OrbitRig {
  constructor(camera) {
    this.camera = camera;
    this.center = [0, 0, 0];
    this.yaw = 0.65; this.pitch = 0.35; this.distance = 6; this.radius = 1;
  }
  offset() {
    const c = Math.cos(this.pitch);
    return [c * Math.sin(this.yaw), Math.sin(this.pitch), c * Math.cos(this.yaw)];
  }
  position() { const o = this.offset(); return [0, 1, 2].map(i => this.center[i] + o[i] * this.distance); }
  forward() { return this.offset().map(v => -v); }
  right() { const f = this.forward(); const r = [-f[2], 0, f[0]]; const n = Math.hypot(...r) || 1; return r.map(v => v / n); }
  up() { const r = this.right(), f = this.forward(); return [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]; }
  frame(center, radius, aspect, fovDeg) {
    this.center = [...center]; this.radius = clamp(radius, 1e-7, 1e12);
    const half = Math.atan(Math.tan(fovDeg * Math.PI / 360) * Math.min(1, Math.max(0.01, aspect)));
    this.distance = this.radius / Math.sin(half) * 1.12;
  }
  orbit(dx, dy) {
    this.yaw = Math.atan2(Math.sin(this.yaw - dx * 0.006), Math.cos(this.yaw - dx * 0.006));
    this.pitch = clamp(this.pitch + dy * 0.006, -1.54, 1.54);
  }
  pan(dx, dy, h, fovDeg) {
    const s = 2 * this.distance * Math.tan(fovDeg * Math.PI / 360) / Math.max(1, h);
    const r = this.right(), u = this.up();
    for (let i = 0; i < 3; i++) this.center[i] += r[i] * (-dx * s) + u[i] * (dy * s);
  }
  dolly(steps) {
    this.distance = clamp(this.distance * Math.exp(clamp(-steps * 0.15, -10, 10)), this.radius * 1e-4, this.radius * 1e5);
  }
  look(dx, dy) {
    const eye = this.position();
    this.orbit(dx, dy); // como un juego: mouse arriba, mirar arriba
    const f = this.forward();
    this.center = [0, 1, 2].map(i => eye[i] + f[i] * this.distance);
  }
  fly(f, r, v, seconds, fast) {
    const F = this.forward(), R = this.right();
    const d = [0, 1, 2].map(i => F[i] * f + R[i] * r + (i === 1 ? v : 0));
    const n = Math.hypot(...d);
    if (!n) return;
    const speed = Math.max(this.radius, this.distance * 0.35) * seconds * (fast ? 4 : 1);
    for (let i = 0; i < 3; i++) this.center[i] += d[i] / n * speed;
  }
  apply() {
    const p = this.position();
    this.camera.position.set(p[0], p[1], p[2]);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.center[0], this.center[1], this.center[2]);
    this.camera.near = Math.max(this.radius * 1e-4, this.distance * 0.001);
    this.camera.far = Math.max(this.camera.near * 10, this.distance + this.radius * 200);
    this.camera.updateProjectionMatrix();
  }
}

// Conecta el mouse y el teclado de un elemento con el rig. onChange() se llama cuando la cámara se mueve; onStart()
// antes del primer movimiento (en Lookdev deja la cámara del turntable). tool: { down(e), move(e), up(e) } de la
// herramienta activa (Measure, Light, Pixel analyzer): si down() la toma, el botón es suyo hasta soltarlo.
export function attachNavigation(el, rig, { getProfile, onChange, onClick, onStart, tool }) {
  let drag = null, last = null, down = null, space = false, toolOn = false;
  const keys = new Set();
  let raf = 0, lastT = 0;
  const flyLoop = (t) => {
    if (drag !== 'fly') { raf = 0; return; }
    const dt = clamp((t - (lastT || t)) / 1000, 0, 0.1); lastT = t;
    const k = (c) => keys.has(c) ? 1 : 0;
    const f = k('KeyW') - k('KeyS'), r = k('KeyD') - k('KeyA'), v = k('KeyE') - k('KeyQ');
    if (f || r || v) { rig.fly(f, r, v, dt, keys.has('ShiftLeft') || keys.has('ShiftRight')); onChange(); }
    raf = requestAnimationFrame(flyLoop);
  };
  const stop = () => {
    if (drag === 'fly') document.exitPointerLock?.();
    drag = null; keys.clear(); el.classList.remove('flying');
  };
  el.addEventListener('contextmenu', e => e.preventDefault());
  // el botón del medio: sin el autoscroll de Windows / WebView2
  el.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });
  el.addEventListener('auxclick', e => { if (e.button === 1) e.preventDefault(); });
  el.addEventListener('pointerdown', e => {
    el.focus();
    down = { x: e.clientX, y: e.clientY, b: e.button };
    if (drag || toolOn) return;
    if (tool && tool.down(e)) { toolOn = true; el.setPointerCapture(e.pointerId); e.preventDefault(); return; }
    const g = gesture(getProfile(), e.button, { alt: e.altKey, shift: e.shiftKey, ctrl: e.ctrlKey, space });
    if (!g) return;
    e.preventDefault();
    onStart?.();
    drag = g; last = { x: e.clientX, y: e.clientY };
    el.setPointerCapture(e.pointerId);
    if (g === 'fly') {
      // el vuelo empieza recién cuando el mouse se mueve: un click derecho suelto no hace nada
      el.classList.add('flying'); lastT = 0;
      if (!raf) raf = requestAnimationFrame(flyLoop);
    }
  });
  el.addEventListener('pointermove', e => {
    if (toolOn || !drag) { tool?.move(e); return; }
    let dx, dy;
    if (document.pointerLockElement === el) { dx = e.movementX; dy = e.movementY; }
    else { dx = e.clientX - last.x; dy = e.clientY - last.y; last = { x: e.clientX, y: e.clientY }; }
    if (drag === 'fly' && document.pointerLockElement !== el && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) {
      try { const r = el.requestPointerLock?.(); r?.catch?.(() => {}); } catch { /* sin pointer lock: sigue sin capturar */ }
    }
    if (drag === 'orbit') rig.orbit(dx, dy);
    else if (drag === 'pan') rig.pan(dx, dy, el.clientHeight, rig.camera.fov);
    else if (drag === 'dolly') rig.dolly((dx - dy) * 0.04);
    else if (drag === 'fly') rig.look(dx, dy);
    onChange();
  });
  const up = (e) => {
    if (toolOn) { toolOn = false; tool.up(e); down = null; return; }
    if (down && e.button === 0 && !drag && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) onClick?.(e);
    if (drag === 'fly' ? e.button === 2 : e.buttons === 0) stop();
    down = null;
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', stop);
  el.addEventListener('wheel', e => { e.preventDefault(); onStart?.(); rig.dolly(-Math.sign(e.deltaY) * Math.min(3, Math.abs(e.deltaY) / 100)); onChange(); }, { passive: false });
  el.addEventListener('keydown', e => {
    if (e.code === 'Space') space = true;
    if (drag === 'fly') { keys.add(e.code); e.preventDefault(); }
  });
  el.addEventListener('keyup', e => { keys.delete(e.code); if (e.code === 'Space') space = false; });
  el.addEventListener('blur', () => { stop(); space = false; });
  return { stop, isDragging: () => !!drag };
}
