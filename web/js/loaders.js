// Carga de modelos: junta los archivos (soltados, carpeta, ZIP o rutas del disco en la app de escritorio), elige el
// modelo principal, resuelve las texturas por nombre (rutas de otra máquina incluidas) y lee cada formato.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { TIFFLoader } from 'three/addons/loaders/TIFFLoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { unzipSync } from 'three/addons/libs/fflate.module.js';

export const MODEL_EXT = ['glb', 'gltf', 'usdz', 'usdc', 'usda', 'usd', 'fbx', 'abc', 'obj', 'ply', 'stl'];
export const MODEL_RE = new RegExp(`\\.(${MODEL_EXT.join('|')})$`, 'i');
export const IMG_RE = /\.(jpe?g|png|webp|bmp|gif|tga|tiff?|exr|hdr|ktx2)$/i;
// imágenes que pueden ir de textura sobre el modelo (EXR / HDR sueltos van al entorno)
export const TEX_RE = /\.(jpe?g|png|webp|bmp|gif|tga|tiff?)$/i;

const base = (p) => String(p).split(/[\\/]/).pop().trim().toLowerCase();
const stem = (p) => base(p).replace(/\.[^.]+$/, '');
export const extOf = (n) => (String(n).match(/\.([^.\\/]+)$/) || [])[1]?.toLowerCase() || '';

// Una entrada: { name, path, size, file?: File, url?: string, primary }. En el navegador trae el File; en la app de
// escritorio, una URL del disco (protocolo asset de Tauri) que se lee sólo si hace falta. primary: el archivo lo
// eligió la persona (soltado o seleccionado), no vino de una carpeta, un ZIP o de al lado del modelo.
export function entryFromFile(f, path, primary = true) { return { name: f.name, path: path || f.webkitRelativePath || f.name, size: f.size, file: f, primary }; }
export async function entryBlob(e) {
  if (e.file) return e.file;
  const r = await fetch(e.url);
  if (!r.ok) throw new Error(`Cannot read ${e.name} (${r.status})`);
  const b = await r.blob();
  e.file = new File([b], e.name);
  return e.file;
}

// ZIP: sus archivos como entradas
export async function expandZips(entries) {
  const out = [];
  for (const e of entries) {
    if (extOf(e.name) !== 'zip') { out.push(e); continue; }
    const z = unzipSync(new Uint8Array(await (await entryBlob(e)).arrayBuffer()));
    for (const [path, bytes] of Object.entries(z)) {
      if (path.endsWith('/') || /(^|\/)(__MACOSX|\.)/.test(path) || !bytes.length) continue;
      const f = new File([bytes], path.split('/').pop());
      out.push({ name: f.name, path: e.name.replace(/\.zip$/i, '') + '/' + path, size: f.size, file: f });
    }
  }
  return out;
}

// Una carpeta soltada: todos sus archivos (con subcarpetas como textures/)
export async function entriesFromDrop(dt) {
  const items = [...(dt.items || [])].map(it => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
  if (!items.some(en => en.isDirectory)) return [...dt.files].map(f => entryFromFile(f));
  const out = [];
  const walk = async (en, path) => {
    if (en.isFile) { const f = await new Promise((res, rej) => en.file(res, rej)); out.push(entryFromFile(f, path + f.name, !path)); return; }
    const rd = en.createReader();
    for (;;) {
      const batch = await new Promise((res, rej) => rd.readEntries(res, rej));
      if (!batch.length) break;
      for (const c of batch) await walk(c, path + en.name + '/');
    }
  };
  for (const en of items) await walk(en, '');
  return out;
}

// el modelo principal: glTF antes que el resto (un ZIP de Sketchfab trae el glTF y el original)
export function pickMain(entries) {
  // en la app de escritorio, el archivo que se abrió (primary) gana a los modelos de al lado
  const models = entries.filter(e => MODEL_RE.test(e.name));
  const prim = models.filter(e => e.primary);
  return (prim.length ? prim : models).sort((a, b) => MODEL_EXT.indexOf(extOf(a.name)) - MODEL_EXT.indexOf(extOf(b.name)))[0] || null;
}

// LoadingManager que encuentra texturas y .bin por nombre entre las entradas. Como en 3D Camera Pin: el archivo
// con ese nombre; si no está, uno con el mismo nombre y otra extensión (wood.tga → wood.png); si no, la única
// imagen que vino, o la que se llama como el modelo o su .mtl.
function makeManager(entries, mainName, mtlName) {
  const urls = new Map(), used = new Set(), usedEntries = new Set(), missing = new Set();
  const urlOf = (e) => { if (e.url) return e.url; if (!urls.has(e)) urls.set(e, URL.createObjectURL(e.file)); return urls.get(e); };
  const imgs = entries.filter(e => IMG_RE.test(e.name)), others = entries.filter(e => !IMG_RE.test(e.name));
  const m = new THREE.LoadingManager();
  m.setURLModifier(url => {
    if (/^(blob|data):/.test(url) || url.startsWith(location.origin + '/vendor/')) return url;
    let u = url; try { u = decodeURIComponent(url); } catch { /* deja la URL */ }
    const b = base(u.replace(/^.*?:\/\/[^/]*\//, ''));
    const isImg = IMG_RE.test(b);
    let e = entries.find(x => base(x.name) === b) || (isImg ? imgs : others).find(x => stem(x.name) === stem(b));
    if (!e && isImg) {
      const cand = imgs.filter(x => TEX_RE.test(x.name));
      e = cand.length === 1 ? cand[0] : cand.find(x => stem(x.name) === stem(mainName) || (mtlName && stem(x.name) === stem(mtlName)));
    }
    if (e) { used.add(e.name); usedEntries.add(e); return urlOf(e); }
    missing.add(b);
    return isImg ? 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' : url;
  });
  // formatos de textura que el navegador no decodifica solo (se eligen por la extensión pedida, antes de la URL)
  m.addHandler(/\.tga$/i, new TGALoader(m));
  m.addHandler(/\.tiff?$/i, new TIFFLoader(m));
  m.addHandler(/\.exr$/i, new EXRLoader(m));
  m.dispose = () => urls.forEach(u => URL.revokeObjectURL(u));
  return { m, used, usedEntries, missing };
}

let objWorker = null;
export function cancelObj() { if (objWorker) { objWorker.terminate(); objWorker = null; } }
function parseObjInWorker(file, onProgress) {
  cancelObj();
  return new Promise((res, rej) => {
    const w = objWorker = new Worker(new URL('./obj-worker.js', import.meta.url));
    w.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress?.(data.done / data.total);
      else if (data.type === 'done') { w.terminate(); objWorker = null; res(data); }
      else if (data.type === 'error') { w.terminate(); objWorker = null; rej(new Error(data.message)); }
    };
    w.onerror = (e) => { w.terminate(); objWorker = null; rej(new Error(e.message || 'OBJ worker error')); };
    w.postMessage({ file });
  });
}

// Materiales de otros programas (Phong, Lambert) a físicos, para que el HDRI los ilumine bien
export function toPBR(m) {
  if (!m) return new THREE.MeshStandardMaterial({ color: 0xbfbfbf, roughness: 0.6 });
  if (m.isMeshStandardMaterial || m.isShaderMaterial || m.isPointsMaterial || m.isLineBasicMaterial) return m;
  const o = new THREE.MeshStandardMaterial();
  if (m.color) o.color.copy(m.color);
  for (const k of ['map', 'normalMap', 'alphaMap', 'aoMap', 'emissiveMap', 'bumpMap', 'lightMap']) if (m[k]) o[k] = m[k];
  if (m.emissive) o.emissive.copy(m.emissive);
  if (m.emissiveIntensity != null) o.emissiveIntensity = m.emissiveIntensity;
  if (m.bumpScale != null) o.bumpScale = m.bumpScale;
  if (m.normalScale) o.normalScale.copy(m.normalScale);
  o.roughness = m.isMeshPhongMaterial ? Math.max(0.15, Math.min(1, Math.sqrt(2 / ((m.shininess || 30) + 2)) * 1.6)) : 0.85;
  o.metalness = 0;
  o.side = m.side; o.vertexColors = !!m.vertexColors; o.flatShading = !!m.flatShading;
  o.transparent = !!m.transparent && (m.opacity ?? 1) < 1; o.opacity = m.opacity ?? 1;
  o.alphaTest = m.alphaTest || 0;
  o.name = m.name || '';
  m.dispose?.();
  return o;
}

// Lee el modelo. Devuelve { object, clips, abc, upHint, notes, missing, main }.
export async function loadModel(entries, { onProgress, onPhase } = {}) {
  entries = await expandZips(entries);
  const main = pickMain(entries);
  if (!main) {
    if (entries.some(e => extOf(e.name) === 'mtl')) throw new Error('A .mtl needs its OBJ: drop them together');
    throw new Error('No 3D model in those files');
  }
  const ext = extOf(main.name);
  const mtlEntries = entries.filter(e => extOf(e.name) === 'mtl');
  const mg = makeManager(entries, main.name, ext === 'obj' && mtlEntries.length === 1 ? mtlEntries[0].name : '');
  let object = null, clips = [], abc = null, upHint = null;
  const buf = async () => (await entryBlob(main)).arrayBuffer();
  onPhase?.('Reading ' + main.name);

  if (ext === 'glb' || ext === 'gltf') {
    const gl = new GLTFLoader(mg.m);
    const draco = new DRACOLoader(); draco.setDecoderPath(new URL('../vendor/three/addons/libs/draco-gltf/', import.meta.url).href);
    gl.setDRACOLoader(draco); gl.setMeshoptDecoder(MeshoptDecoder);
    const b = await buf();
    const g = await new Promise((res, rej) => gl.parse(ext === 'gltf' ? new TextDecoder().decode(b) : b, '', res, rej));
    object = g.scene; clips = g.animations || []; upHint = 'y';
    draco.dispose();
  } else if (ext === 'fbx') {
    object = new FBXLoader(mg.m).parse(await buf(), '');
    clips = object.animations || []; upHint = 'y';
  } else if (ext === 'obj') {
    const file = await entryBlob(main);
    const r = await parseObjInWorker(file, onProgress);
    onPhase?.('Building ' + main.name);
    let mats = null;
    const mtls = entries.filter(e => extOf(e.name) === 'mtl');
    const mtl = mtls.find(e => r.mtllib && base(e.name) === base(r.mtllib)) || mtls.find(e => stem(e.name) === stem(main.name)) || mtls[0];
    if (mtl) { mats = new MTLLoader(mg.m).parse(await (await entryBlob(mtl)).text(), ''); mats.preload(); }
    object = new THREE.Group(); object.name = main.name;
    const matCache = new Map();
    const matFor = (name, vc) => {
      const k = (name || '') + (vc ? '|vc' : '');
      if (!matCache.has(k)) {
        let m = name && mats ? mats.create(name) : null;
        m = m ? toPBR(m) : new THREE.MeshStandardMaterial({ color: 0xbfbfbf, roughness: 0.6, name: name || '' });
        if (vc) m.vertexColors = true;
        matCache.set(k, m);
      }
      return matCache.get(k);
    };
    for (const d of r.meshes) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
      if (d.normal) g.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3)); else g.computeVertexNormals();
      if (d.uv) g.setAttribute('uv', new THREE.BufferAttribute(d.uv, 2));
      if (d.color) {
        // los colores por vértice del OBJ vienen en sRGB
        const c = d.color; for (let i = 0; i < c.length; i++) c[i] = THREE.SRGBToLinear(c[i]);
        g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      }
      let material;
      if (d.groups.length > 1) { d.groups.forEach((gr, i) => g.addGroup(gr.start, gr.count, i)); material = d.groups.map(gr => matFor(gr.material, !!d.color)); }
      else material = matFor(d.groups[0]?.material, !!d.color);
      const mesh = new THREE.Mesh(g, material); mesh.name = d.name;
      object.add(mesh);
    }
  } else if (/^usd[zca]?$/.test(ext)) {
    const { USDLoader } = await import('three/addons/loaders/USDLoader.js');
    const b = await buf();
    object = await new Promise((res, rej) => {
      try { const g = new USDLoader(mg.m).parse(ext === 'usda' ? new TextDecoder().decode(b) : b, '', res, rej); if (g && !g.then) res(g); }
      catch (e) { rej(e); }
    });
    clips = object.animations || []; upHint = 'y';
  } else if (ext === 'abc') {
    const { ABCLoader } = await import('../vendor/alembic/three-alembic-webgl.js');
    object = await new ABCLoader(mg.m).parse(new Uint8Array(await buf()));
    if (object.isABCAnimation) abc = object;
    // Alembic no trae materiales: el gris del clay en vez del blanco puro
    object.traverse(o => { if (o.isMesh && o.material?.color && !o.material.map) o.material.color.setHex(0xb4b4b4); });
    upHint = 'y';
  } else if (ext === 'ply') {
    const g = new PLYLoader().parse(await buf());
    const vc = !!g.attributes.color;
    if (!g.index && g.attributes.position.count && !hasFaces(g)) {
      object = new THREE.Points(g, new THREE.PointsMaterial({ size: 0, sizeAttenuation: false, vertexColors: vc, color: vc ? 0xffffff : 0xbfbfbf }));
      object.userData.pointCloud = true;
    } else {
      if (!g.attributes.normal) g.computeVertexNormals();
      object = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: vc ? 0xffffff : 0xbfbfbf, vertexColors: vc, roughness: 0.6 }));
    }
    object.name = main.name;
  } else if (ext === 'stl') {
    const g = new STLLoader().parse(await buf());
    if (!g.attributes.normal) g.computeVertexNormals();
    const vc = !!g.attributes.color;
    object = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: vc ? 0xffffff : 0xbfbfbf, vertexColors: vc, roughness: 0.55, metalness: 0.0 }));
    object.name = main.name;
  }
  if (!object) throw new Error('Format not supported: .' + ext);

  // materiales a PBR y normales que falten
  object.traverse(o => {
    if (!o.isMesh) return;
    if (!o.geometry.attributes.normal && o.geometry.attributes.position) o.geometry.computeVertexNormals();
    if (!abc) o.material = Array.isArray(o.material) ? o.material.map(toPBR) : toPBR(o.material);
  });

  const missing = [...mg.missing].filter(x => IMG_RE.test(x));
  const textures = [...mg.used].filter(x => IMG_RE.test(x));
  // imágenes elegidas con el modelo que ninguna textura usó: van sobre el modelo (como en 3D Camera Pin)
  const extraImages = entries.filter(e => e.primary && TEX_RE.test(e.name) && !mg.usedEntries.has(e));
  return { object, clips, abc, upHint, ext, main, missing, textures, extraImages, manager: mg.m, dispose: mg.m.dispose };
}

// un PLY con caras guarda el índice; sin índice ni normales es una nube de puntos
function hasFaces(g) { return !!g.index || !!g.attributes.normal; }
