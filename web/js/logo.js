// El logo de los playblasts y stills (como Settings › Logo de 3D Camera Pin): por defecto el ícono de 3D Lite Fast;
// se puede cambiar por una imagen tuya (PNG con alfa, JPG, SVG), recortada en círculo o tal cual, a la izquierda, al
// centro o a la derecha, arriba del cuadro. Se guarda en el navegador, a 512 px como mucho.
const KEY = '3dlitefast.logo';
const DEF = { src: '', circle: false, pos: 'left', size: 7 };
export const logo = Object.assign({}, DEF, (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })());
let img = null;
const listeners = new Set();
export const onLogo = (fn) => listeners.add(fn);
function load() {
  img = null;
  const im = new Image();
  im.onload = () => { img = im; listeners.forEach(f => f()); };
  im.src = logo.src || new URL('../img/logo.png', import.meta.url).href;
}
export const logoReady = () => !!(img && img.naturalWidth);
export const logoIsDefault = () => !logo.src;
export function logoBox(w, h) {
  if (!logoReady()) return null;
  const hh = Math.max(8, Math.round(h * Math.min(30, Math.max(2, +logo.size || 7)) / 100));
  const ww = logo.circle ? hh : Math.round(hh * img.naturalWidth / img.naturalHeight);
  const m = Math.round(h * 0.025);
  const x = logo.pos === 'center' ? (w - ww) / 2 : logo.pos === 'right' ? w - m - ww : m;
  return { x, y: m, w: ww, h: hh, pos: logo.pos };
}
export function logoDraw(ctx, w, h, o = {}) {
  const b = logoBox(w, h); if (!b) return;
  const y = o.y != null ? o.y : b.y;
  ctx.save();
  if (logo.circle) {
    ctx.beginPath(); ctx.arc(b.x + b.w / 2, y + b.h / 2, b.w / 2, 0, Math.PI * 2); ctx.clip();
    const s = Math.max(b.w / img.naturalWidth, b.h / img.naturalHeight), iw = img.naturalWidth * s, ih = img.naturalHeight * s;
    ctx.drawImage(img, b.x + (b.w - iw) / 2, y + (b.h - ih) / 2, iw, ih);
  } else ctx.drawImage(img, b.x, y, b.w, b.h);
  ctx.restore();
}
// el logo de fábrica, con su forma, lugar y tamaño (el Reset de toda la app)
export function logoFactory() { Object.assign(logo, DEF); try { localStorage.removeItem(KEY); } catch { /* */ } load(); listeners.forEach(f => f()); }
export function logoSave() { try { localStorage.setItem(KEY, JSON.stringify(logo)); } catch { return false; } listeners.forEach(f => f()); return true; }
export function logoSet(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const k = Math.min(1, 512 / Math.max(im.naturalWidth || 512, im.naturalHeight || 512)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((im.naturalWidth || 512) * k)); c.height = Math.max(1, Math.round((im.naturalHeight || 512) * k));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      logo.src = c.toDataURL('image/png');
      if (!logoSave()) { logo.src = ''; rej(new Error('The logo is too big to keep: use a smaller image')); return; }
      load(); res();
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not read ' + file.name)); };
    im.src = url;
  });
}
export function logoReset() { logo.src = ''; logoSave(); load(); }
load();
