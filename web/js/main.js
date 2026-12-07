// 3D Lite Fast: visor de objetos 3D rápido, compañero de Photo Lite Fast y VFX Explorer.
// Sólo lee: nunca escribe los archivos que abre.
import * as THREE from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitRig, attachNavigation, PROFILES, PROFILE_NAMES, PROFILE_HINTS } from './nav.js';
import { loadModel, entriesFromDrop, entryFromFile, entryBlob, extOf, MODEL_RE, TEX_RE, cancelObj } from './loaders.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { TIFFLoader } from 'three/addons/loaders/TIFFLoader.js';
import { desktop } from './desktop.js';

export const VERSION = '0.3.0';
const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const fmtBytes = (b) => b > 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : (b / 1e3).toFixed(0) + ' KB';

// ---------- preferencias ----------
const PREF_KEY = '3dlitefast.prefs';
const prefs = Object.assign({
  mode: 'lit', env: 'studio', bg: 'gradient', ev: 0, envRot: 0, view: 'aces', grid: true, shadow: true,
  up: 'auto', ground: true, profile: 'maya', panel: true, blur: 0.6, autoUpdate: true, updateChecked: 0, updateSkip: '',
}, (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch { return {}; } })());
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* sin storage */ } };

// ---------- renderer ----------
const view = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
view.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
const rig = new OrbitRig(camera);
rig.frame([0, 0.5, 0], 1.2, 1.6, camera.fov);
const pmrem = new THREE.PMREMGenerator(renderer);

let dirty = true;
const redraw = () => { dirty = true; };

// ---------- piso: grilla y sombra ----------
const ground = new THREE.Group(); scene.add(ground);
let grid = null;
const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.38, depthWrite: false }));
shadowPlane.rotation.x = -Math.PI / 2; shadowPlane.receiveShadow = true; shadowPlane.renderOrder = -1;
ground.add(shadowPlane);
// luz sólo para la sombra de contacto: intensidad 0, el HDRI ilumina
const keyLight = new THREE.DirectionalLight(0xffffff, 0);
keyLight.castShadow = true; keyLight.shadow.mapSize.set(2048, 2048); keyLight.shadow.bias = -0.0005; keyLight.shadow.radius = 3;
scene.add(keyLight, keyLight.target);
const selBox = new THREE.Box3Helper(new THREE.Box3(), 0x9c90e8); selBox.visible = false; scene.add(selBox);

function layoutGround(size, center) {
  const span = Math.max(size.x, size.z, size.y * 0.6, 1e-6);
  // grilla en pasos "redondos" de la unidad del archivo
  const step = Math.pow(10, Math.floor(Math.log10(span / 2)));
  const cells = Math.max(10, Math.ceil(span * 3 / step / 2) * 2);
  if (grid) { ground.remove(grid); grid.geometry.dispose(); grid.material.dispose(); }
  grid = new THREE.GridHelper(cells * step, cells, 0x4a4a4a, 0x2c2c2c);
  grid.material.transparent = true; grid.material.opacity = 0.75; grid.material.depthWrite = false;
  grid.position.set(center.x, 0, center.z);
  ground.add(grid);
  const s = span * 4;
  shadowPlane.scale.set(s, s, 1); shadowPlane.position.set(center.x, 0, center.z);
  const r = Math.max(size.length() * 0.6, 1e-6);
  keyLight.position.set(center.x + r * 0.35, r * 2.5, center.z + r * 0.55);
  keyLight.target.position.set(center.x, 0, center.z);
  const sc = keyLight.shadow.camera; sc.left = sc.bottom = -r * 1.4; sc.right = sc.top = r * 1.4; sc.near = r * 0.1; sc.far = r * 6;
  sc.updateProjectionMatrix();
  applyGround();
}
function applyGround() {
  if (grid) grid.visible = prefs.grid;
  shadowPlane.visible = prefs.shadow && !!M;
  keyLight.castShadow = prefs.shadow;
  redraw();
}

// ---------- entorno: HDRI ----------
const HDRIS = [
  ["studio", "Studio"], ['photostudio', 'Photo studio'], ['city', 'City'], ['sunset', 'Sunset'], ['park', 'Park'], ['warehouse', 'Warehouse'],
  ['forest', 'Forest'], ['lobby', 'Lobby'], ['night', 'Night'],
];
const envCache = new Map();
let customEnv = null;
async function envTexture(name) {
  if (name === 'custom' && customEnv) return customEnv;
  if (envCache.has(name)) return envCache.get(name);
  let t;
  if (name === 'studio' || !HDRIS.some(h => h[0] === name)) {
    const room = new RoomEnvironment(); t = { pmrem: pmrem.fromScene(room, 0.02).texture, bg: null }; room.dispose();
  } else {
    const eq = await new EXRLoader().loadAsync(new URL(`../hdri/${name}.exr`, import.meta.url).href);
    eq.mapping = THREE.EquirectangularReflectionMapping;
    t = { pmrem: pmrem.fromEquirectangular(eq).texture, bg: eq };
  }
  envCache.set(name, t);
  return t;
}
let envReq = 0;
async function applyEnv() {
  const req = ++envReq;
  const t = await envTexture(prefs.env);
  if (req !== envReq) return;
  scene.environment = t.pmrem;
  scene.environmentIntensity = prefs.env === 'studio' ? 0.75 : 1;
  scene.environmentRotation.y = scene.backgroundRotation.y = prefs.envRot * Math.PI / 180;
  applyBackground(t);
}
function applyBackground(t) {
  t = t || envCache.get(prefs.env) || (prefs.env === 'custom' ? customEnv : null);
  const bg = prefs.bg;
  view.dataset.bg = bg;
  if (bg === 'hdri' && t) { scene.background = t.bg || t.pmrem; scene.backgroundBlurriness = t.bg ? prefs.blur * 0.5 : 0.3; scene.backgroundIntensity = 1; }
  else if (bg === 'grey') scene.background = new THREE.Color(0.18, 0.18, 0.18);
  else if (bg === 'black') scene.background = new THREE.Color(0, 0, 0);
  else scene.background = null; // gradiente del CSS detrás del canvas
  redraw();
}
async function loadCustomEnv(entry) {
  const f = entry.file || await (await import('./loaders.js')).entryBlob(entry);
  const url = URL.createObjectURL(f);
  try {
    const eq = await (extOf(entry.name) === 'hdr' ? new HDRLoader() : new EXRLoader()).loadAsync(url);
    eq.mapping = THREE.EquirectangularReflectionMapping;
    if (customEnv) { customEnv.pmrem.dispose(); customEnv.bg.dispose(); }
    customEnv = { pmrem: pmrem.fromEquirectangular(eq).texture, bg: eq, name: entry.name };
    const sel = $('env'); let opt = sel.querySelector('option[value=custom]');
    if (!opt) { opt = document.createElement('option'); opt.value = 'custom'; sel.append(opt); }
    opt.textContent = entry.name;
    prefs.env = 'custom'; sel.value = 'custom';
    await applyEnv();
    toast('HDRI: ' + entry.name);
  } finally { URL.revokeObjectURL(url); }
}

function applyView() {
  renderer.toneMapping = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping, raw: THREE.NoToneMapping }[prefs.view] ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = Math.pow(2, prefs.ev);
  $('ev-v').textContent = (prefs.ev > 0 ? '+' : '') + prefs.ev.toFixed(1);
  redraw();
}

// ---------- modelo ----------
let M = null; // { root, pivot, object, info, clips, mixer, action, abc, meshes, vertexNodes }
const clayMat = new THREE.MeshStandardMaterial({ color: 0xb4b4b4, roughness: 0.62, metalness: 0 });
const wireMat = new THREE.MeshBasicMaterial({ color: 0x9fb4c8, wireframe: true });
let uvMat = null;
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
  uvMat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 });
  return uvMat;
}
let abcMaterialFactory = null; // createVertexAnimationMaterial de three-alembic, para los modos con Alembic animado
const abcMatCache = new Map();
function displayMaterial(mesh, mode) {
  const orig = mesh.userData.origMat;
  if (mode === 'lit') return orig;
  let m = mode === 'clay' ? clayMat : mode === 'wire' ? wireMat : uvChecker();
  if (mesh.isPoints) return orig;
  if (M?.vertexNodes?.has(mesh) && abcMaterialFactory) {
    if (!abcMatCache.has(mode)) abcMatCache.set(mode, abcMaterialFactory(m.clone()));
    m = abcMatCache.get(mode);
  }
  return Array.isArray(orig) ? orig.map(() => m) : m;
}
function applyMode() {
  if (M) for (const o of M.meshes) o.material = displayMaterial(o, prefs.mode);
  document.querySelectorAll('#modes button').forEach(b => b.classList.toggle('on', b.dataset.mode === prefs.mode));
  redraw();
}

function clearModel() {
  if (!M) return;
  M.abc?.dispose?.();
  M.mixer?.stopAllAction();
  scene.remove(M.root);
  M.root.traverse(o => {
    o.geometry?.dispose?.();
    const ms = [].concat(o.userData.origMat || o.material || []);
    for (const m of ms) { if (!m || m === clayMat || m === wireMat || m === uvMat) continue; for (const k in m) if (m[k]?.isTexture) m[k].dispose(); m.dispose?.(); }
  });
  M.dispose?.();
  abcMatCache.forEach(m => m.dispose()); abcMatCache.clear();
  M = null; select(null); setTimeline(null);
}

// glTF, FBX, USD y Alembic: el loader ya lo deja Y arriba. OBJ / PLY / STL no lo dicen: casi todos los programas
// los escriben Y arriba; uno Z arriba (Max sin conversión, scans) apoya en z = 0 y queda centrado en y.
function upAxisAuto(ext, object) {
  if (['glb', 'gltf', 'fbx', 'usd', 'usda', 'usdc', 'usdz', 'abc'].includes(ext)) return 'y';
  const b = new THREE.Box3().setFromObject(object), s = b.getSize(new THREE.Vector3());
  const onY = Math.abs(b.min.y) < s.y * 0.05, onZ = Math.abs(b.min.z) < s.z * 0.05;
  const yCentered = Math.abs(b.min.y + b.max.y) < s.y * 0.35;
  return !onY && onZ && yCentered && s.z > s.y * 0.6 ? 'z' : 'y';
}
function place(reframe) {
  if (!M) return;
  const up = prefs.up === 'auto' ? M.upAuto : prefs.up;
  M.pivot.rotation.set(up === 'z' ? -Math.PI / 2 : 0, 0, 0);
  M.root.position.set(0, 0, 0);
  M.root.updateMatrixWorld(true);
  const b = boundsOf(M.root);
  if (prefs.ground && !b.isEmpty()) {
    const c = b.getCenter(new THREE.Vector3());
    M.root.position.set(-c.x, -b.min.y, -c.z);
    M.root.updateMatrixWorld(true);
    b.translate(M.root.position);
  }
  M.bounds = b;
  const size = b.isEmpty() ? new THREE.Vector3(1, 1, 1) : b.getSize(new THREE.Vector3());
  const center = b.isEmpty() ? new THREE.Vector3() : b.getCenter(new THREE.Vector3());
  ground.position.y = b.isEmpty() || prefs.ground ? 0 : b.min.y;
  layoutGround(size, center);
  M.upUsed = up;
  if (reframe) frameBox(b);
  updateInfo();
  redraw();
}
function boundsOf(obj) {
  // Box3.setFromObject con precisión: usa la geometría de verdad (los bounding box de skinned meshes mienten)
  const b = new THREE.Box3();
  obj.updateMatrixWorld(true);
  obj.traverse(o => {
    if (!o.visible || !(o.isMesh || o.isPoints) || !o.geometry?.attributes?.position) return;
    if (o.userData.abcFrustumless) return;
    o.geometry.computeBoundingBox?.();
    const gb = o.geometry.boundingBox; if (!gb || gb.isEmpty()) return;
    b.union(gb.clone().applyMatrix4(o.matrixWorld));
  });
  return b;
}
function frameBox(b) {
  if (!b || b.isEmpty()) return;
  const c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2;
  rig.frame([c.x, c.y, c.z], r, view.clientWidth / Math.max(1, view.clientHeight), camera.fov);
  redraw();
}
function frameSelection() {
  if (selected) frameBox(new THREE.Box3().setFromObject(selected, true));
  else if (M) frameBox(M.bounds);
}

let loadSeq = 0;
async function openEntries(entries, label) {
  if (!entries.length) return;
  const models = entries.filter(e => MODEL_RE.test(e.name) || extOf(e.name) === 'zip');
  if (!models.length) {
    const chosen = entries.filter(e => e.primary !== false);
    // un HDRI solo: va al entorno
    if (chosen.length === 1 && /\.(exr|hdr)$/i.test(chosen[0].name)) { await loadCustomEnv(chosen[0]); return; }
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
  clearModel();
  const pivot = new THREE.Group(); pivot.add(r.object);
  const root = new THREE.Group(); root.add(pivot); scene.add(root);
  const meshes = [];
  let tris = 0, verts = 0;
  const mats = new Set();
  r.object.traverse(o => {
    if (!(o.isMesh || o.isPoints)) return;
    meshes.push(o);
    o.userData.origMat = o.material;
    o.castShadow = true; o.receiveShadow = false;
    [].concat(o.material).forEach(m => m && mats.add(m));
    const g = o.geometry, n = g.attributes.position?.count || 0;
    verts += n;
    if (o.isMesh) tris += (g.index ? g.index.count : n) / 3;
  });
  const vertexNodes = new Set((r.abc?.vertexEntries || []).map(e => e.node));
  if (r.abc) {
    const mod = await import('../vendor/alembic/three-alembic-webgl.js');
    abcMaterialFactory = mod.createVertexAnimationMaterial;
  }
  M = {
    root, pivot, object: r.object, meshes, vertexNodes, abc: r.abc, clips: r.clips, dispose: r.dispose,
    upAuto: r.upHint || upAxisAuto(r.ext, r.object),
    info: {
      name: r.main.name, path: r.main.path, ext: r.ext, size: r.main.size, ms: performance.now() - t0,
      meshes: meshes.length, tris, verts, materials: mats.size, textures: r.textures, missing: r.missing,
    },
  };
  // texturas que llegan después del modelo: dibujar de nuevo
  r.manager.onLoad = redraw;
  r.manager.onProgress = redraw;
  place(true);
  applyMode();
  buildTree();
  setTimeline(r);
  busy('');
  document.body.classList.add('has-model');
  const title = r.main.name + ' — 3D Lite Fast';
  document.title = title; desktop.setTitle(title);
  // imágenes que vinieron con el modelo y ninguna textura pidió (un OBJ sin MTL, un STL, un FBX sin texturas):
  // van sobre el modelo, como en 3D Camera Pin. Si el modelo ya tiene sus texturas, se avisa y no se pisan.
  if (r.extraImages.length) {
    const hasTextures = M.meshes.some(o => [].concat(o.userData.origMat).some(m => m?.map));
    if (!hasTextures) {
      const stemOf = (n) => n.toLowerCase().replace(/\.[^.]+$/, '');
      const img = r.extraImages.find(e => stemOf(e.name) === stemOf(r.main.name)) || r.extraImages[0];
      await applyImages([img], null, true);
    } else toast('The model has its own textures: drop ' + r.extraImages.map(e => e.name).join(', ') + ' alone to put it on (on the selected object if one is selected)');
  } else if (r.missing.length) toast('Textures not found: ' + r.missing.slice(0, 4).join(', ') + (r.missing.length > 4 ? '…' : '') + ' (drop them with the model, or drop an image on it)', true);
  // tiempo hasta el primer cuadro dibujado (no sólo leído)
  requestAnimationFrame(() => requestAnimationFrame(() => { if (M && M.info.name === r.main.name) { M.info.ms = performance.now() - t0; updateInfo(); } }));
}

// ---------- texturas soltadas sobre el modelo ----------
// Como "Apply image" de 3D Camera Pin: la imagen va de color (map) sobre todo el modelo, o sobre los objetos
// seleccionados. La GPU tiene un lado máximo (16384 en una RTX 4090): una imagen más grande se achica y se avisa.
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
  // glTF guarda las UV con el origen arriba; OBJ, FBX, USD y el resto abajo
  const flip = !['glb', 'gltf'].includes(M.info.ext);
  let r;
  try { r = await loadTextureEntry(img, flip); } catch (e) { console.error(e); toast('Could not read ' + img.name + ' as an image', true); return; }
  const meshes = (targets ? targets.flatMap(t => { const a = []; t.traverse(o => { if (M.meshes.includes(o)) a.push(o); }); return a; }) : M.meshes).filter(o => o.isMesh);
  if (!meshes.length) { toast('Nothing to put the texture on (a point cloud?)', true); return; }
  const done = new Map();
  const withMap = (m) => {
    if (!m || !m.isMeshStandardMaterial) return m;
    if (!done.has(m)) {
      // sobre lo seleccionado se cambia una copia: el resto del modelo que comparte el material no se toca
      const n = targets ? m.clone() : m;
      if (n.map && n.map !== r.tex && targets) { /* la copia comparte la textura vieja: no se libera */ }
      else if (n.map && n.map !== r.tex) n.map.dispose();
      n.map = r.tex; n.color.setHex(0xffffff); n.vertexColors = false; n.needsUpdate = true;
      done.set(m, n);
    }
    return done.get(m);
  };
  for (const o of meshes) {
    const om = o.userData.origMat;
    o.userData.origMat = Array.isArray(om) ? om.map(withMap) : withMap(om);
  }
  M.info.applied = [...new Set([...(targets ? M.info.applied || [] : []), img.name])];
  M.info.materials = new Set(M.meshes.flatMap(o => [].concat(o.userData.origMat))).size;
  if (prefs.mode !== 'lit') { prefs.mode = 'lit'; savePrefs(); }
  applyMode(); updateInfo();
  const where = targets ? (targets.length === 1 ? targets[0].name || 'the selection' : targets.length + ' objects') : 'the model';
  toast((auto ? 'Texture: ' : 'Texture on ' + where + ': ') + img.name + (images.length > 1 ? ` (${images.length - 1} more image${images.length > 2 ? 's' : ''} not used)` : '') + (r.note ? ' · ' + r.note : ''), !!r.note);
}

// ---------- selección y árbol ----------
let selected = null;
const ray = new THREE.Raycaster();
function pick(e) {
  if (!M) return;
  const rc = renderer.domElement.getBoundingClientRect();
  const p = new THREE.Vector2(((e.clientX - rc.left) / rc.width) * 2 - 1, -((e.clientY - rc.top) / rc.height) * 2 + 1);
  ray.setFromCamera(p, camera);
  ray.params.Points.threshold = (M.bounds?.getSize(new THREE.Vector3()).length() || 1) * 0.003;
  const hit = ray.intersectObjects(M.meshes.filter(m => m.visible && !m.isSkinnedMesh && !M.vertexNodes.has(m)), false)[0];
  select(hit ? hit.object : null, true);
}
function select(obj, fromView) {
  selected = obj;
  if (obj) { selBox.box.setFromObject(obj, true); selBox.visible = true; } else selBox.visible = false;
  document.querySelectorAll('#tree .row.sel').forEach(r => r.classList.remove('sel'));
  if (obj) {
    revealInTree(obj);
    const row = treeRows.get(obj);
    if (row) { row.classList.add('sel'); if (fromView) row.scrollIntoView({ block: 'nearest' }); }
  }
  updateInfo(); redraw();
}
const treeRows = new Map();
function nodeKind(o) {
  if (o.isSkinnedMesh) return 'skin'; if (o.isMesh) return 'mesh'; if (o.isPoints) return 'pts'; if (o.isBone) return 'bone';
  if (o.isCamera) return 'cam'; if (o.isLight) return 'light'; return 'grp';
}
const KIND_ICON = { mesh: '▲', skin: '◭', pts: '⁘', bone: '╱', cam: '◫', light: '✶', grp: '▢' };
function buildTree() {
  const tree = $('tree'); tree.textContent = ''; treeRows.clear();
  if (!M) return;
  let count = 0;
  const make = (o, depth, parentEl) => {
    if (count > 20000) return;
    count++;
    const kids = o.children.filter(c => !c.isBone || depth < 2);
    const row = document.createElement('div'); row.className = 'row'; row.style.paddingLeft = (6 + depth * 14) + 'px';
    const tw = document.createElement('span'); tw.className = 'tw'; tw.textContent = kids.length ? '▸' : '';
    const ic = document.createElement('span'); ic.className = 'ic k-' + nodeKind(o); ic.textContent = KIND_ICON[nodeKind(o)];
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = o.name || (o.isMesh ? 'mesh' : o.type);
    const eye = document.createElement('span'); eye.className = 'eye'; eye.textContent = '●'; eye.title = 'Show / hide';
    row.append(tw, ic, nm, eye);
    parentEl.append(row);
    treeRows.set(o, row);
    const box = document.createElement('div'); box.className = 'kids'; box.hidden = true; parentEl.append(box);
    let built = false;
    const expand = (open) => {
      if (!kids.length) return;
      if (open && !built) { kids.forEach(c => make(c, depth + 1, box)); built = true; }
      box.hidden = !open; tw.textContent = open ? '▾' : '▸';
    };
    row._expand = expand;
    tw.onclick = (e) => { e.stopPropagation(); expand(box.hidden); };
    row.onclick = () => select(o === M.object && !o.isMesh ? null : o);
    row.ondblclick = () => { select(o); frameSelection(); };
    eye.onclick = (e) => { e.stopPropagation(); o.visible = !o.visible; row.classList.toggle('hid', !o.visible); redraw(); };
    if (depth < 1 || (kids.length === 1 && depth < 4)) expand(true);
  };
  make(M.object, 0, tree);
}
function revealInTree(obj) {
  const chain = []; for (let o = obj.parent; o && o !== M?.pivot; o = o.parent) chain.unshift(o);
  for (const o of chain) treeRows.get(o)?._expand?.(true);
}

// ---------- info ----------
function updateInfo() {
  const el = $('info');
  if (!M) { el.innerHTML = ''; $('stats').textContent = ''; return; }
  const i = M.info, b = M.bounds, s = b && !b.isEmpty() ? b.getSize(new THREE.Vector3()) : null;
  const dims = s ? [s.x, s.y, s.z].map(v => +v.toPrecision(4)).join(' × ') : '–';
  const rows = [
    ['File', i.name], ['Format', i.ext.toUpperCase()], ['Size', fmtBytes(i.size)], ['Opened in', (i.ms / 1000).toFixed(2) + ' s'],
    ['Meshes', fmt(i.meshes)], ['Triangles', fmt(i.tris)], ['Vertices', fmt(i.verts)], ['Materials', fmt(i.materials)],
    ['Dimensions', dims], ['Up axis', (M.upUsed || 'y').toUpperCase() + (prefs.up === 'auto' ? ' (auto)' : '')],
  ];
  if (i.textures.length) rows.push(['Textures', i.textures.join(', ')]);
  if (i.applied?.length) rows.push(['Applied', i.applied.join(', ')]);
  if (i.missing.length) rows.push(['Missing', i.missing.join(', '), 'bad']);
  if (selected && selected !== M.object) {
    const g = selected.geometry, n = g?.attributes.position?.count || 0;
    rows.push(['', '']);
    rows.push(['Selected', selected.name || selected.type]);
    if (g) rows.push(['Tris / verts', fmt(selected.isMesh ? (g.index ? g.index.count : n) / 3 : 0) + ' / ' + fmt(n)]);
    const ms = [].concat(selected.userData.origMat || []).filter(Boolean);
    if (ms.length) rows.push(['Material', ms.map(m => m.name || m.type).join(', ')]);
    const bs = new THREE.Box3().setFromObject(selected, true).getSize(new THREE.Vector3());
    rows.push(['Dimensions', [bs.x, bs.y, bs.z].map(v => +v.toPrecision(4)).join(' × ')]);
  }
  el.innerHTML = rows.map(([k, v, c]) => k === '' ? '<div class="sep"></div>' : `<div class="kv ${c || ''}"><span>${k}</span><b title="${esc(v)}">${esc(v)}</b></div>`).join('');
  $('stats').textContent = `${fmt(i.tris)} tris · ${fmt(i.meshes)} meshes · ${(i.ms / 1000).toFixed(2)} s`;
}
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- timeline ----------
let T = null; // { duration, fps, start, set(t), time(), playing }
function setTimeline(r) {
  T = null;
  const bar = $('timeline');
  if (r && r.abc) {
    const a = r.abc;
    T = { start: a.startTime, duration: a.endTime - a.startTime, fps: a.fileFps || 24, playing: false,
      get: () => a.time, set: (t) => { a.time = t; }, play: (p) => { p ? a.play() : a.pause(); }, step: (dt) => a.update(dt) };
    a.loop = true;
  } else if (r && r.clips && r.clips.length) {
    const mixer = new THREE.AnimationMixer(r.object);
    const clip = r.clips.reduce((a, b) => (b.duration > a.duration ? b : a));
    const action = mixer.clipAction(clip); action.play();
    let fps = 24;
    const tr = clip.tracks.find(t => t.times.length > 2);
    if (tr) { const dt = tr.times[1] - tr.times[0]; if (dt > 0) { const f = 1 / dt; fps = [24, 25, 30, 48, 50, 60].find(x => Math.abs(x - f) < 0.6) || Math.round(f); } }
    let time = 0;
    T = { start: 0, duration: clip.duration, fps, playing: false, clipName: clip.name,
      get: () => time, set: (t) => { time = t; mixer.setTime(t); }, play: () => {}, step: (dt) => { time = (time + dt) % Math.max(clip.duration, 1e-6); mixer.setTime(time); } };
    M.mixer = mixer;
    T.set(0);
  }
  bar.hidden = !T;
  document.body.classList.toggle('has-anim', !!T);
  if (!T) return;
  const frames = Math.max(1, Math.round(T.duration * T.fps));
  const sl = $('tl-slider'); sl.min = 0; sl.max = frames; sl.step = 1; sl.value = 0;
  $('tl-fps').textContent = T.fps + ' fps';
  $('tl-range').textContent = `${frames + 1} frames` + (T.clipName ? ` · ${T.clipName}` : '');
  setPlaying(false);
  updateTimelineUI();
}
function setPlaying(p) {
  if (!T) return;
  T.playing = p; T.play(p);
  $('tl-play').textContent = p ? '❚❚' : '▶';
  $('tl-play').classList.toggle('on', p);
  redraw();
}
function seekFrame(f) {
  if (!T) return;
  const frames = Math.round(T.duration * T.fps);
  f = Math.max(0, Math.min(frames, f));
  T.set(T.start + f / T.fps);
  updateTimelineUI(); redraw();
}
function updateTimelineUI() {
  if (!T) return;
  const f = Math.round((T.get() - T.start) * T.fps);
  $('tl-slider').value = f;
  $('tl-frame').textContent = String(f + 1).padStart(3, '0');
}

// ---------- loop ----------
const clock = new THREE.Timer();
let lastTL = 0;
function resize() {
  const w = view.clientWidth, h = view.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  redraw();
}
new ResizeObserver(resize).observe(view);
function tick() {
  requestAnimationFrame(tick);
  clock.update(); const dt = clock.getDelta();
  if (T && T.playing) {
    T.step(Math.min(dt, 0.1));
    if (performance.now() - lastTL > 60) { lastTL = performance.now(); updateTimelineUI(); }
    if (selected) selBox.box.setFromObject(selected, true);
    dirty = true;
  }
  if (M?.abc?.isBuilding) dirty = true;
  if (!dirty) return;
  dirty = false;
  rig.apply();
  renderer.render(scene, camera);
}

// ---------- UI ----------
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
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.className = 'toast', bad ? 5000 : 2200);
}

function bindUI() {
  $('version').textContent = 'v' + VERSION;
  // abrir
  const input = $('file-input');
  $('open').onclick = async () => {
    if (desktop.available) { const paths = await desktop.pickFiles(); if (paths?.length) openEntries(await desktop.entries(paths)); return; }
    input.click();
  };
  input.onchange = () => { const fs = [...input.files]; input.value = ''; if (fs.length) openEntries(fs.map(f => entryFromFile(f))); };
  $('empty-open').onclick = () => $('open').click();
  // Apply texture…: una imagen sobre el modelo o lo seleccionado
  const texIn = $('tex-input');
  $('apply-tex').onclick = () => { if (!M) { toast('Open a model first', true); return; } texIn.click(); };
  texIn.onchange = () => { const fs = [...texIn.files]; texIn.value = ''; if (fs.length) applyImages(fs.map(f => entryFromFile(f)), selected && selected !== M.object ? [selected] : null); };

  // modos
  document.querySelectorAll('#modes button').forEach(b => b.onclick = () => { prefs.mode = b.dataset.mode; savePrefs(); applyMode(); });
  // HDRI
  const env = $('env');
  env.innerHTML = HDRIS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
  env.value = HDRIS.some(h => h[0] === prefs.env) ? prefs.env : 'studio';
  prefs.env = env.value;
  env.onchange = () => { prefs.env = env.value; savePrefs(); applyEnv(); };
  const bg = $('bg'); bg.value = prefs.bg;
  bg.onchange = () => { prefs.bg = bg.value; savePrefs(); applyBackground(); };
  const view_ = $('viewxf'); view_.value = prefs.view;
  view_.onchange = () => { prefs.view = view_.value; savePrefs(); applyView(); };
  dragNumber($('ev'), () => prefs.ev, (v) => { prefs.ev = Math.round(Math.max(-8, Math.min(8, v)) * 10) / 10; applyView(); }, 0.02, savePrefs, () => { prefs.ev = 0; applyView(); savePrefs(); });
  dragNumber($('rot'), () => prefs.envRot, (v) => { prefs.envRot = ((Math.round(v) % 360) + 360) % 360; $('rot-v').textContent = prefs.envRot + '°'; scene.environmentRotation.y = scene.backgroundRotation.y = prefs.envRot * Math.PI / 180; redraw(); }, 1, savePrefs, () => { prefs.envRot = 0; $('rot-v').textContent = '0°'; scene.environmentRotation.y = scene.backgroundRotation.y = 0; redraw(); savePrefs(); });
  $('rot-v').textContent = prefs.envRot + '°';
  // piso
  const tg = (id, key, fn) => { const b = $(id); b.classList.toggle('on', !!prefs[key]); b.onclick = () => { prefs[key] = !prefs[key]; b.classList.toggle('on', prefs[key]); savePrefs(); fn(); }; };
  tg('grid', 'grid', applyGround);
  tg('shadow', 'shadow', applyGround);
  tg('ground', 'ground', () => place(true));
  // eje arriba
  const up = $('up'); up.value = prefs.up; up.onchange = () => { prefs.up = up.value; savePrefs(); place(true); };
  // navegación
  const nav = $('nav'); nav.innerHTML = PROFILES.map(p => `<option value="${p}">${PROFILE_NAMES[p]}</option>`).join('');
  nav.value = prefs.profile; const hint = () => { $('hint').textContent = PROFILE_HINTS[prefs.profile] + ' · RMB + WASD fly · F frame'; };
  nav.onchange = () => { prefs.profile = nav.value; savePrefs(); hint(); view.focus(); }; hint();
  $('frame').onclick = () => frameSelection();
  $('panel-toggle').onclick = () => { prefs.panel = !prefs.panel; savePrefs(); document.body.classList.toggle('no-panel', !prefs.panel); };
  document.body.classList.toggle('no-panel', !prefs.panel);
  // timeline
  $('tl-play').onclick = () => setPlaying(!T?.playing);
  $('tl-first').onclick = () => { setPlaying(false); seekFrame(0); };
  $('tl-last').onclick = () => { setPlaying(false); seekFrame(1e9); };
  $('tl-slider').oninput = (e) => { setPlaying(false); seekFrame(+e.target.value); };

  // teclado
  window.addEventListener('keydown', (e) => {
    if (e.target.closest('input,select,textarea')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'o') { e.preventDefault(); $('open').click(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'f') frameSelection();
    else if (k === 'a') { select(null); frameSelection(); }
    else if (k === '1' || k === '2' || k === '3' || k === '4') { prefs.mode = ['lit', 'clay', 'wire', 'uv'][+k - 1]; savePrefs(); applyMode(); }
    else if (k === 'g' && !navDragging()) $('grid').click();
    else if (k === 'p') $('panel-toggle').click();
    else if (k === ' ' && prefs.profile !== 'houdini' && T) { e.preventDefault(); setPlaying(!T.playing); }
    else if (k === 'arrowright' && T) seekFrame(+$('tl-slider').value + 1);
    else if (k === 'arrowleft' && T) seekFrame(+$('tl-slider').value - 1);
    else if (k === 'escape') { if (selected) select(null); else if (desktop.available) desktop.close(); }
  });

  // soltar archivos (navegador; la app de escritorio usa las rutas del sistema, ver desktop.js)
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
const navDragging = () => navCtl?.isDragging();

// número que se arrastra de costado (como Camera Pin); doble click lo vuelve al valor por defecto
function dragNumber(el, get, set, step, done, reset) {
  let x0 = 0, v0 = 0, moved = false;
  el.addEventListener('pointerdown', (e) => {
    x0 = e.clientX; v0 = get(); moved = false; el.setPointerCapture(e.pointerId); el.classList.add('drag');
    const move = (ev) => { const d = ev.clientX - x0; if (Math.abs(d) > 2) moved = true; set(v0 + d * step * (ev.shiftKey ? 0.2 : 1)); };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.classList.remove('drag'); done?.(); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  });
  el.addEventListener('dblclick', () => reset?.());
}

// ---------- actualizaciones ----------
// Como VFX Explorer: cada día (10 s después de abrir, sin trabar nada) pregunta a GitHub si hay un release más nuevo;
// si hay, un aviso con Update and restart. Click en la versión: chequea ahora. Sin conexión no pasa nada.
let offer = null;
async function initUpdates() {
  if (!desktop.available) return;
  const info = await desktop.info().catch(() => null);
  if (info?.version) $('version').textContent = 'v' + info.version;
  $('version').onclick = () => checkUpdates(true);
  $('up-auto').checked = prefs.autoUpdate;
  $('up-auto').onchange = () => { prefs.autoUpdate = $('up-auto').checked; savePrefs(); };
  $('up-later').onclick = () => { if (offer) { prefs.updateSkip = offer.version; savePrefs(); } $('update').hidden = true; };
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
  if (prefs.autoUpdate && Date.now() - (prefs.updateChecked || 0) > 20 * 3600e3) setTimeout(() => checkUpdates(false), 10000);
}
async function checkUpdates(manual) {
  try {
    const o = await desktop.checkUpdate();
    prefs.updateChecked = Date.now(); savePrefs();
    if (!o) { if (manual) toast('3D Lite Fast is up to date'); return; }
    if (!manual && prefs.updateSkip === o.version) return;
    offer = o;
    $('up-t').textContent = `3D Lite Fast ${o.version} is available`;
    $('up-sub').textContent = `(you have ${o.current})`;
    $('update').hidden = false;
  } catch (e) { if (manual) toast(String(e), true); }
}

// ---------- arranque ----------
let navCtl = null;
async function boot() {
  bindUI();
  navCtl = attachNavigation(view, rig, { getProfile: () => prefs.profile, onChange: redraw, onClick: pick });
  applyView(); applyMode();
  layoutGround(new THREE.Vector3(1, 1, 1), new THREE.Vector3());
  await applyEnv();
  resize();
  requestAnimationFrame(tick);
  await desktop.init({ open: (entries) => openEntries(entries), toast });
  initUpdates();
  window.__lite = { openEntries, scene, renderer, get model() { return M; }, prefs, seekFrame, setPlaying, rig, redraw };
}
boot();
