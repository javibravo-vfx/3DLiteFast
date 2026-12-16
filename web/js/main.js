// 3D Lite Fast: visor de objetos 3D rápido, compañero de Photo Lite Fast y VFX Explorer, con el Lookdev de
// 3D Camera Pin adentro (js/lookdev.js). Sólo lee: nunca escribe los archivos que abre.
import * as THREE from 'three';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { TIFFLoader } from 'three/addons/loaders/TIFFLoader.js';
import { OrbitRig, attachNavigation, PROFILES, PROFILE_NAMES, PROFILE_HINTS } from './nav.js';
import { loadModel, entriesFromDrop, entryFromFile, entryBlob, extOf, MODEL_RE, TEX_RE } from './loaders.js';
import { desktop } from './desktop.js';
import { wsPatch, R3_VIEWS } from './color.js';
import { createLookdev, LK_DEF, LK_RESET, LK_HDRIS, LK_FILMS, LK_FIELDS, LK_STAGES, lkObjN, lkAllN, lkClone } from './lookdev.js';
import { enhanceNumbers, fpsMenu } from './numbers.js';
import { logo, logoSet, logoReset, logoFactory, logoSave, onLogo, logoIsDefault } from './logo.js';

export const VERSION = '0.6.5';
const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const fmtBytes = (b) => b > 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : (b / 1e3).toFixed(0) + ' KB';
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- preferencias (las del visor y las del Lookdev, juntas) ----------
const PREF_KEY = '3dlitefast.prefs2';
const VIEW_DEF = { mode: 'lit', grid: true, profile: 'maya', panel: true, lookdev: false, autoUpdate: true, updateChecked: 0, updateSkip: '', closed: {} };
// Remember (tilde del engranaje, apagado por defecto): con él la app guarda todo (HDRI, opciones, luces…) mientras se usa
// y al cerrar, y lo vuelve a abrir así; sin él cada vez arranca como la primera vez. Lo de la app (updates, carpeta de las
// capturas, 4K, NAV) se guarda siempre.
const REMEMBER_KEY = '3dlitefast.remember';
let remember = (() => { try { return localStorage.getItem(REMEMBER_KEY) === '1'; } catch { return false; } })();
const APP_KEYS = ['autoUpdate', 'updateChecked', 'updateSkip', 'hdri4k', 'snapDir', 'profile'];
const pickKeys = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
const savedAll = (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch { return {}; } })();
function freshPrefs(saved) {
  const P = Object.assign(lkClone(LK_DEF), VIEW_DEF, saved, { fields: Object.assign({}, LK_DEF.fields, saved.fields || {}) });
  if (!Array.isArray(P.lights)) P.lights = [];
  if (!R3_VIEWS.some(v => v[0] === P.view)) P.view = LK_DEF.view;
  if (P.hdri === 'user') P.hdri = 'studio';
  if (!P.blackBg) { P.bgMode = 'color'; P.bg = '#000000'; P.blackBg = true; }
  if (P.env === 'colors') P.env = 'phys';
  if (P.twoSide === undefined) P.twoSide = false;
  if (!(+P.texEv > -10)) P.texEv = 0;
  if (!(+P.ttSpeed > 0)) P.ttSpeed = 3;
  if (!(+P.ttLightSpeed > 0)) P.ttLightSpeed = 3;
  // la hora del Physical sky: si no hay, la de la altura del sol (de tarde)
  if (!(P.skyHour >= 5 && P.skyHour <= 21)) P.skyHour = Math.round((18 - Math.asin(Math.max(-1, Math.min(1, (+P.sunEl || 40) / 68))) * 12 / Math.PI) * 4) / 4;
  if (P.hdri4k === undefined) P.hdri4k = true;
  return P;
}
const P = freshPrefs(remember ? savedAll : pickKeys(savedAll, APP_KEYS));
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(remember ? P : pickKeys(P, APP_KEYS))); } catch { /* sin storage */ } };
addEventListener('beforeunload', () => savePrefs());

// ---------- renderer y escena ----------
const view = $('view'), frameEl = $('frame');
const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping; // el Viewer hace el tone mapping
frameEl.prepend(renderer.domElement);
const canvas = renderer.domElement;
canvas.tabIndex = 0; canvas.style.outline = 'none';
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
scene.add(camera);
const rig = new OrbitRig(camera);
rig.frame([0, 0.5, 0], 1.2, 1.6, camera.fov);

let needDraw = true;
const redraw = () => { needDraw = true; };

// grilla y caja de selección (no van al path tracer)
let grid = null;
const selBox = new THREE.Box3Helper(new THREE.Box3(), 0x7fd0f5); selBox.visible = false; scene.add(selBox);
function layoutGrid() {
  const b = M?.bounds, size = b && !b.isEmpty() ? b.getSize(new THREE.Vector3()) : new THREE.Vector3(1, 1, 1), c = b && !b.isEmpty() ? b.getCenter(new THREE.Vector3()) : new THREE.Vector3();
  const span = Math.max(size.x, size.z, size.y * 0.6, 1e-6);
  const step = Math.pow(10, Math.floor(Math.log10(span / 2)));
  const cells = Math.max(10, Math.ceil(span * 3 / step / 2) * 2);
  if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); }
  grid = new THREE.GridHelper(cells * step, cells, 0x4a4a4a, 0x2a2a2a);
  grid.material.transparent = true; grid.material.opacity = 0.7; grid.material.depthWrite = false;
  grid.position.set(c.x, b && !b.isEmpty() ? b.min.y : 0, c.z);
  scene.add(grid);
  applyGrid();
}
function applyGrid() { if (grid) grid.visible = P.grid && !P.lookdev && P.engine !== 'pt'; pills(); ld?.dirty(); redraw(); }

// ---------- el modelo ----------
let M = null; // { root, pivot, object, meshes, vertexNodes, abc, clips, info, mixer, upAuto, bounds, unit }
let clayMat = null, wireMat = null, uvMat = null;
const flatCache = new WeakMap();
let abcMaterialFactory = null;
const abcMatCache = new Map();
function uvChecker() {
  if (uvMat) return uvMat;
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
  const n = 8, s = 512 / n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    g.fillStyle = (x + y) % 2 ? '#2c2c34' : `hsl(${(x * n + y) * 360 / (n * n)},55%,62%)`; g.fillRect(x * s, y * s, s, s);
  }
  g.fillStyle = '#fff'; g.font = 'bold 22px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) g.fillText(String.fromCharCode(65 + x) + (n - y), x * s + s / 2, y * s + s / 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  uvMat = wsPatch(new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 }));
  return uvMat;
}
// Flat (unlit), como 3D Camera Pin: la textura o los colores por vértice tal cual, de los dos lados
let flatNone = null;
function flatOf(m) {
  if (!m) { if (!flatNone) { flatNone = wsPatch(new THREE.MeshBasicMaterial({ color: 0xbfbfbf, side: THREE.DoubleSide })); flatNone.userData.flatBase = flatNone.color.clone(); } return flatNone; }
  if (flatCache.has(m)) return flatCache.get(m);
  const f = wsPatch(new THREE.MeshBasicMaterial({
    map: m.map || null, color: m.map ? 0xffffff : (m.color ? m.color.clone() : 0xffffff), vertexColors: !!m.vertexColors,
    side: THREE.DoubleSide, transparent: !!m.transparent, opacity: m.opacity ?? 1, alphaTest: m.alphaTest || 0,
  }));
  f.userData.flatBase = f.color.clone();
  flatCache.set(m, f);
  return f;
}
function displayMaterial(mesh, mode) {
  const orig = mesh.userData.origMat;
  if (mode === 'lit' || mesh.isPoints) return orig;
  if (mode === 'flat') return Array.isArray(orig) ? orig.map(flatOf) : flatOf(orig);
  if (!clayMat) clayMat = wsPatch(new THREE.MeshStandardMaterial({ color: new THREE.Color('#8c8c8c'), roughness: 0.65, metalness: 0 }));
  if (!wireMat) wireMat = wsPatch(new THREE.MeshBasicMaterial({ color: 0x9fc9dc, wireframe: true }));
  let m = mode === 'clay' ? clayMat : mode === 'wire' ? wireMat : uvChecker();
  if (M?.vertexNodes?.has(mesh) && abcMaterialFactory) {
    if (!abcMatCache.has(mode)) abcMatCache.set(mode, wsPatch(abcMaterialFactory(m.clone())));
    m = abcMatCache.get(mode);
  }
  return Array.isArray(orig) ? orig.map(() => m) : m;
}
function applyMode() {
  if (M) for (const o of M.meshes) o.material = displayMaterial(o, P.mode);
  applySides();
  document.querySelectorAll('#shade button').forEach(b => b.classList.toggle('on', b.dataset.mode === P.mode));
  ld?.materialsChanged();
  redraw();
}

// ---------- 2-sided: las caras de atrás (adentro de los objetos) se ven sólo si está prendido ----------
function applySides() {
  if (!M) return;
  const side = P.twoSide ? THREE.DoubleSide : THREE.FrontSide, gain = P.pg ? Math.pow(2, +P.texEv || 0) : 1;
  for (const o of M.meshes) for (const m of [].concat(o.material || [])) {
    if (!m) continue;
    if (m.side !== side) { m.side = side; m.needsUpdate = true; }
    // Photogrammetry: la exposición de las texturas (los materiales Flat), sin tocar el fondo
    if (m.isMeshBasicMaterial && m.userData.flatBase) m.color.copy(m.userData.flatBase).multiplyScalar(gain);
  }
}
// ---------- objetos ocultos (H, o el ojo en Scene): aviso naranja abajo ----------
const hiddenSet = new Set();
function setHidden(o, hide) {
  o.visible = !hide; if (hide) hiddenSet.add(o); else hiddenSet.delete(o);
  treeRows.get(o)?.classList.toggle('hid', !!hide);
  if (hide && selected && (selected === o || o.getObjectById?.(selected.id))) select(null);
  hiddenUI(); ld.materialsChanged?.(); ld.dirty(); redraw();
}
function showAllHidden() { for (const o of [...hiddenSet]) setHidden(o, false); }
function hiddenUI() {
  for (const o of [...hiddenSet]) if (!M || o.visible) hiddenSet.delete(o);
  const n = hiddenSet.size, b = $('hidn');
  b.hidden = !n; b.textContent = `${n} hidden · show all`;
}

function clearModel() {
  hiddenSet.clear(); $('hidn').hidden = true;
  if (!M) return;
  M.abc?.dispose?.();
  M.mixer?.stopAllAction();
  scene.remove(M.root);
  M.root.traverse(o => {
    o.geometry?.dispose?.();
    for (const m of [].concat(o.userData.origMat || o.material || [])) { if (!m || m === clayMat || m === wireMat || m === uvMat) continue; for (const k in m) if (m[k]?.isTexture) m[k].dispose(); m.dispose?.(); }
  });
  M.dispose?.();
  abcMatCache.forEach(m => m.dispose()); abcMatCache.clear();
  M = null; select(null); setTimeline(null); ld.clear();
  document.body.classList.remove('has-model');
  $('still-top').disabled = true; $('snap-top').disabled = true;
}

function frameAll() {
  const b = selected ? new THREE.Box3().setFromObject(selected, true) : M?.bounds;
  if (!b || b.isEmpty()) return;
  const c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2;
  rig.frame([c.x, c.y, c.z], r, frameEl.clientWidth / Math.max(1, frameEl.clientHeight), camera.fov);
  if (P.lookdev && !ld.isFree()) ld.goFree();
  ld.moved(); redraw();
}

let loadSeq = 0;
async function openEntries(entries, label) {
  if (!entries.length) return;
  const models = entries.filter(e => MODEL_RE.test(e.name) || extOf(e.name) === 'zip');
  if (!models.length) {
    const chosen = entries.filter(e => e.primary !== false);
    // un HDRI solo: va al entorno
    if (chosen.length === 1 && /\.(exr|hdr)$/i.test(chosen[0].name)) { await loadUserHdri(await entryBlob(chosen[0])); return; }
    // sólo imágenes: texturas sobre el modelo abierto (sobre lo seleccionado, si hay algo seleccionado)
    const imgs = chosen.filter(e => TEX_RE.test(e.name));
    if (imgs.length) {
      if (!M) { toast('Open a model first, or drop the image together with it', true); return; }
      await applyImages(imgs, selected && selected !== M.object ? [selected] : null);
      return;
    }
    toast(entries.some(e => extOf(e.name) === 'mtl') ? 'A .mtl needs its OBJ: drop them together' : 'No 3D model in those files', true);
    return;
  }
  const seq = ++loadSeq;
  const t0 = performance.now();
  busy('Opening ' + (label || entries.find(e => e.primary)?.name || entries[0].name) + '…', 0);
  let r;
  try {
    r = await loadModel(entries, {
      onProgress: (p) => { if (seq === loadSeq) busy(null, p); },
      onPhase: (t) => { if (seq === loadSeq) busy(t + '…'); },
    });
  } catch (e) {
    if (seq !== loadSeq) return;
    console.error(e); busy(''); toast(e.message || String(e), true); return;
  }
  if (seq !== loadSeq) { r.dispose?.(); return; }
  // un modelo nuevo reemplaza al abierto sin tocar nada más: ni las opciones ni la cámara (F lo encuadra)
  const replacing = !!M;
  clearModel();
  const pivot = new THREE.Group(); pivot.add(r.object);
  const root = new THREE.Group(); root.add(pivot); scene.add(root);
  const meshes = [];
  let tris = 0, verts = 0;
  const mats = new Set();
  r.object.traverse(o => {
    if (!(o.isMesh || o.isPoints)) return;
    meshes.push(o);
    o.material = Array.isArray(o.material) ? o.material.map(wsPatch) : wsPatch(o.material);
    o.userData.origMat = o.material;
    [].concat(o.material).forEach(m => m && mats.add(m));
    const g = o.geometry, n = g.attributes.position?.count || 0;
    verts += n;
    if (o.isMesh) tris += (g.index ? g.index.count : n) / 3;
  });
  const vertexNodes = new Set((r.abc?.vertexEntries || []).map(e => e.node));
  if (r.abc) abcMaterialFactory = (await import('../vendor/alembic/three-alembic-webgl.js')).createVertexAnimationMaterial;
  M = {
    root, pivot, object: r.object, meshes, vertexNodes, abc: r.abc, clips: r.clips, dispose: r.dispose,
    info: { name: r.main.name, path: r.main.path, ext: r.ext, size: r.main.size, ms: performance.now() - t0, meshes: meshes.length, tris, verts, materials: mats.size, textures: r.textures, missing: r.missing },
  };
  r.manager.onLoad = () => { ld.materialsChanged(); redraw(); };
  r.manager.onProgress = redraw;
  ld.place();
  layoutGrid();
  if (!replacing && !P.lookdev) frameAll(); else { ld.camApply(); ld.moved(); }
  applyMode();
  buildTree(); hiddenUI();
  setTimeline(r);
  busy('');
  document.body.classList.add('has-model');
  $('still-top').disabled = false; $('snap-top').disabled = false;
  $('fname').textContent = r.main.name;
  const title = r.main.name + ' — 3D Lite Fast';
  document.title = title; desktop.setTitle(title);
  if (r.extraImages.length) {
    const hasTextures = M.meshes.some(o => [].concat(o.userData.origMat).some(m => m?.map));
    if (!hasTextures) {
      const stemOf = (n) => n.toLowerCase().replace(/\.[^.]+$/, '');
      await applyImages([r.extraImages.find(e => stemOf(e.name) === stemOf(r.main.name)) || r.extraImages[0]], null, true);
    } else toast('The model has its own textures: drop ' + r.extraImages.map(e => e.name).join(', ') + ' alone to put it on (on the selected object if one is selected)');
  } else if (r.missing.length) toast('Textures not found: ' + r.missing.slice(0, 4).join(', ') + (r.missing.length > 4 ? '…' : '') + ' (drop them with the model, or drop an image on it)', true);
  updateInfo(); hint();
  if (P.engine === 'pt') ld.ptRebuild();
  requestAnimationFrame(() => requestAnimationFrame(() => { if (M && M.info.name === r.main.name) { M.info.ms = performance.now() - t0; updateInfo(); } }));
}

// ---------- texturas soltadas sobre el modelo (como Apply image de 3D Camera Pin) ----------
async function loadTextureEntry(entry, flip) {
  const ext = extOf(entry.name), file = await entryBlob(entry);
  let tex, note = '';
  if (ext === 'tga' || ext === 'tif' || ext === 'tiff') {
    const url = URL.createObjectURL(file);
    try { tex = await (ext === 'tga' ? new TGALoader() : new TIFFLoader()).loadAsync(url); } finally { URL.revokeObjectURL(url); }
    tex.flipY = flip;
  } else {
    const max = renderer.capabilities.maxTextureSize, o = { imageOrientation: flip ? 'flipY' : 'from-image' };
    let bmp = await createImageBitmap(file, o);
    if (bmp.width > max || bmp.height > max) {
      const k = max / Math.max(bmp.width, bmp.height), w = Math.max(1, Math.floor(bmp.width * k)), h = Math.max(1, Math.floor(bmp.height * k));
      note = `${entry.name} is ${bmp.width} × ${bmp.height}; this GPU takes up to ${max}, so it was reduced to ${w} × ${h}.`;
      bmp.close(); bmp = await createImageBitmap(file, { ...o, resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
    }
    tex = new THREE.Texture(bmp); tex.flipY = false;
  }
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.name = entry.name; tex.needsUpdate = true;
  return { tex, note };
}
async function applyImages(images, targets, auto) {
  if (!M) return;
  const img = images[0];
  const flip = !['glb', 'gltf'].includes(M.info.ext);
  let r;
  try { r = await loadTextureEntry(img, flip); } catch (e) { console.error(e); toast('Could not read ' + img.name + ' as an image', true); return; }
  const meshes = (targets ? targets.flatMap(t => { const a = []; t.traverse(o => { if (M.meshes.includes(o)) a.push(o); }); return a; }) : M.meshes).filter(o => o.isMesh);
  if (!meshes.length) { toast('Nothing to put the texture on (a point cloud?)', true); return; }
  const done = new Map();
  const withMap = (m) => {
    if (!m || !m.isMeshStandardMaterial) return m;
    if (!done.has(m)) {
      const n = targets ? m.clone() : m;
      if (targets) { n.userData = {}; wsPatch(n); }
      else if (n.map && n.map !== r.tex) n.map.dispose();
      n.map = r.tex; n.color.setHex(0xffffff); n.vertexColors = false; n.needsUpdate = true;
      done.set(m, n);
    }
    return done.get(m);
  };
  for (const o of meshes) { const om = o.userData.origMat; o.userData.origMat = Array.isArray(om) ? om.map(withMap) : withMap(om); }
  M.info.applied = [...new Set([...(targets ? M.info.applied || [] : []), img.name])];
  M.info.materials = new Set(M.meshes.flatMap(o => [].concat(o.userData.origMat))).size;
  if (P.mode !== 'lit' && P.mode !== 'flat') { P.mode = 'lit'; savePrefs(); }
  applyMode(); updateInfo();
  const where = targets ? (targets.length === 1 ? targets[0].name || 'the selection' : targets.length + ' objects') : 'the model';
  toast((auto ? 'Texture: ' : 'Texture on ' + where + ': ') + img.name + (images.length > 1 ? ` (${images.length - 1} more image${images.length > 2 ? 's' : ''} not used)` : '') + (r.note ? ' · ' + r.note : ''), !!r.note);
}

// ---------- selección y árbol ----------
let selected = null;
const ray = new THREE.Raycaster();
function pick(e) {
  if (!M) return;
  const rc = canvas.getBoundingClientRect();
  const p = new THREE.Vector2(((e.clientX - rc.left) / rc.width) * 2 - 1, -((e.clientY - rc.top) / rc.height) * 2 + 1);
  ray.setFromCamera(p, camera);
  ray.params.Points.threshold = (M.bounds?.getSize(new THREE.Vector3()).length() || 1) * 0.003;
  const hit = ray.intersectObjects(M.meshes.filter(m => m.visible && !m.isSkinnedMesh && !M.vertexNodes.has(m)), false)[0];
  select(hit ? hit.object : null, true);
}
function select(obj, fromView) {
  selected = obj;
  if (obj) { selBox.box.setFromObject(obj, true); selBox.visible = !P.lookdev; } else selBox.visible = false;
  document.querySelectorAll('#tree .row2.sel').forEach(r => r.classList.remove('sel'));
  if (obj) {
    revealInTree(obj);
    const row = treeRows.get(obj);
    if (row) { row.classList.add('sel'); if (fromView) row.scrollIntoView({ block: 'nearest' }); }
  }
  updateInfo(); ld?.dirty();
}
const treeRows = new Map();
function nodeKind(o) {
  if (o.isSkinnedMesh) return 'skin'; if (o.isMesh) return 'mesh'; if (o.isPoints) return 'pts'; if (o.isBone) return 'bone';
  if (o.isCamera) return 'cam'; if (o.isLight) return 'light'; return 'grp';
}
const KIND_ICON = { mesh: '▲', skin: '◭', pts: '⁘', bone: '╱', cam: '◫', light: '✶', grp: '▢' };
function buildTree() {
  const tree = $('tree'); tree.textContent = ''; treeRows.clear();
  if (!M) { $('scene-st').textContent = 'none'; return; }
  $('scene-st').textContent = `${fmt(M.info.meshes)} meshes`;
  let count = 0;
  const make = (o, depth, parentEl) => {
    if (count > 20000) return;
    count++;
    const kids = o.children.filter(c => !c.isBone || depth < 2);
    const row = document.createElement('div'); row.className = 'row2'; row.style.paddingLeft = (6 + depth * 14) + 'px';
    const tw = document.createElement('span'); tw.className = 'tw'; tw.textContent = kids.length ? '▸' : '';
    const ic = document.createElement('span'); ic.className = 'ic k-' + nodeKind(o); ic.textContent = KIND_ICON[nodeKind(o)];
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = o.name || (o.isMesh ? 'mesh' : o.type);
    const eye = document.createElement('span'); eye.className = 'eye'; eye.textContent = '●'; eye.title = 'Show / hide';
    row.append(tw, ic, nm, eye);
    parentEl.append(row);
    treeRows.set(o, row);
    const box = document.createElement('div'); box.hidden = true; parentEl.append(box);
    let built = false;
    const expand = (open) => {
      if (!kids.length) return;
      if (open && !built) { kids.forEach(c => make(c, depth + 1, box)); built = true; }
      box.hidden = !open; tw.textContent = open ? '▾' : '▸';
    };
    row._expand = expand;
    tw.onclick = (e) => { e.stopPropagation(); expand(box.hidden); };
    row.onclick = () => select(o === M.object && !o.isMesh ? null : o);
    row.ondblclick = () => { select(o); frameAll(); };
    eye.onclick = (e) => { e.stopPropagation(); setHidden(o, o.visible); };
    if (depth < 1 || (kids.length === 1 && depth < 4)) expand(true);
  };
  make(M.object, 0, tree);
}
function revealInTree(obj) {
  const chain = []; for (let o = obj.parent; o && o !== M?.pivot; o = o.parent) chain.unshift(o);
  for (const o of chain) treeRows.get(o)?._expand?.(true);
}

// ---------- info ----------
const dimsOf = (s) => [s.x, s.y, s.z].map(v => +v.toPrecision(4)).join(' × ') + ' m';
function updateInfo() {
  const el = $('info');
  if (!M) { el.innerHTML = '<p class="note">No model yet.</p>'; $('stats').textContent = ''; return; }
  const i = M.info, b = M.bounds, s = b && !b.isEmpty() ? b.getSize(new THREE.Vector3()) : null;
  const unit = ({ 1: 'm', 0.01: 'cm', 0.001: 'mm', 0.0254: 'in' })[M.unit] || M.unit;
  const rows = [
    ['File', i.name], ['Format', i.ext.toUpperCase()], ['Size', fmtBytes(i.size)], ['Opened in', (i.ms / 1000).toFixed(2) + ' s'],
    ['Meshes', fmt(i.meshes)], ['Triangles', fmt(i.tris)], ['Vertices', fmt(i.verts)], ['Materials', fmt(i.materials)],
    ['Dimensions', s ? dimsOf(s) : '–'], ['File units', unit + (P.units === 'auto' ? ' (auto)' : '')], ['Up axis', (M.upUsed || 'y').toUpperCase() + (P.up === 'auto' ? ' (auto)' : '')],
  ];
  if (i.textures.length) rows.push(['Textures', i.textures.join(', ')]);
  if (i.applied?.length) rows.push(['Applied', i.applied.join(', ')]);
  if (i.missing.length) rows.push(['Missing', i.missing.join(', '), 'bad']);
  if (selected && selected !== M.object) {
    const g = selected.geometry, n = g?.attributes.position?.count || 0;
    rows.push(['']);
    rows.push(['Selected', selected.name || selected.type]);
    if (g) rows.push(['Tris / verts', fmt(selected.isMesh ? (g.index ? g.index.count : n) / 3 : 0) + ' / ' + fmt(n)]);
    const ms = [].concat(selected.userData.origMat || []).filter(Boolean);
    if (ms.length) rows.push(['Material', ms.map(m => m.name || m.type).join(', ')]);
    rows.push(['Dimensions', dimsOf(new THREE.Box3().setFromObject(selected, true).getSize(new THREE.Vector3()))]);
  }
  el.innerHTML = rows.map(([k, v, c]) => k === '' ? '<div class="hr"></div>' : `<div class="kv ${c || ''}"><span>${k}</span><b title="${esc(v)}">${esc(v)}</b></div>`).join('');
  $('stats').textContent = `${fmt(i.tris)} tris · ${fmt(i.meshes)} meshes · ${(i.ms / 1000).toFixed(2)} s`;
}

// ---------- timeline de la animación del archivo (Alembic, FBX / glTF) ----------
let T = null;
function setTimeline(r) {
  T = null;
  if (r && r.abc) {
    const a = r.abc; a.loop = true;
    T = { start: a.startTime, duration: a.endTime - a.startTime, fps: a.fileFps || 24, playing: false,
      get: () => a.time, set: (t) => { a.time = t; }, play: (p) => { p ? a.play() : a.pause(); }, step: (dt) => a.update(dt) };
  } else if (r && r.clips && r.clips.length) {
    const mixer = new THREE.AnimationMixer(r.object);
    const clip = r.clips.reduce((a, b) => (b.duration > a.duration ? b : a));
    mixer.clipAction(clip).play();
    let fps = 24;
    const tr = clip.tracks.find(t => t.times.length > 2);
    if (tr) { const dt = tr.times[1] - tr.times[0]; if (dt > 0) { const f = 1 / dt; fps = [24, 25, 30, 48, 50, 60].find(x => Math.abs(x - f) < 0.6) || Math.round(f); } }
    let time = 0;
    T = { start: 0, duration: clip.duration, fps, playing: false, clipName: clip.name,
      get: () => time, set: (t) => { time = t; mixer.setTime(t); }, play: () => {}, step: (dt) => { time = (time + dt) % Math.max(clip.duration, 1e-6); mixer.setTime(time); } };
    M.mixer = mixer; T.set(0);
  }
  barsUI();
  if (!T) return;
  const frames = Math.max(1, Math.round(T.duration * T.fps));
  const sl = $('tl-slider'); sl.min = 0; sl.max = frames; sl.step = 1; sl.value = 0;
  $('tl-fps').textContent = T.fps + ' fps';
  $('tl-range').textContent = `${frames + 1} frames` + (T.clipName ? ` · ${T.clipName}` : '');
  setPlaying(false); updateTimelineUI();
}
function barsUI() {
  $('timeline').hidden = !T || P.lookdev;
  $('turnbar').hidden = !P.lookdev;
}
function setPlaying(p) {
  if (!T) return;
  T.playing = p; T.play(p);
  $('tl-play').textContent = p ? '❚❚' : '▶'; $('tl-play').classList.toggle('on', p);
  redraw();
}
function seekFrame(f) {
  if (!T) return;
  const frames = Math.round(T.duration * T.fps);
  f = Math.max(0, Math.min(frames, f));
  T.set(T.start + f / T.fps);
  updateTimelineUI(); ld.dirty();
}
function updateTimelineUI() {
  if (!T) return;
  const f = Math.round((T.get() - T.start) * T.fps);
  $('tl-slider').value = f; $('tl-frame').textContent = String(f + 1).padStart(3, '0');
}
const animating = () => !!(T && T.playing) || !!M?.abc?.isBuilding;

// ---------- el Lookdev ----------
const ld = createLookdev({
  renderer, scene, camera, rig, P, save: savePrefs, toast,
  el: { box: view, frame: frameEl, canvas, burn: $('burncv'), ov: $('ov'), mpop: $('mpop'), md: $('md'), pxa: $('pxa'), pxt: $('px-t'), pxn: $('px-n'), prog: $('prog'), progT: $('prog-t'), progB: $('prog-b') },
  model: () => M, isLookdev: () => P.lookdev, viewOverride: () => null,
  redraw, animating, helpers: () => [grid, selBox].filter(Boolean), busy: (t) => busy(t || ''),
  onStatus: (t) => { $('lk-st').textContent = t; statusLine = t; },
  onFrame: (f) => turnUI(f), onFree: (free) => { $('back').hidden = !free; $('useview').hidden = !free; frameEl.classList.toggle('free', !!free); hint(); },
  onLights: () => lightsUI(), onPlay: (p) => { $('p-play').textContent = p ? '❚❚' : '▶'; $('p-play').classList.toggle('on', p); },
  onGpu: () => { const s = ld.ptState(); $('gpux').disabled = !s.tracer && !s.built; },
  onEnv: () => { $('env-st').textContent = ld.envName(); },
  saveFile: desktop.available ? (blob, name) => desktop.saveFile(blob, name) : null,
  saveAuto: desktop.available ? (blob, name) => desktop.saveAuto(blob, name, P.snapDir || '') : null,
  // el HDRI de 4K: en la app, de la caché (lo baja la primera vez); en el navegador, directo de Poly Haven
  hdri4k: (slug, size) => {
    if (!P.hdri4k) return Promise.resolve(null);
    if (!desktop.available) return Promise.resolve(`https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/4k/${slug}_4k.hdr`);
    let shown = -1;
    return desktop.hdri4k(slug, size, (got, n) => { const p = Math.floor(got / n * 10) * 10; if (p !== shown) { shown = p; toast(`Downloading the 4K HDRI… ${p}%`); } });
  },
});
let statusLine = '';

// ---------- loop ----------
const clock = new THREE.Timer();
let lastTL = 0;
new ResizeObserver(() => ld.fit()).observe(view);
function tick() {
  requestAnimationFrame(tick);
  clock.update(); const dt = clock.getDelta();
  if (T && T.playing && !P.lookdev) {
    T.step(Math.min(dt, 0.1));
    if (performance.now() - lastTL > 60) { lastTL = performance.now(); updateTimelineUI(); }
    if (selected) selBox.box.setFromObject(selected, true);
    needDraw = true;
  }
  if (animating() || ld.playing()) needDraw = true;
  if (!needDraw) return;
  needDraw = false;
  if (ld.draw()) needDraw = true;
}

// ---------- UI general ----------
function busy(text, progress) {
  const b = $('busy');
  if (text === '') { b.hidden = true; return; }
  b.hidden = false;
  if (text) $('busy-t').textContent = text;
  if (progress != null) $('busy-bar').style.width = (progress * 100).toFixed(1) + '%';
}
let toastTimer = 0;
function toast(msg, bad) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.className = 'toast', bad ? 5000 : 2400);
}
const HINTS = {
  nav: () => PROFILE_HINTS[P.profile] + ' · RMB + WASD fly · ' + (P.lookdev ? 'F: back to the turntable camera' : 'F frame'),
  measure: () => 'Measure: click two points on the model · Esc clears',
  light: () => P.lmode === 'move' ? `Gizmo (${{ local: 'Local', world: 'World', screen: 'Screen' }[P.lspace || 'local']}): drag an arrow to move the light along it, the square to move it on the screen (Shift: fine) · click a light to pick it` : P.lmode === 'orb' ? 'Move: drag to turn the selected light around the model · Shift + drag: distance' : 'Light: click on the model where the highlight should be (Shift: a new light) · drag a light on the view to move it',
  pixel: () => 'Pixel analyzer: hover to read a pixel · drag a box for its average, min and max · Esc clears',
};
let curTool = 'nav';
function hint() { $('hint').textContent = M ? HINTS[curTool]() : ''; }
function setTool(t) {
  curTool = ld.tool(t);
  for (const [id, k] of [['t-nav', 'nav'], ['t-meas', 'measure'], ['t-light', 'light'], ['t-pix', 'pixel']]) $(id).classList.toggle('on', curTool === k);
  $('fly').hidden = curTool !== 'light';
  hint();
}

// ---------- secciones del panel ----------
const sec = (id, title, body, extra = '') => `<section class="sec ${extra}" id="s-${id}"><h2>${title}<span class="st" id="${id}-st"></span></h2><div class="body">${body}</div></section>`;
const num = (id, step, min, max, unit = '') => `<input id="${id}" type="number" step="${step}" min="${min}" max="${max}"${unit ? ` data-unit="${unit}"` : ''}>`;
const opt = (list) => list.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
const resetBtn = (part) => `<div class="row r"><button class="btn sm" data-reset="${part}">Reset section</button></div>`;
function buildPanel() {
  $('secs').innerHTML = [
    sec('scene', 'Scene', '<div class="tree" id="tree"></div>'),
    sec('info', 'Info', '<div class="info" id="info"></div><div class="row r"><button id="apply-tex" class="btn sm" title="Put an image on the model, or on the selected object (or drop the image on the view)">Apply texture…</button><button id="remove" class="btn sm" title="Remove the model from the view">Remove</button></div>'),
    sec('model', 'Model', `
      <div class="row"><label for="up">Up axis</label><select id="up">${opt([['auto', 'Auto (from the file)'], ['y', 'Y up'], ['z', 'Z up'], ['-z', '−Z up'], ['x', 'X up']])}</select></div>
      <div class="row" title="Turns the model around its up axis, e.g. to start the turntable at a particular angle"><label for="yaw">Rotate (°)</label>${num('yaw', 1, -360, 360)}</div>
      <div class="row"><label for="units">File units</label><select id="units">${opt([['auto', 'Auto (by size)'], ['1', 'Meters'], ['0.01', 'Centimeters'], ['0.001', 'Millimeters'], ['0.0254', 'Inches']])}</select></div>
      <div class="row"><label for="ground" title="Centred on the floor; off: where it is in the file">On the ground, centred</label><input id="ground" type="checkbox"></div>
      <div class="row" title="Moves the model off the centre, in meters (in Lookdev the camera keeps looking at the centre)"><span>Offset (m)</span><span class="off3">${num('offx', 0.01, -1000, 1000)}${num('offy', 0.01, -1000, 1000)}${num('offz', 0.01, -1000, 1000)}</span></div>
      <div class="row"><label for="shadow">Shadow catcher</label><input id="shadow" type="checkbox"></div>
      <p class="note">The shadow catcher is a contact shadow in Raster (plus the shadows of the lights), and in Path trace an 18% grey floor with the real shadows.</p>
      ${resetBtn('model')}`),
    sec('env', 'Environment', `
      <div class="row"><span>Source</span><div class="seg" id="envseg"><button data-env="hdri" title="An HDRI: the library or one of yours">HDRI</button><button data-env="phys" title="A physical sky (Preetham) with its sun">Physical sky</button></div></div>
      <div id="env-hdri">
        <div class="row"><label for="hdri">HDRI</label><select id="hdri">${opt(LK_HDRIS)}<option value="user" disabled>Your HDRI</option></select></div>
        <div class="row"><span>Your HDRI</span><span><button class="btn sm" id="hdr-load">Load .hdr / .exr</button></span></div>
        <div class="row" title="Most HDRIs are linear sRGB (Rec.709 primaries); ACEScg ones are converted"><label for="cs">Color space</label><select id="cs">${opt([['lin', 'Linear sRGB (Rec.709)'], ['acescg', 'ACEScg (AP1)']])}</select></div>
        <div class="row"><label for="int">Intensity</label>${num('int', 0.05, 0, 20)}</div>
      </div>
      <div id="env-sky">
        <div class="row"><label for="skyint">Sky light</label>${num('skyint', 0.05, 0, 20)}</div>
        <div id="env-phys">
          <div class="row"><label for="sunaz">Sun direction</label>${num('sunaz', 1, -360, 360, '°')}</div>
          <div class="row"><label for="sunel">Sun height</label>${num('sunel', 0.5, -10, 90, '°')}</div>
          <div class="row"><label for="sunint">Sun intensity</label>${num('sunint', 0.1, 0, 20)}</div>
          <div class="row" title="Haze: 2 very clear, 3 clear, 6 to 10 hazy"><label for="skyt">Turbidity</label>${num('skyt', 0.1, 1.7, 10)}</div>
          <div class="row"><label for="skyalb">Ground albedo</label>${num('skyalb', 0.01, 0, 1)}</div>
        </div>
      </div>
      <div class="row"><label for="rot">Rotation</label>${num('rot', 1, -360, 360, '°')}</div>
      <div class="row"><label for="bgmode">Background</label><select id="bgmode">${opt([['gradient', 'Gradient'], ['hdri', 'The HDRI / sky'], ['color', 'Color']])}</select></div>
      <div class="row" id="bgc-row"><label for="bgc">Background color</label><input id="bgc" type="color"></div>
      <div class="row"><label for="blur" title="Blur of the environment behind the model (Raster)">Blur</label>${num('blur', 0.05, 0, 1)}</div>
      <div class="row"><label for="ev">Exposure</label>${num('ev', 0.1, -10, 10, 'EV')}</div>
      <div class="row" title="Gamma of the Viewer, on what goes to the screen (1: none)"><label for="gm">Gamma</label>${num('gm', 0.01, 0.2, 3)}</div>
      <p class="note">Raster lights in ACEScg and Path trace in linear Rec.709; the Viewer takes it to the screen. HDRIs: <a href="https://polyhaven.com/hdris" target="_blank" rel="noopener">Poly Haven</a> (CC0). The app has them small for the light; the first time you pick one it downloads the 4K original for the background and keeps it (gear menu: 4K HDRIs).</p>
      ${resetBtn('env')}`),
    sec('lights', 'Lights', `
      <div class="llist" id="llist"></div>
      <div id="lprops" hidden>
        <div class="row"><label for="l-type">Type</label><select id="l-type">${opt([['area', 'Area'], ['spot', 'Spot'], ['point', 'Point'], ['dir', 'Directional']])}</select></div>
        <div class="row"><label for="l-col">Color</label><input id="l-col" type="color"></div>
        <div class="row" title="How much it lights the centre of the model, whatever its distance or size"><label for="l-int">Intensity</label>${num('l-int', 0.05, 0, 1000)}</div>
        <div class="row"><label for="l-ev">Exposure</label>${num('l-ev', 0.1, -10, 10, 'EV')}</div>
        <div class="row"><label for="l-az">Direction</label>${num('l-az', 1, -360, 360, '°')}</div>
        <div class="row"><label for="l-el">Height</label>${num('l-el', 0.5, -90, 90, '°')}</div>
        <div class="row" id="l-dist-r"><label for="l-dist">Distance</label>${num('l-dist', 0.01, 0.01, 1000, 'm')}</div>
        <div class="row" id="l-size-r" title="Bigger is softer"><label for="l-size">Size</label>${num('l-size', 0.01, 0, 100, 'm')}</div>
        <div class="row" id="l-ang-r"><label for="l-ang">Cone</label>${num('l-ang', 1, 1, 170, '°')}</div>
        <div class="row" id="l-pen-r"><label for="l-pen">Penumbra</label>${num('l-pen', 0.01, 0, 1)}</div>
        <div class="row" id="l-sh-r"><label for="l-sh">Shadows (Raster)</label><input id="l-sh" type="checkbox"></div>
      </div>
      <p class="note">The Light tool (L, on the left) adds them and places them: by highlight (click on the model where the highlight should be) or Move (drag to turn it around the model; Shift: distance). In Lookdev they turn with the light of the turntable, like the HDRI.</p>
      ${resetBtn('lights')}`),
    sec('pt', 'Path trace', `
      <div class="row"><label for="spp">Samples</label>${num('spp', 1, 1, 100000)}</div>
      <div class="row"><label for="bounces">Bounces</label>${num('bounces', 1, 1, 30)}</div>
      <div class="row"><label for="dn">Denoise</label><input id="dn" type="checkbox"></div>
      <div class="row"><label for="aa" title="Max quality and stills in Raster: renders averaged with the camera moved less than a pixel">Raster quality</label><select id="aa">${opt([['1', 'Interactive · 1'], ['8', 'Max quality · 8'], ['16', 'Max quality · 16'], ['32', 'Max quality · 32']])}</select></div>
      ${resetBtn('pt')}`),
    sec('refs', 'References', `
      <div class="row"><label for="chrome">Chrome ball</label><input id="chrome" type="checkbox"></div>
      <div class="row"><label for="grey">18% grey ball</label><input id="grey" type="checkbox"></div>
      <div class="row"><label for="chart">ColorChecker</label><input id="chart" type="checkbox"></div>
      <p class="note">The balls and the chart stay in the lower right corner of the frame.</p>
      ${resetBtn('refs')}`, 'lk-only'),
    sec('turn', 'Turntable &amp; camera', `
      <p class="note"><span id="turn-len"></span> <span id="turn-fps"></span></p>
      <div class="row" title="Degrees per frame of the camera around the model: 3 is a turn in 120 frames"><label for="tts">Camera speed</label>${num('tts', 0.1, 0.1, 90, '°/fr')}</div>
      <div class="row" title="Degrees per frame of the light alone, after the camera turn: 3 is a turn in 120 frames"><label for="ttls">Light speed</label>${num('ttls', 0.1, 0.1, 90, '°/fr')}</div>
      <div class="row"><label for="dir">Direction</label><select id="dir">${opt([['ccw', 'Counter-clockwise'], ['cw', 'Clockwise']])}</select></div>
      <div class="row"><label for="lens">Lens</label>${num('lens', 1, 4, 600, 'mm')}</div>
      <div class="row"><label for="filmp">Film back</label><select id="filmp">${opt(LK_FILMS.map(([w, n]) => [String(w), n]))}<option value="custom">Custom</option></select></div>
      <div class="row"><label for="film">Film width</label>${num('film', 0.01, 4, 80, 'mm')}</div>
      <div class="row"><label for="elev">Camera height</label>${num('elev', 0.5, -30, 80, '°')}</div>
      <div class="row"><label for="fill">Zoom</label>${num('fill', 0.01, 0.1, 10)}</div>
      <div class="row" title="Where the camera (with the light and the environment) is when the model stands still, frame 1 of the turntable"><label for="tts0">Start angle</label>${num('tts0', 1, -360, 360, '°')}</div>
      <div class="row" title="Where the camera looks: up (+) or down (−) from the centre of the model, in meters"><label for="tgty">Target up / down</label>${num('tgty', 0.01, -1000, 1000, 'm')}</div>
      <div class="row" title="Where the camera looks: right (+) or left (−) of the centre of the model, as the camera sees it, in meters"><label for="tgtx">Target left / right</label>${num('tgtx', 0.01, -1000, 1000, 'm')}</div>
      ${resetBtn('turn')}`, 'lk-only'),
    sec('burn', 'Burn-in', `
      <div class="row"><label for="burn">Preview on the view</label><input id="burn" type="checkbox"></div>
      <div class="row"><label for="project">Project</label><input id="project" type="text" maxlength="60" placeholder="Project"></div>
      <div class="row"><label for="artist">Artist</label><input id="artist" type="text" maxlength="60" placeholder="Name"></div>
      <div class="row" title="The stage on the top right of the burn-in, or type your own"><label for="stage">Stage</label><select id="stage">${opt(LK_STAGES.map(s => [s, s]))}<option value="custom">Custom…</option></select></div>
      <div class="row" id="stage-c-r" hidden><label for="stage-c">Your stage</label><input id="stage-c" type="text" maxlength="24" placeholder="e.g. TECH CHECK"></div>
      <div class="fields" id="fields">${LK_FIELDS.map(([k, n]) => `<label><input type="checkbox" data-k="${k}"> ${n}</label>`).join('')}</div>
      <div class="row"><label for="bars">Info bars</label>${num('bars', 0.05, 0, 1)}</div>
      <div class="row"><label for="text">Text size</label><select id="text">${opt([['small', 'Small'], ['large', 'Large']])}</select></div>
      <div class="row"><label for="font">Font</label><select id="font">${opt([['monitor', 'Monitor'], ['mono', 'Mono']])}</select></div>
      <div class="row"><label for="align">Info align</label><select id="align">${opt([['left', 'Left'], ['center', 'Center'], ['right', 'Right']])}</select></div>
      <div class="row"><label for="talign">Title align</label><select id="talign">${opt([['left', 'Left'], ['center', 'Center']])}</select></div>
      ${resetBtn('burn')}`, 'lk-only'),
    sec('pb', 'Playblast', `
      <div class="row"><label for="pbsize">Size</label><select id="pbsize">${opt([['1080', '1080p (1920 × 1080)'], ['2160', 'UHD (3840 × 2160)'], ['720', '720p (1280 × 720)']])}</select></div>
      <div class="row"><label for="pbq">Path trace quality</label><select id="pbq">${opt([['draft', 'Draft · 16 / 3'], ['preview', 'Preview · 64 / 4'], ['good', 'Good · 256 / 6'], ['final', 'Final · 1024 / 8'], ['tab', 'As in Path trace']])}</select></div>
      <div class="row"><label for="start">First frame</label><input id="start" type="number" step="1" min="0" max="999999" data-noscrub="1"></div>
      <div class="row"><label for="logo-on">Logo</label><input id="logo-on" type="checkbox"></div>
      <div class="row"><span class="logo-pv" id="logo-pv"></span><span><button class="btn sm" id="logo-load">Your logo…</button> <button class="btn sm" id="logo-x" title="Back to the 3D Lite Fast icon">Default</button></span></div>
      <div class="row"><label for="logo-c">Circle mask</label><input id="logo-c" type="checkbox"></div>
      <div class="row"><label for="logo-p">Position</label><select id="logo-p">${opt([['left', 'Left'], ['center', 'Centre'], ['right', 'Right']])}</select></div>
      <div class="row"><label for="logo-s">Logo size</label>${num('logo-s', 0.5, 2, 30, '%')}</div>
      <p class="note">All the frames of the turntable (its length comes from the speeds), from the turntable camera, with the engine of the view and the burn-in. Still PNG saves the frame on the view, with the same size and quality.</p>
      <div class="row r"><button class="btn sm" id="still2">Still PNG</button><button class="btn primary sm" id="pb2">Playblast</button></div>
      ${resetBtn('pb')}`, 'lk-only'),
  ].join('');
  document.querySelectorAll('.sec > h2').forEach(h => h.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    const s = h.parentElement; s.classList.toggle('closed'); P.closed[s.id] = s.classList.contains('closed'); savePrefs();
  }));
  const closedDef = { 's-pt': true, 's-burn': true, 's-pb': true, 's-lights': true, 's-model': true };
  document.querySelectorAll('.sec').forEach(s => s.classList.toggle('closed', P.closed[s.id] ?? !!closedDef[s.id]));
  enhanceNumbers(document);
  fpsMenu($('p-fps'));
}

// ---------- lo que muestra cada control ----------
function setVal(id, v) { const e = $(id); if (!e || document.activeElement === e || e.parentNode?.classList?.contains('scrubbing')) return; if (e.type === 'checkbox') e.checked = !!v; else e.value = v; }
function syncUI() {
  for (const [id, k] of [['int', 'int'], ['skyint', 'skyInt'], ['sunaz', 'sunAz'], ['sunel', 'sunEl'], ['sunint', 'sunInt'], ['skyt', 'skyT'], ['skyalb', 'skyAlb'], ['rot', 'rot'], ['blur', 'blur'], ['ev', 'ev'],
    ['spp', 'spp'], ['bounces', 'bounces'], ['lens', 'lens'], ['film', 'film'], ['elev', 'elev'], ['fill', 'fill'], ['v-lens', 'lens'], ['v-film', 'film'], ['v-tts', 'ttSpeed'], ['v-tgty', 'tgtY'], ['v-tts0', 'ttStart'], ['tts0', 'ttStart'], ['tgty', 'tgtY'], ['tgtx', 'tgtX'], ['tts', 'ttSpeed'], ['ttls', 'ttLightSpeed'], ['v-elev', 'elev'], ['v-fill', 'fill'],
    ['bars', 'bars'], ['start', 'start'], ['offx', 'offX'], ['offy', 'offY'], ['offz', 'offZ'], ['project', 'project'], ['artist', 'artist']]) setVal(id, P[k]);
  for (const [id, k] of [['up', 'up'], ['yaw', 'yaw'], ['units', 'units'], ['cs', 'cs'], ['bgmode', 'bgMode'], ['dir', 'dir'], ['text', 'text'], ['font', 'font'], ['align', 'align'], ['talign', 'talign'], ['pbsize', 'pbSize'], ['pbq', 'pbQ'], ['viewxf', 'view'], ['nav', 'profile']]) setVal(id, String(P[k]));
  for (const [id, k] of [['ground', 'ground'], ['shadow', 'shadow'], ['dn', 'dn'], ['chrome', 'chrome'], ['grey', 'grey'], ['chart', 'chart'], ['burn', 'burn'], ['logo-on', 'logo']]) setVal(id, P[k]);
  setVal('aa', String(P.aa)); setVal('bgc', P.bg);
  const hv = P.hdri === 'user' && !ld.L.userHdri ? 'studio' : P.hdri; setVal('hdri', hv); setVal('hdri-q', P.env === 'phys' ? 'phys' : P.env === 'hdri' ? hv : '');
  setVal('filmp', LK_FILMS.some(f => f[0] === +P.film) ? String(+P.film) : 'custom');
  document.querySelectorAll('#envseg button').forEach(b => b.classList.toggle('on', b.dataset.env === P.env));
  $('env-hdri').hidden = P.env !== 'hdri'; $('env-sky').hidden = P.env === 'hdri'; $('env-phys').hidden = P.env !== 'phys';
  $('bgc-row').hidden = P.bgMode !== 'color';
  document.querySelectorAll('#fields input').forEach(i => { i.checked = !!P.fields[i.dataset.k]; });
  $('e-raster').classList.toggle('on', P.engine === 'raster'); $('e-pt').classList.toggle('on', P.engine === 'pt');
  setVal('gm-r', P.gamma); $('gm-n').textContent = (+P.gamma || 1).toFixed(2); setVal('gm', P.gamma);
  setVal('ev-r', P.ev); $('ev-n').textContent = (P.ev >= 0 ? '+' : '') + (+P.ev).toFixed(1);
  $('pt-st').textContent = P.engine === 'pt' ? 'on' : 'off';
  document.body.classList.toggle('lookdev', !!P.lookdev);
  pills();
  $('lm-hl').classList.toggle('on', P.lmode !== 'orb' && P.lmode !== 'move'); $('lm-orb').classList.toggle('on', P.lmode === 'orb'); $('lm-move').classList.toggle('on', P.lmode === 'move');
  $('lspace').hidden = P.lmode !== 'move'; for (const b of $('lspace').children) b.classList.toggle('on', b.dataset.sp === (P.lspace || 'local'));
  setVal('p-fps', +(+P.fps).toFixed(3));
  const dur = +(lkAllN(P) / (+P.fps || 24)).toFixed(2);
  $('p-dur').textContent = `${dur} s`; $('turn-fps').textContent = `${+(+P.fps).toFixed(3)} fps, ${dur} s.`;
  $('env-st').textContent = ld.envName();
  $('model-st').textContent = M ? `${M.unit === 1 ? 'm' : ({ 0.01: 'cm', 0.001: 'mm', 0.0254: 'in' })[M.unit] || ''} · ${(M.upUsed || 'y').toUpperCase()} up` : '';
  logoUI(); lightsUI(); turnUI(ld.frame());
  $('timeline').hidden = !T || P.lookdev; $('turnbar').hidden = !P.lookdev;
}
// las pastillas de arriba de la vista y el menú: lo mismo que el panel, prendido o apagado
const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
function pills() {
  const pr = (id, on) => { const e = $(id); if (e) e.setAttribute('aria-pressed', String(!!on)); };
  pr('turntable', P.lookdev); pr('photogram', !!P.pg); pr('c-2side', P.twoSide);
  setVal('bg-q', P.bgMode); $('bg-c').hidden = P.bgMode !== 'color'; setVal('bg-c', P.bg);
  $('tod').hidden = P.env !== 'phys'; setVal('tod-r', P.skyHour); $('tod-n').textContent = hhmm(P.skyHour);
  $('texev').hidden = !P.pg; setVal('tex-r', P.texEv); $('tex-n').textContent = (P.texEv >= 0 ? '+' : '') + (+P.texEv).toFixed(1); pr('c-grid', P.grid); pr('c-shadow', P.shadow); pr('c-ground', P.ground);
  pr('c-hq', P.hq); pr('c-dn', P.dn); pr('c-refs', P.refsOn !== false); pr('c-burn', P.burn); pr('c-logo', P.logo);
  $('c-hq').hidden = P.engine === 'pt'; $('c-dn').hidden = P.engine !== 'pt'; $('c-grid').hidden = !!P.lookdev;
  { const custom = !LK_STAGES.includes(P.tag); setVal('stage', custom ? 'custom' : P.tag); $('stage-c-r').hidden = !custom; if (custom && document.activeElement !== $('stage-c')) $('stage-c').value = P.tag; }
  $('m-remember').checked = remember;
  $('m-4k').checked = !!P.hdri4k; $('m-hq').checked = !!P.hq; $('m-grid').checked = !!P.grid; $('m-panel').checked = !!P.panel;
}
function turnUI(f) {
  const nO = lkObjN(P), nA = lkAllN(P);
  $('p-f').max = nA; $('p-f').value = f; $('p-n').textContent = ld.fno(f); $('p-end').textContent = ld.fno(nA);
  $('p-pass').textContent = f <= nO ? `Model turns · ${ld.fno(1)}–${ld.fno(nO)}` : `Light turns · ${ld.fno(nO + 1)}–${ld.fno(nA)}`;
  $('v-ttn').textContent = `${nO} fr / turn`;
  if ($('turn-len')) $('turn-len').textContent = `Frames ${ld.fno(1)}–${ld.fno(nO)}: the camera and the light turn around the model (${nO} frames); ${ld.fno(nO + 1)}–${ld.fno(nA)}: the light alone turns 360° (${nA - nO} frames).`;
}
function lightsUI() {
  const n = P.lights.length, L = ld.L;
  $('lights-st').textContent = n ? `${n} light${n > 1 ? 's' : ''}` : 'none';
  const name = (t) => ({ area: 'Area', spot: 'Spot', point: 'Point', dir: 'Directional' })[t] || t;
  $('llist').innerHTML = P.lights.map((li, i) => `<div class="li${i === L.lsel ? ' on' : ''}" data-i="${i}"><i style="background:${li.col}"></i><b>${i + 1} · ${name(li.type)}</b><span class="note">${(+li.int).toFixed(2)}${li.ev ? ` ${li.ev > 0 ? '+' : ''}${(+li.ev).toFixed(1)} EV` : ''} · ${Math.round(li.az)}° / ${Math.round(li.el)}°</span><button class="btn sm" data-ldel="${i}" title="Remove this light">×</button></div>`).join('') || '<p class="note">No lights: the environment lights the model. Add them with the Light tool (L).</p>';
  const li = P.lights[L.lsel]; $('lprops').hidden = !li;
  if (!li) return;
  setVal('l-type', li.type); setVal('l-col', li.col); setVal('l-int', li.int); setVal('l-ev', li.ev); setVal('l-az', Math.round(li.az * 10) / 10); setVal('l-el', Math.round(li.el * 10) / 10);
  setVal('l-dist', +(li.d * L.r).toFixed(3)); setVal('l-size', li.size); setVal('l-ang', li.ang); setVal('l-pen', li.pen); setVal('l-sh', li.sh);
  $('l-dist-r').hidden = li.type === 'dir'; $('l-size-r').hidden = li.type === 'dir';
  $('l-ang-r').hidden = $('l-pen-r').hidden = li.type !== 'spot'; $('l-sh-r').hidden = false;
}
function logoUI() {
  setVal('logo-c', logo.circle); setVal('logo-p', logo.pos); setVal('logo-s', logo.size);
  const pv = $('logo-pv'); pv.classList.toggle('circle', !!logo.circle);
  pv.style.backgroundImage = `url("${logo.src || 'img/logo.png'}")`;
  $('logo-x').disabled = logoIsDefault();
}

// lo que tiene que rehacer cada cambio
function changed(kind) {
  savePrefs(); syncUI();
  if (kind === 'env') { ld.env(); if (P.engine === 'pt') ld.ptRebuild(); ld.dirty(); }
  else if (kind === 'envbuild') ld.envBuild();
  else if (kind === 'place') { ld.place(); layoutGrid(); if (!P.lookdev) frameAll(); updateInfo(); }
  // Ground y Offset sólo mueven el modelo: la cámara lo acompaña, sin re-encuadrar (ni alejarse)
  else if (kind === 'move') {
    const b0 = M?.bounds?.getCenter(new THREE.Vector3());
    ld.place(); layoutGrid();
    const b1 = M?.bounds?.getCenter(new THREE.Vector3());
    if (b0 && b1 && (!P.lookdev || ld.isFree())) { for (let i = 0; i < 3; i++) rig.center[i] += b1.getComponent(i) - b0.getComponent(i); }
    ld.camApply(); ld.moved();
    updateInfo(); redraw();
  }
  else if (kind === 'cam') { ld.camApply(); ld.moved(); }
  else if (kind === 'turnangle') { ld.camApply(); ld.lightsMoved(); ld.env(); ld.moved(); }
  // la velocidad cambia el largo del turntable: el cuadro queda en el mismo punto de la vuelta (o al final)
  else if (kind === 'turn') { const f = Math.min(ld.L.frame, lkAllN(P)); ld.L.frame = 0; ld.setFrame(f); turnUI(f); syncUI(); }
  else if (kind === 'refs') { ld.refsPlace(); ld.shadowVis(); ld.dirty(); }
  else if (kind === 'pt') { const t = ld.L.tracer; if (t) { t.bounces = P.bounces; t.reset(); } ld.dirty(); }
  else ld.dirty();
}
function bindPanel() {
  const bindNum = (id, k, kind, min, max) => $(id).addEventListener('change', () => { const v = +$(id).value; P[k] = Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : LK_DEF[k]; changed(kind); });
  bindNum('int', 'int', 'env', 0, 20); bindNum('rot', 'rot', 'env', -360, 360); bindNum('blur', 'blur', 'env', 0, 1); bindNum('ev', 'ev', 'view', -10, 10);
  bindNum('skyint', 'skyInt', 'envbuild', 0, 20); bindNum('sunaz', 'sunAz', 'envbuild', -360, 360); bindNum('sunel', 'sunEl', 'envbuild', -10, 90);
  bindNum('sunint', 'sunInt', 'envbuild', 0, 20); bindNum('skyt', 'skyT', 'envbuild', 1.7, 10); bindNum('skyalb', 'skyAlb', 'envbuild', 0, 1);
  bindNum('spp', 'spp', 'pt', 1, 100000); bindNum('bounces', 'bounces', 'pt', 1, 30);
  for (const id of ['v-tts', 'tts']) bindNum(id, 'ttSpeed', 'turn', 0.1, 90);
  for (const id of ['v-tgty', 'tgty']) bindNum(id, 'tgtY', 'cam', -1000, 1000);
  bindNum('tgtx', 'tgtX', 'cam', -1000, 1000);
  for (const id of ['v-tts0', 'tts0']) bindNum(id, 'ttStart', 'turnangle', -360, 360);
  bindNum('ttls', 'ttLightSpeed', 'turn', 0.1, 90);
  for (const p of ['', 'v-']) { bindNum(p + 'lens', 'lens', 'cam', 4, 600); bindNum(p + 'film', 'film', 'cam', 4, 80); bindNum(p + 'elev', 'elev', 'cam', -30, 80); bindNum(p + 'fill', 'fill', 'cam', 0.1, 10); }
  bindNum('bars', 'bars', 'burn', 0, 1);
  for (const a of ['x', 'y', 'z']) bindNum('off' + a, 'off' + a.toUpperCase(), 'move', -1000, 1000);
  $('start').addEventListener('change', () => { const v = Math.round(+$('start').value); P.start = Number.isFinite(v) ? Math.max(0, Math.min(999999, v)) : LK_DEF.start; changed('burn'); });
  $('p-fps').addEventListener('change', () => { const v = +$('p-fps').value; P.fps = Number.isFinite(v) && v >= 1 && v <= 240 ? +v.toFixed(3) : LK_DEF.fps; changed('burn'); });
  const bindSel = (id, k, kind) => $(id).addEventListener('change', () => { P[k] = $(id).value; changed(kind); });
  bindSel('viewxf', 'view', 'view'); bindSel('up', 'up', 'place'); bindNum('yaw', 'yaw', 'move', -360, 360); bindSel('units', 'units', 'place'); bindSel('dir', 'dir', 'cam');
  bindSel('cs', 'cs', 'envbuild'); bindSel('bgmode', 'bgMode', 'env');
  bindSel('text', 'text', 'burn'); bindSel('font', 'font', 'burn'); bindSel('align', 'align', 'burn'); bindSel('talign', 'talign', 'burn'); bindSel('pbsize', 'pbSize', 'none'); bindSel('pbq', 'pbQ', 'none');
  $('aa').addEventListener('change', () => { P.aa = +$('aa').value || 1; changed('view'); });
  $('filmp').addEventListener('change', () => { if ($('filmp').value !== 'custom') { P.film = +$('filmp').value; changed('cam'); } });
  const bindChk = (id, k, kind) => $(id).addEventListener('change', () => { P[k] = $(id).checked; changed(kind); });
  bindChk('ground', 'ground', 'move'); bindChk('shadow', 'shadow', 'refs'); bindChk('dn', 'dn', 'pt');
  bindChk('chrome', 'chrome', 'refs'); bindChk('grey', 'grey', 'refs'); bindChk('chart', 'chart', 'refs'); bindChk('burn', 'burn', 'refs'); bindChk('logo-on', 'logo', 'burn');
  $('bgc').addEventListener('input', () => { P.bg = $('bgc').value; changed('env'); });
  document.querySelectorAll('#envseg button').forEach(b => b.onclick = () => { P.env = b.dataset.env; changed('envbuild'); });
  for (const id of ['project', 'artist']) $(id).addEventListener('input', () => { P[id] = $(id).value.slice(0, 60); savePrefs(); ld.dirty(); });
  // la etapa del burn-in: una de la lista o una tuya
  $('stage').addEventListener('change', () => {
    const v = $('stage').value;
    if (v === 'custom') { $('stage-c-r').hidden = false; $('stage-c').value = LK_STAGES.includes(P.tag) ? '' : P.tag; $('stage-c').focus(); if ($('stage-c').value) return; P.tag = 'WIP'; }
    else P.tag = v;
    savePrefs(); syncUI(); ld.dirty();
  });
  $('stage-c').addEventListener('input', () => { P.tag = $('stage-c').value.toUpperCase().slice(0, 24) || 'WIP'; savePrefs(); ld.dirty(); });
  $('fields').addEventListener('change', e => { const k = e.target.dataset.k; if (k) { P.fields[k] = e.target.checked; savePrefs(); ld.refsPlace(); ld.dirty(); } });
  const pickHdri = (v) => { if (!v) return; P.hdri = v; P.env = 'hdri'; savePrefs(); syncUI(); ld.loadHdri(v).catch(e => toast('Could not load the HDRI: ' + e.message, true)); };
  $('hdri').addEventListener('change', () => pickHdri($('hdri').value));
  $('hdri-q').addEventListener('change', () => { const v = $('hdri-q').value; if (v === 'phys') { P.env = 'phys'; changed('envbuild'); } else pickHdri(v); });
  $('hdr-load').onclick = () => $('hdr-input').click();
  $('hdr-input').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) await loadUserHdri(f); };
  // luces
  $('llist').addEventListener('click', e => {
    const del = e.target.closest('[data-ldel]');
    if (del) { P.lights.splice(+del.dataset.ldel, 1); ld.L.lsel = Math.min(ld.L.lsel, P.lights.length - 1); savePrefs(); ld.lightsBuild(); return; }
    const it = e.target.closest('[data-i]'); if (it) { ld.L.lsel = +it.dataset.i; lightsUI(); ld.overlay(); }
  });
  const cur = () => P.lights[ld.L.lsel];
  const lnum = (id, k, mn, mx, f = (v) => v) => $(id).addEventListener('change', () => { const li = cur(); if (!li) return; const v = +$(id).value; if (Number.isFinite(v)) li[k] = f(Math.min(mx, Math.max(mn, v))); ld.lightsMoved(); });
  lnum('l-int', 'int', 0, 1000); lnum('l-ev', 'ev', -10, 10); lnum('l-az', 'az', -360, 360); lnum('l-el', 'el', -90, 90);
  lnum('l-dist', 'd', 0.01, 1000, (v) => v / Math.max(ld.L.r, 0.01)); lnum('l-size', 'size', 0, 100); lnum('l-ang', 'ang', 1, 170); lnum('l-pen', 'pen', 0, 1);
  $('l-col').addEventListener('input', () => { const li = cur(); if (li) { li.col = $('l-col').value; ld.lightsMoved(); } });
  $('l-sh').addEventListener('change', () => { const li = cur(); if (li) { li.sh = $('l-sh').checked; ld.lightsMoved(); } });
  $('l-type').addEventListener('change', () => { const li = cur(); if (li) { li.type = $('l-type').value; savePrefs(); ld.lightsBuild(); } });
  document.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { if (!M) { toast('Open a model first'); return; } ld.lightAdd(b.dataset.add); });
  $('lm-hl').onclick = () => { P.lmode = 'hl'; savePrefs(); syncUI(); hint(); };
  $('lm-orb').onclick = () => { P.lmode = 'orb'; savePrefs(); syncUI(); hint(); ld.dirty(); };
  $('lm-move').onclick = () => { P.lmode = 'move'; savePrefs(); syncUI(); hint(); ld.dirty(); };
  for (const b of $('lspace').children) b.onclick = () => { P.lspace = b.dataset.sp; savePrefs(); syncUI(); hint(); ld.dirty(); };
  // logo
  $('logo-load').onclick = () => $('logo-input').click();
  $('logo-input').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await logoSet(f); logoUI(); } catch (err) { toast(err.message, true); } };
  $('logo-x').onclick = () => { logoReset(); logoUI(); };
  $('logo-c').onchange = (e) => { logo.circle = e.target.checked; logoSave(); logoUI(); };
  $('logo-p').onchange = (e) => { logo.pos = e.target.value; logoSave(); };
  $('logo-s').onchange = (e) => { const v = +e.target.value; logo.size = Number.isFinite(v) ? Math.min(30, Math.max(2, v)) : 7; logoSave(); };
  onLogo(() => { logoUI(); ld.dirty(); });
  // reset de cada sección
  document.querySelectorAll('[data-reset]').forEach(b => b.onclick = () => resetPart(b.dataset.reset));
  // otros
  $('apply-tex').onclick = () => { if (!M) { toast('Open a model first', true); return; } $('tex-input').click(); };
  $('tex-input').onchange = () => { const fs = [...$('tex-input').files]; $('tex-input').value = ''; if (fs.length) applyImages(fs.map(f => entryFromFile(f)), selected && selected !== M.object ? [selected] : null); };
  $('remove').onclick = () => { clearModel(); $('fname').textContent = ''; document.title = '3D Lite Fast'; desktop.setTitle('3D Lite Fast'); };
  $('still2').onclick = $('p-still').onclick = () => ld.still();
  $('pb2').onclick = $('p-pb').onclick = () => playblast();
}
function resetPart(part) {
  for (const k of LK_RESET[part] || []) P[k] = lkClone(LK_DEF[k]);
  if (part === 'lights') ld.L.lsel = -1;
  savePrefs(); syncUI();
  if (part === 'env') ld.envBuild();
  else if (part === 'lights') ld.lightsBuild();
  else if (part === 'model') changed('place');
  else if (part === 'turn') changed('cam');
  else if (part === 'refs') changed('refs');
  else if (part === 'pt') changed('pt');
  else changed('burn');
  toast(`${({ model: 'Model', env: 'Environment', lights: 'Lights', turn: 'Turntable & camera', refs: 'References', pt: 'Path trace', burn: 'Burn-in', pb: 'Playblast' })[part]} back to its defaults`);
}
async function loadUserHdri(file) {
  try {
    const name = await ld.loadUserHdri(file);
    for (const sel of [$('hdri'), $('hdri-q')]) { const o = sel.querySelector('option[value="user"]'); o.disabled = false; o.textContent = 'Yours: ' + name; }
    syncUI(); toast('HDRI: ' + file.name);
  } catch (e) { console.error(e); toast('Could not read ' + file.name, true); }
}

// ---------- modo Lookdev ----------
function setLookdev(on) {
  P.lookdev = !!on; savePrefs();
  if (!on) ld.play(false);
  ld.L.free = false; $('back').hidden = true; $('useview').hidden = true; frameEl.classList.remove('free');
  if (!on && M) frameAll();
  if (selected) selBox.visible = !on;
  syncUI(); applyGrid(); ld.env(); ld.refsPlace(); ld.fit(); hint();
  if (P.engine === 'pt' && ld.L.ptBuilt) ld.ptRebuild();
}

// ---------- playblast ----------
const pbUI = {
  open: (info) => { $('pbdlg').hidden = false; $('pb-save').hidden = $('pb-video').hidden = true; $('pb-x').textContent = 'Cancel'; $('pb-bar').style.width = '0'; $('pb-st').textContent = 'Starting…'; $('pb-info').textContent = info; },
  progress: (f, t) => { $('pb-bar').style.width = (f * 100).toFixed(1) + '%'; $('pb-st').textContent = t; },
  done: (url, info) => { const v = $('pb-video'); if (v.src !== url) { v.src = url; v.hidden = false; v.play().catch(() => {}); } $('pb-save').hidden = false; $('pb-st').textContent = info; $('pb-x').textContent = 'Close'; },
  fail: (t) => { $('pb-st').textContent = t; $('pb-x').textContent = 'Close'; },
};
function playblast() { if (!P.lookdev) { setLookdev(true); } ld.playblast(pbUI); }

// ---------- barra, teclado, soltar ----------
function bindUI() {
  $('version').textContent = 'v' + VERSION;
  const input = $('file-input');
  $('open').onclick = async () => {
    if (desktop.available) { const paths = await desktop.pickFiles(); if (paths?.length) openEntries(await desktop.entries(paths)); return; }
    input.click();
  };
  input.onchange = () => { const fs = [...input.files]; input.value = ''; if (fs.length) openEntries(fs.map(f => entryFromFile(f))); };
  $('empty-open').onclick = () => $('open').click();
  document.querySelectorAll('#shade button').forEach(b => b.onclick = () => { P.mode = b.dataset.mode; savePrefs(); applyMode(); });
  // Exposure: el slider (doble click: 0)
  $('ev-r').addEventListener('input', () => { P.ev = +$('ev-r').value; $('ev-n').textContent = (P.ev >= 0 ? '+' : '') + P.ev.toFixed(1); setVal('ev', P.ev); savePrefs(); ld.dirty(); });
  $('ev-r').addEventListener('dblclick', () => { P.ev = 0; changed('view'); });
  // el gamma del Viewer
  $('gm-r').addEventListener('input', () => { P.gamma = +$('gm-r').value; $('gm-n').textContent = P.gamma.toFixed(2); setVal('gm', P.gamma); savePrefs(); ld.dirty(); ld.pxUI?.(); });
  $('gm-r').addEventListener('dblclick', () => { P.gamma = 1; changed('view'); });
  $('gm').addEventListener('change', () => { const v = +$('gm').value; P.gamma = Number.isFinite(v) && v > 0 ? Math.min(3, Math.max(0.2, v)) : 1; changed('view'); });
  $('viewxf').innerHTML = R3_VIEWS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
  $('hdri-q').innerHTML = `<option value="" disabled>${'—'}</option>` + LK_HDRIS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('') + '<option value="user" disabled>Your HDRI</option><option disabled>──────────</option><option value="phys">Physical sky</option>';
  $('nav').innerHTML = PROFILES.map(p => `<option value="${p}">${PROFILE_NAMES[p]}</option>`).join('');
  $('nav').onchange = () => { P.profile = $('nav').value; savePrefs(); hint(); view.focus(); };
  const toggleGrid = () => { P.grid = !P.grid; savePrefs(); applyGrid(); };
  $('c-grid').onclick = toggleGrid; $('m-grid').onchange = toggleGrid;
  $('turntable').onclick = () => setLookdev(!P.lookdev);
  $('e-raster').onclick = () => { ld.engine('raster'); syncUI(); applyGrid(); };
  $('e-pt').onclick = () => { ld.engine('pt'); syncUI(); applyGrid(); };
  $('gpux').onclick = () => ld.gpuClear();
  const toggleHq = () => { P.hq = !P.hq; savePrefs(); syncUI(); ld.dirty(); };
  $('c-hq').onclick = toggleHq; $('m-hq').onchange = toggleHq;
  $('m-4k').onchange = () => { P.hdri4k = $('m-4k').checked; savePrefs(); if (P.env === 'hdri' && P.hdri !== 'user') ld.loadHdri(P.hdri).catch(() => {}); };
  $('still-top').onclick = () => ld.still();
  $('snap-top').onclick = () => ld.snapshot();
  // la carpeta de las capturas (sólo en la app): elegida en el engranaje, o Imágenes\3D Lite Fast
  if (desktop.available) {
    $('m-snapwrap').hidden = false; $('m-snapsep').hidden = false;
    const showSnap = async () => { const d = P.snapDir || await desktop.snapDefault().catch(() => ''); $('m-snappath').textContent = d; $('m-snappath').title = d; $('m-snapdef').hidden = !P.snapDir; };
    showSnap();
    $('m-snapdir').onclick = async () => { const d = await desktop.pickFolder().catch(() => null); if (d) { P.snapDir = d; savePrefs(); showSnap(); toast('Snapshots go to ' + d); } };
    $('m-snapdef').onclick = () => { P.snapDir = ''; savePrefs(); showSnap(); };
  }
  // Reset de la vista: exposición 0, Lit, el Viewer por defecto, el entorno derecho y la cámara de vuelta al modelo
  // Reset: toda la app como la primera vez (el modelo queda). Dos clicks
  // con su confirmación
  const askReset = () => { $('menupop').hidden = true; $('resetdlg').hidden = false; $('reset-no').focus(); };
  $('c-reset').onclick = askReset;
  $('reset-no').onclick = () => { $('resetdlg').hidden = true; };
  $('reset-yes').onclick = () => { $('resetdlg').hidden = true; resetAll(); };
  $('resetdlg').addEventListener('click', (e) => { if (e.target === $('resetdlg')) $('resetdlg').hidden = true; });
  $('resetdlg').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); $('resetdlg').hidden = true; } });
  $('m-remember').onchange = () => {
    remember = $('m-remember').checked;
    try { localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0'); } catch { /* */ }
    savePrefs(); toast(remember ? 'Settings are remembered: the app opens how you leave it' : 'Every time the app opens like the first time');
  };
  $('back').onclick = () => ld.back();
  $('useview').onclick = () => { if (ld.useView()) { syncUI(); toast('This view is now the turntable camera'); } };
  // las pastillas: las mismas opciones que el panel
  // el fondo, sobre la vista: HDRI / sky, gradiente o un color
  $('bg-q').addEventListener('change', () => { P.bgMode = $('bg-q').value; changed('env'); });
  $('bg-c').addEventListener('input', () => { P.bg = $('bg-c').value; setVal('bgc', P.bg); changed('env'); });
  // 2-sided: apagado, sólo el lado de afuera de las caras
  $('c-2side').onclick = () => { P.twoSide = !P.twoSide; savePrefs(); applyMode(); pills(); };
  // Photogrammetry: Flat, fondo negro, sin shadow catcher, las texturas tal cual (sRGB). Otra vez: vuelve todo a como estaba
  const PG_KEYS = ['mode', 'bgMode', 'bg', 'view', 'shadow'];
  $('photogram').onclick = () => {
    if (P.pg) { Object.assign(P, P.pg); P.pg = null; }
    else { P.pg = Object.fromEntries(PG_KEYS.map(k => [k, P[k]])); Object.assign(P, { mode: 'flat', bgMode: 'color', bg: '#000000', view: 'srgb', shadow: false }); }
    savePrefs(); applyMode(); changed('view'); changed('env'); changed('refs'); syncUI();
    toast(P.pg ? 'Photogrammetry: Flat, black background, textures as they are · click again to go back' : 'Back to how it was');
  };
  // Photogrammetry: la exposición de todas las texturas juntas
  $('tex-r').addEventListener('input', () => { P.texEv = +$('tex-r').value; $('tex-n').textContent = (P.texEv >= 0 ? '+' : '') + P.texEv.toFixed(1); savePrefs(); applySides(); ld.dirty(); });
  $('tex-r').addEventListener('dblclick', () => { P.texEv = 0; savePrefs(); applySides(); syncUI(); ld.dirty(); });
  // la hora del Physical sky: el sol sale a las 6, está más alto al mediodía y se pone a las 18; gira 15° por hora
  let todRaf = 0;
  const setHour = (h) => {
    const old = +P.skyHour || 14; P.skyHour = h;
    P.sunEl = Math.max(-8, Math.round(68 * Math.sin(Math.PI * (h - 6) / 12) * 10) / 10);
    P.sunAz = Math.round((((+P.sunAz || 0) + (h - old) * 15) % 360 + 540) % 360 - 180);
    $('tod-n').textContent = hhmm(h); setVal('sunel', P.sunEl); setVal('sunaz', P.sunAz); savePrefs();
    if (!todRaf) todRaf = requestAnimationFrame(() => { todRaf = 0; changed('envbuild'); });
  };
  $('tod-r').addEventListener('input', () => setHour(+$('tod-r').value));
  $('tod-r').addEventListener('dblclick', () => { setHour(14); syncUI(); });
  $('hidn').onclick = () => showAllHidden();
  $('c-shadow').onclick = () => { P.shadow = !P.shadow; changed('refs'); };
  $('c-ground').onclick = () => { P.ground = !P.ground; changed('move'); };
  $('c-dn').onclick = () => { P.dn = !P.dn; changed('pt'); };
  $('c-refs').onclick = () => { P.refsOn = P.refsOn === false; changed('refs'); };
  $('c-burn').onclick = () => { P.burn = !P.burn; changed('refs'); };
  $('c-logo').onclick = () => { P.logo = !P.logo; changed('burn'); };
  const togglePanel = () => { P.panel = !P.panel; savePrefs(); document.body.classList.toggle('no-panel', !P.panel); pills(); };
  $('panel-toggle').onclick = togglePanel; $('m-panel').onchange = togglePanel;
  // menú de engranaje
  $('menu').onclick = (e) => { e.stopPropagation(); $('menupop').hidden = !$('menupop').hidden; };
  document.addEventListener('pointerdown', (e) => { if (!$('menupop').hidden && !e.target.closest('.menuw')) $('menupop').hidden = true; });
  $('m-update').onclick = () => { $('menupop').hidden = true; if (desktop.available) checkUpdates(true); else toast('Updates are for the desktop app; the browser always runs the files it is served'); };
  $('m-reset').onclick = () => askReset();
  $('fullscreen').onclick = () => toggleFullscreen();
  $('up-auto').checked = P.autoUpdate;
  $('up-auto').onchange = () => { P.autoUpdate = $('up-auto').checked; savePrefs(); };
  document.body.classList.toggle('no-panel', !P.panel);
  { const ro = new ResizeObserver(() => layoutTop()); ro.observe($('view')); ro.observe(document.querySelector('.vrow.top')); ro.observe(document.querySelector('.appbar')); }
  // herramientas
  $('t-nav').onclick = () => setTool('nav'); $('t-meas').onclick = () => setTool(curTool === 'measure' ? 'nav' : 'measure');
  $('t-light').onclick = () => setTool(curTool === 'light' ? 'nav' : 'light'); $('t-pix').onclick = () => setTool(curTool === 'pixel' ? 'nav' : 'pixel');
  $('t-reset').onclick = resetView;
  $('mx').onclick = () => { ld.L.mA = ld.L.mB = null; ld.overlay(); };
  $('px-x').onclick = () => { if (ld.L.px) ld.L.px.a = ld.L.px.b = null; ld.pxUI(); ld.overlay(); };
  $('px-sp').value = P.pxSpace; $('px-sp').onchange = () => { P.pxSpace = $('px-sp').value; savePrefs(); ld.pxUI(); };
  canvas.addEventListener('pointerleave', () => ld.pxLeave());
  // barras de play
  $('tl-play').onclick = () => setPlaying(!T?.playing);
  $('tl-first').onclick = () => { setPlaying(false); seekFrame(0); };
  $('tl-last').onclick = () => { setPlaying(false); seekFrame(1e9); };
  $('tl-slider').oninput = (e) => { setPlaying(false); seekFrame(+e.target.value); };
  $('p-play').onclick = () => ld.play();
  $('p-first').onclick = () => { ld.play(false); ld.setFrame(1); };
  $('p-f').addEventListener('input', () => { ld.play(false); ld.setFrame(+$('p-f').value); });
  $('pb-x').onclick = () => { if (ld.L.pbBusy) ld.cancelPb(); else { $('pbdlg').hidden = true; $('pb-video').pause(); } };
  $('pb-save').onclick = async () => { $('pb-st').textContent = await ld.pbSaveAgain(); };

  window.addEventListener('keydown', (e) => {
    if (!$('pbdlg').hidden) { if (e.key === 'Escape') $('pb-x').click(); return; }
    const t = e.target;
    if (t.closest && t.closest('input:not([type=checkbox]):not([type=range]),select,textarea')) return;
    if (navCtl?.isDragging()) return; // volando con WASD
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'o') { e.preventDefault(); $('open').click(); return; }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === 's') { e.preventDefault(); if (M) ld.snapshot(); return; }
    if (e.altKey && k === 'h' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); showAllHidden(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'F11') { e.preventDefault(); toggleFullscreen(); return; }
    if (k === 'f' && e.shiftKey) { if (P.lookdev && ld.isFree()) $('useview').click(); return; }
    if (k === 'f') { if (P.lookdev && ld.isFree()) ld.back(); else if (!P.lookdev) frameAll(); }
    else if (k === 'a' && !P.lookdev) { select(null); frameAll(); }
    else if (k >= '1' && k <= '5') { P.mode = ['lit', 'flat', 'clay', 'wire', 'uv'][+k - 1]; savePrefs(); applyMode(); }
    else if (k === 'g') $('c-grid').click();
    else if (k === 'h' && !e.shiftKey) { if (selected && M) { setHidden(selected, true); toast('Hidden · Alt+H or the orange notice below: show all'); } else if (hiddenSet.size) toast('Pick an object to hide it · Alt+H: show all'); }
    else if (k === 'p') $('panel-toggle').click();
    else if (k === 'escape' && !$('menupop').hidden) { $('menupop').hidden = true; }
    else if (k === 't') setLookdev(!P.lookdev);
    else if (k === 'n') setTool('nav');
    else if (k === 'm') setTool(curTool === 'measure' ? 'nav' : 'measure');
    else if (k === 'l' && !navCtl?.isDragging()) setTool(curTool === 'light' ? 'nav' : 'light');
    else if (k === 'i') setTool(curTool === 'pixel' ? 'nav' : 'pixel');
    else if ((k === 'delete' || k === 'backspace') && curTool === 'light' && P.lights[ld.L.lsel]) { P.lights.splice(ld.L.lsel, 1); ld.L.lsel = P.lights.length - 1; savePrefs(); ld.lightsBuild(); }
    else if (k === ' ' && P.profile !== 'houdini') { e.preventDefault(); if (P.lookdev) ld.play(); else if (T) setPlaying(!T.playing); }
    else if (k === 'home') { if (P.lookdev) { ld.play(false); ld.setFrame(1); } else if (T) seekFrame(0); }
    else if (k === 'arrowright' || k === 'arrowleft') {
      const d = k === 'arrowright' ? 1 : -1;
      if (P.lookdev) { ld.play(false); ld.setFrame(ld.frame() + d); } else if (T) seekFrame(+$('tl-slider').value + d);
    } else if (k === 'escape') {
      const r = ld.escape();
      if (r === 'tool') setTool('nav');
      else if (!r) { if (selected) select(null); else if (desktop.available) desktop.close(); }
    }
  });

  const drop = $('drop');
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { if (!e.dataTransfer?.types?.includes('Files')) return; e.preventDefault(); dragDepth++; drop.hidden = false; });
  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; drop.hidden = true; } });
  window.addEventListener('drop', async (e) => {
    e.preventDefault(); dragDepth = 0; drop.hidden = true;
    if (desktop.available) return;
    openEntries(await entriesFromDrop(e.dataTransfer));
  });
}
let resetArmed = 0;
function confirmReset() {
  // dos clicks seguidos: el primero avisa (no hay diálogos del sistema en la vista)
  if (Date.now() - resetArmed < 4000) return true;
  resetArmed = Date.now(); $('m-reset').textContent = 'Click again to reset all settings';
  setTimeout(() => { $('m-reset').textContent = 'Reset all settings'; }, 4000);
  return false;
}
async function toggleFullscreen() {
  if (desktop.available) { await desktop.toggleFullscreen(); return; }
  if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {});
}
// toda la app como la primera vez que se abre: preferencias, HDRI, luces, turntable, burn-in, logo, objetos ocultos.
// Quedan el modelo abierto y lo de la app (updates, carpeta de las capturas, 4K, NAV, Remember)
function resetAll() {
  const fresh = freshPrefs(pickKeys(P, APP_KEYS));
  ld.play(false);
  for (const k of Object.keys(P)) delete P[k];
  Object.assign(P, fresh);
  savePrefs(); logoFactory();
  showAllHidden(); select(null); ld.L.lsel = -1;
  document.body.classList.toggle('no-panel', !P.panel);
  ld.engine?.(P.engine);
  ld.lightsBuild();
  ld.loadHdri(P.hdri).catch(() => {});
  applyMode(); ld.place(); layoutGrid(); setLookdev(false); setTool('nav');
  if (M) frameAll();
  changed('env'); changed('refs'); changed('burn');
  if (M) buildTree(); updateInfo(); syncUI(); hint();
  toast('Everything back to how the app opens the first time');
}
function resetView() {
  if (P.lookdev) { for (const k of ['lens', 'elev', 'fill']) P[k] = LK_DEF[k]; ld.L.free = false; ld.back(); $('back').hidden = true; frameEl.classList.remove('free'); changed('cam'); }
  else { select(null); frameAll(); }
}

// ---------- actualizaciones (app de escritorio) ----------
let offer = null;
async function initUpdates() {
  if (!desktop.available) return;
  const info = await desktop.info().catch(() => null);
  if (info?.version) $('version').textContent = 'v' + info.version;
  $('up-later').onclick = () => { if (offer) { P.updateSkip = offer.version; savePrefs(); } $('update').hidden = true; };
  $('up-go').onclick = async () => {
    if (!offer) return;
    $('up-go').disabled = $('up-later').disabled = true; $('update').querySelector('.bar').hidden = false;
    $('up-sub').textContent = 'Downloading…';
    try {
      await desktop.applyUpdate(offer, (got, total) => { $('up-bar').style.width = (100 * got / total).toFixed(1) + '%'; $('up-sub').textContent = `Downloading ${(got / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`; });
    } catch (e) {
      $('up-go').disabled = $('up-later').disabled = false; $('update').querySelector('.bar').hidden = true;
      $('up-sub').textContent = ''; toast(String(e), true);
    }
  };
  if (P.autoUpdate && Date.now() - (P.updateChecked || 0) > 20 * 3600e3) setTimeout(() => checkUpdates(false), 10000);
}
async function checkUpdates(manual) {
  try {
    const o = await desktop.checkUpdate();
    P.updateChecked = Date.now(); savePrefs();
    if (!o) { if (manual) toast('3D Lite Fast is up to date'); return; }
    if (!manual && P.updateSkip === o.version) return;
    offer = o;
    $('up-t').textContent = `3D Lite Fast ${o.version} is available`;
    $('up-sub').textContent = `(you have ${o.current})`;
    $('update').hidden = false;
  } catch (e) { if (manual) toast(String(e), true); }
}

// ---------- arranque ----------
let navCtl = null;
// la fila de Turntable · Lit… · HDRI · motor · Viewer de la barra de arriba: centrada sobre la vista (no la ventana), se abra
// o se cierre el panel; si la vista es angosta, se corre lo justo para no pisar el nombre del archivo, y si no entra, va en
// la barra como uno más.
function layoutTop() {
  const row = document.querySelector('.vrow.top'), bar = document.querySelector('.appbar'), view = $('view');
  const fname = $('fname'), right = $('still-top');
  if (!row || !bar || !view) return;
  const br = bar.getBoundingClientRect(), vr = view.getBoundingClientRect(), w = row.offsetWidth;
  const minL = $('open').getBoundingClientRect().right - br.left + 76, maxR = right.getBoundingClientRect().left - br.left - 10;
  let left = vr.left - br.left + vr.width / 2 - w / 2;
  left = Math.max(minL, Math.min(left, maxR - w));
  if (left + w > maxR) { row.classList.add('flow'); row.style.left = ''; fname.style.maxWidth = ''; return; }
  row.classList.remove('flow'); row.style.left = Math.round(left) + 'px';
  fname.style.maxWidth = Math.max(60, left - (fname.getBoundingClientRect().left - br.left) - 14) + 'px';
}
async function boot() {
  buildPanel(); bindUI(); bindPanel();
  navCtl = attachNavigation(canvas, rig, {
    getProfile: () => P.profile, onChange: () => ld.moved(), onClick: (e) => { if (curTool === 'nav') pick(e); },
    onStart: () => { if (P.lookdev) ld.goFree(); },
    tool: { down: (e) => ld.toolDown(e), move: (e) => ld.toolMove(e), up: (e) => ld.toolUp(e) },
  });
  layoutGrid(); syncUI(); applyMode(); setTool('nav'); updateInfo();
  ld.fit();
  requestAnimationFrame(tick);
  ld.loadHdri(P.hdri).catch(e => toast('Could not load the HDRI: ' + e.message, true));
  ld.lightsBuild();
  await desktop.init({ open: (entries) => openEntries(entries), toast });
  initUpdates();
  window.__lite = { openEntries, scene, renderer, get model() { return M; }, P, seekFrame, setPlaying, rig, ld, setLookdev, setTool, select, applyMode, redraw };
}
boot();
