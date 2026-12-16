// El Lookdev de 3D Camera Pin (edition/lookdev.js) integrado en el visor de 3D Lite Fast.
// Siempre: el render en ACEScg con su Viewer (ACES 1.0 · Rec.709 / sRGB, Rec.709, sRGB, Raw), Max quality cuando la vista
// está quieta, el entorno (un HDRI o el Physical sky con su sol), las luces (área, spot, point, direccional) con
// la herramienta Light, Path trace (three-gpu-pathtracer), Measure, Pixel analyzer y la sombra de contacto.
// En modo Lookdev: el cuadro 16:9, la cámara del turntable (moverse la deja libre; Back to camera vuelve), las
// referencias (chrome, gris 18 %, ColorChecker), el burn-in, el logo, Still PNG y el Playblast a MP4.
// Comparte la escena, el renderer y la cámara del visor (js/main.js); el estado del modelo lo pide con ctx.model().
import * as THREE from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import {
  R3_709_TO_AP1, R3_AP1_TO_709, R3_VIEWS, R3_VIEW_GLSL, R3_TO_AP1_GLSL, r3M3, r3SrgbToLin, r3HexToWs, r3ViewPixel,
  r3ExpGain, r3ViewIndex, r3Halton, wsPatch, AREA_SH,
} from './color.js';
import { skyBake, SKY_K, sunWorldDir } from './sky.js';
import { logoReady, logoBox, logoDraw } from './logo.js';

// ---------- constantes ----------
// el turntable: primero la cámara (y la luz) dan la vuelta al modelo, después la luz sola. Cuántos cuadros dura cada vuelta
// sale de la velocidad, en grados por cuadro (3°/cuadro: 120 cuadros, como antes)
export const lkTurnFrames = (deg) => Math.max(4, Math.min(3600, Math.round(360 / Math.max(0.1, +deg || 3))));
export const lkObjN = (P) => lkTurnFrames(P.ttSpeed), lkLightN = (P) => lkTurnFrames(P.ttLightSpeed), lkAllN = (P) => lkObjN(P) + lkLightN(P);
export const LK_ASPECT = 16 / 9;
// los originales de 4K en Poly Haven (slug, tamaño del .hdr): mismos HDRIs que los chicos de la app
const HDRI_4K = {
  apartment: ['lebombo', 24355962], bridge: ['adams_place_bridge', 26201311], city: ['potsdamer_platz', 23871153],
  dawn: ['kiara_1_dawn', 25413182], esplanade: ['royal_esplanade', 25175328], forest: ['forest_slope', 29764886],
  hall: ['dancing_hall', 26422417], lab: ['vintage_measuring_lab', 25823388], lobby: ['st_fagans_interior', 24206466],
  night: ['dikhololo_night', 28440057], park: ['rooitou_park', 26755875], sky: ['kloofendal_48d_partly_cloudy_puresky', 20674857],
  studio: ['studio_small_03', 26056941], sunrise: ['spruit_sunrise', 23830974], sunset: ['venice_sunrise', 24171324],
  venice: ['venice_dawn_1', 22710464], warehouse: ['empty_warehouse_01', 25713024], workshop: ['industrial_workshop_foundry', 25896818],
};
export const LK_HDRIS = [['studio', 'Studio'], ['apartment', 'Apartment'], ['lobby', 'Lobby'], ['hall', 'Hall'], ['lab', 'Lab'], ['warehouse', 'Warehouse'], ['workshop', 'Workshop'],
  ['city', 'City'], ['bridge', 'Bridge'], ['esplanade', 'Esplanade'], ['venice', 'Venice'], ['park', 'Park'], ['forest', 'Forest'], ['sky', 'Sky'],
  ['dawn', 'Dawn'], ['sunrise', 'Sunrise'], ['sunset', 'Sunset'], ['night', 'Night']];
export const LK_FILMS = [[36, 'Full frame · 36 mm'], [36.7, 'ARRI ALEXA Mini LF · 36.70'], [27.99, 'ARRI ALEXA 35 · 27.99'], [28.25, 'ARRI ALEXA Mini · 28.25 (Open Gate)'], [24.89, 'Super 35 · 24.89'], [23.5, 'APS-C · 23.5'], [17.3, 'Micro Four Thirds · 17.3'], [9.6, 'iPhone main · 9.6']];
const LK_CHART = [[115, 82, 68], [194, 150, 130], [98, 122, 157], [87, 108, 67], [133, 128, 177], [103, 189, 170],
  [214, 126, 44], [80, 91, 166], [193, 90, 99], [94, 60, 108], [157, 188, 64], [224, 163, 46],
  [56, 61, 150], [70, 148, 73], [175, 54, 60], [231, 199, 31], [187, 86, 149], [8, 133, 161],
  [243, 243, 242], [200, 200, 200], [160, 160, 160], [122, 122, 121], [85, 85, 85], [52, 52, 52]];
const LK_PB_Q = { draft: [16, 3], preview: [64, 4], good: [256, 6], final: [1024, 8] };
const LK_FONT = { monitor: { css: '--f-ui', w: 500, wv: 700, track: 0.07 }, mono: { css: '--f-num', w: 400, wv: 600, track: 0.02 } };
const LK_TEXT = { small: 0.0125, large: 0.016 };
// las etapas de producción para el burn-in (o una tuya)
export const LK_STAGES = ['LOOKDEV', 'MODELING', 'SCULPT', 'TEXTURING', 'SHADING', 'GROOM', 'RIGGING', 'LAYOUT', 'ANIMATION', 'FX', 'CFX', 'LIGHTING', 'COMP', 'PREVIZ', 'SCAN', 'PHOTOGRAMMETRY', 'MATCHMOVE', 'WIP', 'REVIEW', 'APPROVED', 'FINAL'];
export const LK_FIELDS = [['project', 'Project'], ['asset', 'Asset'], ['tag', 'Stage'], ['hdri', 'HDRI / sky'], ['rot', 'Rotation'], ['ev', 'Exposure'], ['lens', 'Lens'], ['film', 'Film'],
  ['view', 'Viewer'], ['engine', 'Engine'], ['frame', 'Frame'], ['pass', 'Pass'], ['date', 'Date'], ['artist', 'Artist']];
export const LK_DEF = {
  env: 'hdri', hdri: 'studio', cs: 'lin', int: 1, rot: 0, ev: 0, bgMode: 'gradient', bg: '#3a3a3a', blur: 0, view: 'aces709',
  fps: 24, film: 36, start: 1001, gamma: 1, tgtX: 0, tgtY: 0, ttStart: 0, ttSpeed: 3, ttLightSpeed: 3, tag: 'LOOKDEV', aa: 16, lmode: 'hl', lspace: 'local', logo: true, hq: true,
  skyCol: '#bfd4ff', gndCol: '#4a4238', skyInt: 1, sunAz: 135, sunEl: 40, skyT: 3, skyAlb: 0.1, sunInt: 2.4, lights: [], pxSpace: 'acescg',
  up: 'auto', yaw: 0, units: 'auto', ground: true, offX: 0, offY: 0, offZ: 0,
  chrome: true, grey: true, chart: true, shadow: true, refsOn: true, dir: 'ccw', lens: 50, elev: 10, fill: 0.8, engine: 'raster', spp: 512, bounces: 6, dn: true,
  burn: true, project: '', artist: '', fields: { project: true, asset: true, tag: true, hdri: true, rot: true, ev: true, lens: true, film: true, view: true, engine: true, frame: true, pass: true, date: true, artist: false },
  text: 'small', font: 'monitor', align: 'left', talign: 'left', bars: 0.6, pbSize: '1080', pbQ: 'preview',
};
export const LK_RESET = {
  model: ['up', 'yaw', 'units', 'ground', 'offX', 'offY', 'offZ'],
  env: ['env', 'cs', 'int', 'rot', 'bgMode', 'bg', 'blur', 'gamma', 'skyCol', 'gndCol', 'skyInt', 'sunAz', 'sunEl', 'skyT', 'skyAlb', 'sunInt'],
  lights: ['lights'],
  turn: ['dir', 'ttSpeed', 'ttLightSpeed', 'lens', 'film', 'elev', 'fill', 'tgtX', 'tgtY', 'ttStart'],
  refs: ['chrome', 'grey', 'chart', 'shadow'],
  pt: ['spp', 'bounces', 'dn'],
  burn: ['burn', 'fields', 'text', 'font', 'align', 'talign', 'bars'],
  pb: ['pbSize', 'pbQ', 'aa', 'start', 'logo', 'fps'],
};
export const LK_LDEF = { type: 'area', col: '#ffffff', int: 1, ev: 0, az: 45, el: 35, d: 2.5, size: 0.5, ang: 40, pen: 0.3, sh: true };
export const lkClone = (v) => JSON.parse(JSON.stringify(v));

// ---------- el módulo ----------
// ctx: { renderer, scene, camera, rig, P (preferencias), save(), toast(msg, bad), el: { box, frame, canvas, burn, ov, mpop,
//   md, pxa, pxt, pxn, prog, progT, progB, st }, model() → M | null, isLookdev(), viewOverride() → 'srgb' | null,
//   onStatus(text), onFrame(f), onFree(free), onLights(), onPlay(playing), busy(text) }
export function createLookdev(ctx) {
  const { renderer, scene, camera: cam, rig, P, el } = ctx;
  const toast = ctx.toast;
  const L = {
    frame: 1, playing: false, t0: 0, f0: 1, dirty: true, floorY: 0, c: new THREE.Vector3(), mc: new THREE.Vector3(), r: 1, size: new THREE.Vector3(1, 1, 1),
    off: new THREE.Vector3(), fileUnit: 1, free: false, hdriRaw: null, hdriName: '', envName: '', userHdri: null, hdriTex: null, hdriWs: null, envMap: null, pmrem: null,
    rtA: null, rtB: null, rtP: null, qView: null, qAcc: null, accN: 0, tracer: null, ptLib: null, ptBuilt: false, ptBusy: false, ptStale: false, ptMats: false, ptWorker: false, dnQuad: null,
    pbBusy: false, refs: null, shadowR: null, shadowPT: null, sun: null, lights: [], lsel: -1, lshadow: null, areaOk: false,
    tool: 'nav', px: null, pxT: 0, mA: null, mB: null, keyT: 0, lightAdding: false, built: false,
  };
  const fps = () => (+P.fps > 0 ? +P.fps : 24);
  const lkFno = (f) => (+P.start || 0) + f - 1;
  const look = () => ctx.isLookdev();
  const M = () => ctx.model();
  const dirty = () => { L.dirty = true; L.accN = 0; ctx.redraw(); };
  const ws = (m) => wsPatch(m);

  // ---------- color: Raster en ACEScg, Path trace en lineal Rec.709; el Viewer a la pantalla ----------
  // Fondo "gradient": donde no hay nada (alfa 0) va el degradé del visor, ya en pantalla
  const VIEW_SHADER = {
    uniforms: { tSrc: { value: null }, view: { value: 0 }, exposure: { value: 1 }, gamma: { value: 1 }, norm: { value: 1 }, in709: { value: 0 }, grad: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tSrc; uniform int view; uniform float exposure, gamma, norm, in709, grad; varying vec2 vUv;
      ${R3_VIEW_GLSL}
      ${R3_TO_AP1_GLSL}
      vec3 gradient(vec2 uv) {
        float d = length((uv - vec2(0.5, 0.62)) * vec2(1.0, 1.25));
        vec3 a = vec3(0.227, 0.227, 0.251), b = vec3(0.137, 0.137, 0.149), c = vec3(0.078, 0.078, 0.086);
        return d < 0.55 ? mix(a, b, d / 0.55) : mix(b, c, clamp((d - 0.55) / 0.5, 0.0, 1.0));
      }
      void main() {
        vec4 s = texture2D(tSrc, vUv) * norm; vec3 c = s.rgb; float a = s.a; // norm: el promedio de Max quality (color y alfa)
        if (in709 > 0.5) { if (a > 1e-4) c /= a; c = R3_TO_AP1 * c; }
        else if (grad > 0.5 && a > 1e-4) c /= a; // el raster con fondo transparente: premultiplicado por MSAA en los bordes
        vec3 o = r3ViewEnc(r3ViewLin(max(c, 0.0) * exposure, view), view);
        if (abs(gamma - 1.0) > 1e-4) o = pow(max(o, 0.0), vec3(1.0 / gamma)); // el gamma del Viewer, como en Nuke: sobre lo que va a la pantalla
        if (grad > 0.5) o = mix(gradient(vUv), o, clamp(a, 0.0, 1.0));
        gl_FragColor = vec4(o, 1.0);
      }`,
  };
  function rt(key, samples) {
    const sz = renderer.getDrawingBufferSize(new THREE.Vector2());
    let t = L[key];
    if (!t || t.width !== sz.x || t.height !== sz.y) {
      if (t) t.dispose();
      t = L[key] = new THREE.WebGLRenderTarget(sz.x, sz.y, { type: THREE.HalfFloatType, samples: samples || 0, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      t.texture.colorSpace = THREE.LinearSRGBColorSpace;
    }
    return t;
  }
  const curView = () => ctx.viewOverride() || P.view;
  const gradOn = () => P.bgMode === 'gradient';
  function view(tex, in709, scale = 1) {
    if (!L.qView) { L.qView = new FullScreenQuad(new THREE.ShaderMaterial(VIEW_SHADER)); L.qView.material.depthTest = false; }
    const u = L.qView.material.uniforms;
    u.tSrc.value = tex; u.view.value = r3ViewIndex(curView()); u.exposure.value = r3ExpGain(P.ev); u.gamma.value = Math.max(0.05, +P.gamma || 1); u.norm.value = scale; u.in709.value = in709 ? 1 : 0;
    u.grad.value = gradOn() ? 1 : 0;
    renderer.setRenderTarget(null); L.qView.render(renderer);
  }
  const ACC_SHADER = {
    uniforms: { t: { value: null }, w: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform sampler2D t; uniform float w; varying vec2 vUv; void main() { gl_FragColor = texture2D(t, vUv) * w; }',
  };
  function accQuad() {
    if (!L.qAcc) {
      const m = new THREE.ShaderMaterial(ACC_SHADER);
      m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor;
      m.blendSrcAlpha = THREE.OneFactor; m.blendDstAlpha = THREE.OneFactor; m.depthTest = false; m.depthWrite = false; m.transparent = true;
      L.qAcc = new FullScreenQuad(m);
    }
    return L.qAcc;
  }
  const hqN = () => Math.max(8, +P.aa || 16);
  function clearTarget(t) {
    const kc = renderer.getClearColor(new THREE.Color()), ka = renderer.getClearAlpha();
    renderer.setRenderTarget(t); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.setClearColor(kc, ka);
  }
  function renderScene(t) {
    // fondo transparente para el degradé
    const kc = renderer.getClearColor(new THREE.Color()), ka = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(t); renderer.render(scene, cam);
    renderer.setClearColor(kc, ka);
  }
  function hqStep() {
    const t = rt('rtB', 4), acc = rt('rtA', 0), W = t.width, H = t.height, i = L.accN, q = accQuad();
    if (i === 0) clearTarget(acc);
    cam.setViewOffset(W, H, r3Halton(i + 1, 2) - 0.5, r3Halton(i + 1, 3) - 0.5, W, H); cam.updateProjectionMatrix();
    renderScene(t);
    cam.clearViewOffset(); cam.updateProjectionMatrix();
    q.material.uniforms.t.value = t.texture; q.material.uniforms.w.value = 1;
    renderer.setRenderTarget(acc); renderer.autoClear = false; q.render(renderer); renderer.autoClear = true;
    L.accN = i + 1;
    view(acc.texture, false, 1 / L.accN);
  }
  function rasterDrawHQ(n) {
    if (!(n > 1)) { rasterDraw(); return; }
    const t = rt('rtB', 4), acc = rt('rtA', 0), W = t.width, H = t.height, q = accQuad();
    clearTarget(acc);
    for (let i = 0; i < n; i++) {
      cam.setViewOffset(W, H, r3Halton(i + 1, 2) - 0.5, r3Halton(i + 1, 3) - 0.5, W, H); cam.updateProjectionMatrix();
      renderScene(t);
      q.material.uniforms.t.value = t.texture; q.material.uniforms.w.value = 1 / n;
      renderer.setRenderTarget(acc); renderer.autoClear = false; q.render(renderer); renderer.autoClear = true;
    }
    cam.clearViewOffset(); cam.updateProjectionMatrix();
    renderer.setRenderTarget(null);
    L.accN = 0;
    view(acc.texture, false);
  }
  function rasterDraw() { const t = rt('rtB', 4); renderScene(t); renderer.setRenderTarget(null); view(t.texture, false); }
  function ptSample() {
    const t = rt('rtP', 0);
    renderer.setRenderTarget(t);
    try { L.tracer.renderSample(); } finally { renderer.setRenderTarget(null); }
    view(t.texture, true);
  }
  const vfov = () => 2 * Math.atan(((+P.film || 36) / LK_ASPECT) / 2 / P.lens) * 180 / Math.PI;
  const logoOn = () => !!P.logo && logoReady();

  // ---------- entorno: un HDRI o el Physical sky ----------
  // Todo termina en un equirectangular en lineal Rec.709 (L.hdriTex: el path tracer) y su copia en ACEScg (L.hdriWs y
  // L.envMap, su PMREM: Raster). El HDRI guarda su archivo (L.hdriRaw) para cambiarle el espacio de color.
  const f32 = (tex) => {
    const im = tex.image, n = im.width * im.height, src = im.data, ch = Math.round(src.length / n);
    const half = src instanceof Uint16Array, rd = half ? (i) => THREE.DataUtils.fromHalfFloat(src[i]) : (i) => src[i];
    const out = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { const o = i * 4; out[o] = rd(i * ch); out[o + 1] = rd(i * ch + 1); out[o + 2] = rd(i * ch + 2); out[o + 3] = 1; }
    return { w: im.width, h: im.height, data: out, flipY: !!tex.flipY };
  };
  // el chico de la app al instante (la luz), y atrás el de 4K (el fondo nítido) cuando está
  async function loadHdri(name) {
    const tok = L.hdriTok = (L.hdriTok || 0) + 1;
    if (name === 'user' && L.userHdri) { L.hdriRaw = L.userHdri.raw; L.hdriName = L.userHdri.name; envBuild(); return; }
    const n = LK_HDRIS.some(h => h[0] === name) ? name : 'studio';
    if (!P.hdri4k) L.hi4k = null;
    const hi = L.hi4k?.n === n ? L.hi4k.raw : null;
    if (hi) L.hdriRaw = hi;
    else {
      const ld = new EXRLoader(); ld.setDataType(THREE.FloatType);
      const tex = await ld.loadAsync(new URL(`../hdri/${n}.exr`, import.meta.url).href);
      if (tok !== L.hdriTok) { tex.dispose(); return; }
      L.hdriRaw = f32(tex); tex.dispose();
    }
    L.hdriName = (LK_HDRIS.find(h => h[0] === n) || [n, n])[1];
    envBuild();
    if (!hi) upgrade4k(n, tok);
  }
  async function upgrade4k(n, tok) {
    const e = HDRI_4K[n]; if (!e || !ctx.hdri4k) return;
    let url;
    try { url = await ctx.hdri4k(e[0], e[1]); } catch (err) { if (!L.hi4kWarned) { L.hi4kWarned = true; ctx.toast?.('No 4K HDRI (offline?): ' + (err?.message || err), true); } return; }
    if (!url || tok !== L.hdriTok) return;
    try {
      const ld = new HDRLoader(); ld.setDataType(THREE.FloatType);
      const tex = await ld.loadAsync(url);
      if (tok !== L.hdriTok) { tex.dispose(); return; }
      L.hi4k = { n, raw: f32(tex) }; tex.dispose();
      if (P.env !== 'hdri' || P.hdri !== n) return;
      L.hdriRaw = L.hi4k.raw; envBuild(); ctx.toast?.('HDRI 4K');
    } catch (err) { if (!L.hi4kWarned) { L.hi4kWarned = true; ctx.toast?.('Could not load the 4K HDRI (offline?): ' + (err?.message || err), true); } }
  }
  async function loadUserHdri(file) {
    const url = URL.createObjectURL(file), ld = /\.exr$/i.test(file.name) ? new EXRLoader() : new HDRLoader();
    ld.setDataType(THREE.FloatType);
    try { const tex = await ld.loadAsync(url); L.userHdri = { raw: f32(tex), name: file.name.replace(/\.[^.]+$/, '') }; tex.dispose(); }
    finally { URL.revokeObjectURL(url); }
    P.env = 'hdri'; P.hdri = 'user'; ctx.save();
    await loadHdri('user');
    return L.userHdri.name;
  }
  const m3 = (Mx, d, o, i) => { const r = d[i], g = d[i + 1], b = d[i + 2]; o[i] = Mx[0] * r + Mx[1] * g + Mx[2] * b; o[i + 1] = Mx[3] * r + Mx[4] * g + Mx[5] * b; o[i + 2] = Mx[6] * r + Mx[7] * g + Mx[8] * b; o[i + 3] = 1; };
  const dtex = (w, h, data, flipY) => {
    const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
    t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.LinearSRGBColorSpace; t.flipY = !!flipY;
    t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
    return t;
  };
  const sunDir = () => sunWorldDir(P.sunAz, P.sunEl, 0);
  function envData() {
    if (P.env === 'phys') {
      const w = 256, h = 128, dir = sunDir(), e = P.sunEl;
      const sunE = e > -1 ? P.sunInt * Math.PI * Math.min(1, (e + 1) / 4) * Math.max(0, Math.sin(e * Math.PI / 180)) : 0;
      return { w, h, data: skyBake(w, h, dir, { turbidity: P.skyT, albedo: P.skyAlb, k: SKY_K * P.skyInt / 0.6, sunE }), flipY: false };
    }
    const r = L.hdriRaw; if (!r) return null;
    if (P.cs !== 'acescg') return r;
    const out = new Float32Array(r.data.length); for (let i = 0; i < out.length; i += 4) m3(R3_AP1_TO_709, r.data, out, i);
    return { w: r.w, h: r.h, data: out, flipY: r.flipY };
  }
  function envBuild() {
    const d = envData(); if (!d) return;
    if (L.hdriTex) L.hdriTex.dispose(); if (L.hdriWs) L.hdriWs.dispose(); if (L.envMap) L.envMap.dispose();
    const wsd = new Float32Array(d.data.length); for (let i = 0; i < wsd.length; i += 4) m3(R3_709_TO_AP1, d.data, wsd, i);
    L.hdriTex = dtex(d.w, d.h, d.data, d.flipY); L.hdriWs = dtex(d.w, d.h, wsd, d.flipY);
    if (!L.pmrem) L.pmrem = new THREE.PMREMGenerator(renderer);
    L.envMap = L.pmrem.fromEquirectangular(L.hdriWs).texture;
    L.envName = P.env === 'phys' ? 'Physical sky' : L.hdriName;
    env(); if (P.engine === 'pt' && L.ptBuilt && L.tracer) { L.tracer.updateEnvironment(); L.tracer.updateLights(); }
    ctx.onEnv?.(); dirty();
  }
  // la luz del turntable: la rotación del HDRI más la órbita del rig (y la pasada de la luz); fuera del modo Lookdev, 0
  function angles(f = L.frame) {
    if (!look()) return { orbit: 0, light: 0 };
    const s = P.dir === 'cw' ? -1 : 1;
    // el ángulo de arranque: donde queda la cámara (con la luz y el entorno) cuando el modelo está quieto
    const orbit = (+P.ttStart || 0) + (f <= lkObjN(P) ? s * 360 * (f - 1) / lkObjN(P) : 0);
    const light = f > lkObjN(P) ? s * 360 * (f - 1 - lkObjN(P)) / lkLightN(P) : 0;
    return { orbit, light: orbit + light };
  }
  function env() {
    const a = angles(), ry = (P.rot + a.light) * Math.PI / 180, pt = P.engine === 'pt';
    scene.environment = pt ? L.hdriTex : L.envMap;
    scene.environmentRotation.set(0, ry, 0); scene.backgroundRotation.set(0, ry, 0);
    const show = P.bgMode === 'hdri';
    if (show) scene.background = pt ? L.hdriTex : P.blur > 0 ? L.envMap : L.hdriWs;
    else if (P.bgMode === 'color') scene.background = pt ? new THREE.Color(P.bg) : new THREE.Color(...r3HexToWs(P.bg));
    else scene.background = null; // degradé (en el Viewer)
    scene.backgroundBlurriness = pt ? 0 : P.blur;
    scene.environmentIntensity = scene.backgroundIntensity = P.env === 'hdri' ? P.int : 1;
    sunUpdate(ry); lightsUpdate();
  }

  // ---------- el sol del cielo físico y las luces ----------
  // Una luz se guarda por dónde está alrededor del modelo (dirección y altura, en el marco de la luz del turntable: gira
  // con ella) y su distancia; su intensidad es cuánto ilumina el centro del modelo, sea cual sea su distancia y tamaño.
  const hex709 = (hex) => { const n = parseInt(String(hex).replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => r3SrgbToLin(v / 255)); };
  const lightColor = (obj, hex) => { const c = hex709(hex), v = P.engine === 'pt' ? c : r3M3(R3_709_TO_AP1, c); obj.color.setRGB(v[0], v[1], v[2]); };
  const yRot = (v, a) => new THREE.Vector3(v[0], v[1], v[2]).applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
  function shadowOf(obj) {
    obj.castShadow = true; obj.shadow.mapSize.set(2048, 2048); obj.shadow.bias = -0.0004; obj.shadow.normalBias = 0.01 * L.r;
    if (obj.isDirectionalLight) { const c = obj.shadow.camera, R = L.r * 1.6; c.left = -R; c.right = R; c.top = R; c.bottom = -R; c.near = 0.01; c.far = L.r * 8; c.updateProjectionMatrix(); }
    else { obj.shadow.camera.near = Math.max(0.01, L.r * 0.05); obj.shadow.camera.far = L.r * 50; obj.shadow.camera.updateProjectionMatrix(); }
  }
  function sunUpdate(ry) {
    const on = P.env === 'phys' && P.sunEl > -2 && P.sunInt > 0;
    if (!on) { if (L.sun) { scene.remove(L.sun, L.sun.target); L.sun.dispose(); L.sun = null; shadowCatch(); } return; }
    if (!L.sun) { L.sun = new THREE.DirectionalLight(0xffffff, 1); L.sun.name = 'sun'; scene.add(L.sun, L.sun.target); }
    const d = yRot(sunDir(), ry), D = L.r * 4;
    L.sun.position.copy(L.c).addScaledVector(d, D); L.sun.target.position.copy(L.c); L.sun.target.updateMatrixWorld();
    L.sun.intensity = P.sunInt * Math.PI * Math.min(1, (P.sunEl + 2) / 4);
    lightColor(L.sun, '#fff4e5'); shadowOf(L.sun); L.sun.shadow.camera.far = D + L.r * 4;
    shadowCatch();
  }
  async function areaInit() {
    if (L.areaOk) return;
    const { RectAreaLightUniformsLib } = await import('three/addons/lights/RectAreaLightUniformsLib.js');
    RectAreaLightUniformsLib.init(); L.areaOk = true;
  }
  function lightMake(li) {
    let o;
    if (li.type === 'area') o = new THREE.RectAreaLight(0xffffff, 1, 1, 1);
    else if (li.type === 'spot') { o = new THREE.SpotLight(0xffffff, 1); o.decay = 2; o.distance = 0; }
    else if (li.type === 'point') { o = new THREE.PointLight(0xffffff, 1); o.decay = 2; o.distance = 0; }
    else o = new THREE.DirectionalLight(0xffffff, 1);
    o.name = 'lkd-light'; scene.add(o); if (o.target) scene.add(o.target);
    return o;
  }
  async function lightsBuild() {
    if (P.lights.some(li => li.type === 'area')) { try { await areaInit(); } catch (e) { console.error(e); } }
    for (const x of L.lights) {
      for (const o of [x.obj, x.sh]) if (o) { scene.remove(o); if (o.target) scene.remove(o.target); o.dispose && o.dispose(); }
    }
    L.lights = P.lights.map(li => {
      const obj = lightMake(li); let sh = null;
      // la luz de área: su sombra la hace una spot de intensidad 0 en el mismo lugar (ver AREA_SH en color.js)
      if (li.type === 'area') { sh = new THREE.SpotLight(0xffffff, 0); sh.name = 'lkd-area-shadow'; scene.add(sh, sh.target); }
      return { li, obj, sh };
    });
    if (L.lsel >= L.lights.length) L.lsel = L.lights.length - 1;
    lightsUpdate(); ctx.onLights?.();
    ptRebuild(); dirty();
  }
  function lightsUpdate() {
    if (!L.lights.length) { shadowCatch(); return; }
    const a = angles(), turn = a.light * Math.PI / 180, D0 = Math.max(L.r, 0.01);
    for (const { li, obj, sh } of L.lights) {
      const az = li.az * Math.PI / 180 + turn, e = li.el * Math.PI / 180, D = li.type === 'dir' ? D0 * 6 : Math.max(0.01, li.d * D0);
      obj.position.set(L.c.x + D * Math.cos(e) * Math.sin(az), L.c.y + D * Math.sin(e), L.c.z + D * Math.cos(e) * Math.cos(az));
      const k = Math.PI * Math.max(0, li.int) * Math.pow(2, li.ev || 0), sz = Math.max(0.001, li.size);
      if (obj.isRectAreaLight) { obj.width = obj.height = sz; obj.intensity = k * D * D / (sz * sz); obj.lookAt(L.c); }
      else if (obj.isDirectionalLight) obj.intensity = k;
      else { obj.intensity = k * D * D; obj.radius = sz / 2; }
      if (obj.isSpotLight) { obj.angle = Math.min(85, Math.max(0.5, li.ang / 2)) * Math.PI / 180; obj.penumbra = Math.min(1, Math.max(0, li.pen)); }
      if (obj.isSpotLight && P.engine === 'pt' && obj.radius > 0) { const back = obj.radius / Math.max(Math.tan(obj.angle), 1e-3), dir = obj.position.clone().sub(L.c).normalize(); obj.position.addScaledVector(dir, back); }
      if (obj.target) { obj.target.position.copy(L.c); obj.target.updateMatrixWorld(); }
      lightColor(obj, li.col);
      if (!obj.isRectAreaLight) { if (li.sh) shadowOf(obj); else obj.castShadow = false; }
      obj.updateMatrixWorld(true);
      if (sh) {
        sh.visible = P.engine !== 'pt';
        if (li.sh) {
          shadowOf(sh); sh.position.copy(obj.position); sh.target.position.copy(L.c); sh.target.updateMatrixWorld();
          sh.angle = Math.min(80, Math.max(5, Math.atan2(L.r * 1.5, D) * 180 / Math.PI)) * Math.PI / 180;
          // más blanda cuanto más grande (y más cerca) es la luz
          sh.shadow.radius = Math.min(12, 2 + 10 * sz / D); sh.shadow.camera.fov = sh.angle * 360 / Math.PI;
          sh.shadow.camera.updateProjectionMatrix(); sh.updateMatrixWorld(true);
        } else sh.castShadow = false;
      }
    }
    shadowCatch();
  }
  // qué sombra spot del shader es la de cada luz de área: three ordena las luces como las recorre en la escena, primero las
  // que hacen sombra, y numera las sombras spot en ese orden
  function areaShadowMap() {
    const spots = [], rects = [];
    scene.traverseVisible(o => { if (o.isSpotLight && o.castShadow) spots.push(o); else if (o.isRectAreaLight) rects.push(o); });
    AREA_SH.value.fill(-1);
    rects.forEach((r, k) => { if (k >= 8) return; const x = L.lights.find(y => y.obj === r); if (x?.sh?.castShadow && x.sh.visible) AREA_SH.value[k] = spots.indexOf(x.sh); });
  }
  // Raster: las sombras de las luces (y del sol) en un piso invisible, sobre la sombra de contacto
  function shadowCatch() {
    const any = (L.sun && L.sun.castShadow) || L.lights.some(x => x.obj.castShadow || x.sh?.castShadow);
    areaShadowMap();
    renderer.shadowMap.enabled = !!any; renderer.shadowMap.type = THREE.PCFShadowMap;
    const m = M();
    if (m) for (const o of m.meshes) if (o.isMesh) o.castShadow = o.receiveShadow = !!any;
    if (any && !L.lshadow && m) {
      L.lshadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.55, depthWrite: false }));
      L.lshadow.rotation.x = -Math.PI / 2; L.lshadow.receiveShadow = true; L.lshadow.renderOrder = -1; L.lshadow.name = 'lkd-lshadow'; scene.add(L.lshadow);
    }
    if (L.lshadow) {
      L.lshadow.scale.setScalar(L.r * 30); L.lshadow.position.set(L.c.x, L.floorY - 0.001 * L.r, L.c.z);
      L.lshadow.visible = !!any && P.shadow && P.engine !== 'pt' && !!m;
    }
  }
  function lightAdd(type, at) {
    const li = Object.assign(lkClone(LK_LDEF), { type }, at || {});
    P.lights.push(li); L.lsel = P.lights.length - 1; ctx.save(); return lightsBuild();
  }
  function lightsMoved() {
    lightsUpdate(); ctx.save(); ctx.onLights?.();
    if (P.engine === 'pt' && L.ptBuilt && L.tracer) { L.tracer.updateLights(); ctx.redraw(); } else dirty();
  }
  const ray = new THREE.Raycaster();
  const ndc = (cx, cy) => { const r = el.canvas.getBoundingClientRect(); return new THREE.Vector2((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height * 2 - 1)); };
  function hitModel(cx, cy) {
    const m = M(); if (!m) return null;
    ray.setFromCamera(ndc(cx, cy), cam);
    return ray.intersectObjects(m.meshes.filter(o => o.isMesh && o.visible), false).find(x => x.face) || null;
  }
  // la herramienta Light: la luz elegida va donde su brillo cae en el punto (la vista reflejada en la superficie)
  function lightAt(cx, cy, add) {
    const h = hitModel(cx, cy);
    if (!h) return false;
    const n = h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize(), v = ray.ray.direction.clone();
    if (n.dot(v) > 0) n.negate();
    const refl = v.clone().sub(n.clone().multiplyScalar(2 * v.dot(n))).normalize();
    if ((add || !P.lights.length) && !L.lightAdding) { L.lightAdding = true; lightAdd('area').then(() => { L.lightAdding = false; lightAt(cx, cy, false); }); return true; }
    const li = P.lights[L.lsel]; if (!li) return true;
    let dir;
    if (li.type === 'dir') dir = refl;
    else { const D = Math.max(0.01, li.d * L.r), pos = h.point.clone().addScaledVector(refl, D); dir = pos.sub(L.c); li.d = Math.max(0.05, dir.length() / L.r); dir.normalize(); }
    const turn = angles().light;
    li.el = Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180 / Math.PI;
    li.az = ((Math.atan2(dir.x, dir.z) * 180 / Math.PI - turn) % 360 + 540) % 360 - 180;
    aboveFloor(li); lightsMoved();
    return true;
  }
  // al ubicarla con el mouse (highlight, girar o el gizmo), la luz no baja del piso del modelo: abajo no ilumina nada visible
  // y era fácil pasarla al otro lado por debajo (en el panel, Height sigue libre)
  function aboveFloor(li) {
    const D = li.type === 'dir' ? Math.max(L.r, 0.01) * 6 : Math.max(0.01, li.d * Math.max(L.r, 0.01));
    const s0 = (L.floorY + 0.05 * L.r - L.c.y) / D;
    if (s0 >= 1) return;
    const elMin = Math.asin(Math.max(-1, s0)) * 180 / Math.PI;
    if (li.el < elMin) li.el = elMin;
  }
  const frameWH = () => [el.frame.clientWidth, el.frame.clientHeight];
  function lightsOverlay(w, h) {
    if (L.tool !== 'light' || !L.lights.length) return '';
    let s = '';
    const c = L.c.clone().project(cam), cc = [(c.x + 1) / 2 * w, (1 - c.y) / 2 * h];
    L.lights.forEach(({ obj }, i) => {
      const v = obj.position.clone().project(cam); if (v.z > 1 || v.z < -1) return;
      const p = [(v.x + 1) / 2 * w, (1 - v.y) / 2 * h];
      if (i === L.lsel) s += `<line class="lkl" x1="${p[0]}" y1="${p[1]}" x2="${cc[0]}" y2="${cc[1]}"/>`;
      s += `<g class="lkl${i === L.lsel ? ' on' : ''}"><circle cx="${p[0]}" cy="${p[1]}" r="9"/><text x="${p[0]}" y="${p[1] + 4}">${i + 1}</text></g>`;
    });
    const g = gizmo(w, h);
    if (g) {
      const col = ['#e5534b', '#6bc46d', '#4a8fe7'];
      g.ax.forEach((a, k) => {
        if (!a.ok) return;
        const on = L.gzHot === k ? ' on' : '';
        s += `<g class="lkgz${on}" style="--c:${col[k]}"><line x1="${g.p[0]}" y1="${g.p[1]}" x2="${a.e[0]}" y2="${a.e[1]}"/><circle cx="${a.e[0]}" cy="${a.e[1]}" r="4.5"/><text x="${a.e[0] + a.n[0] * 11}" y="${a.e[1] + a.n[1] * 11 + 3.5}">${'XYZ'[k]}</text></g>`;
      });
      s += `<rect class="lkgz c${L.gzHot === 3 ? ' on' : ''}" x="${g.p[0] - 7}" y="${g.p[1] - 7}" width="14" height="14"/>`;
    }
    return s;
  }
  // ---------- el gizmo de la luz: sus ejes Local (de la luz, mirando al modelo), World o Screen (la vista) ----------
  function gzAxes(pos) {
    if (P.lspace === 'world') return [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
    if (P.lspace === 'screen') { const q = cam.quaternion; return [new THREE.Vector3(1, 0, 0).applyQuaternion(q), new THREE.Vector3(0, 1, 0).applyQuaternion(q), new THREE.Vector3(0, 0, 1).applyQuaternion(q)]; }
    const z = pos.clone().sub(L.c); if (z.lengthSq() < 1e-12) z.set(0, 0, 1); z.normalize();
    let x = new THREE.Vector3(0, 1, 0).cross(z); if (x.lengthSq() < 1e-8) x.set(1, 0, 0); x.normalize();
    return [x, z.clone().cross(x).normalize(), z];
  }
  const wpp = (pos, h) => 2 * Math.max(1e-6, pos.distanceTo(cam.position)) * Math.tan(cam.fov * Math.PI / 360) / Math.max(1, h);
  function gizmo(w, h) {
    if (L.tool !== 'light' || P.lmode !== 'move') return null;
    const x = L.lights[L.lsel]; if (!x) return null;
    const pos = x.obj.position, v = pos.clone().project(cam); if (v.z > 1 || v.z < -1) return null;
    const p = [(v.x + 1) / 2 * w, (1 - v.y) / 2 * h], k = wpp(pos, h), LEN = 72;
    const ax = gzAxes(pos).map(a => {
      const q = pos.clone().addScaledVector(a, LEN * k).project(cam), e = [(q.x + 1) / 2 * w, (1 - q.y) / 2 * h];
      const d = [e[0] - p[0], e[1] - p[1]], l = Math.hypot(d[0], d[1]);
      return { a, e, u: d, ok: q.z < 1 && l > 10, n: l > 0 ? [d[0] / l, d[1] / l] : [0, 0], lw: LEN * k };
    });
    return { p, ax, k, pos: pos.clone() };
  }
  function gzHit(px, py) {
    const [w, h] = frameWH(), g = gizmo(w, h); if (!g) return -1;
    if (Math.abs(px - g.p[0]) <= 9 && Math.abs(py - g.p[1]) <= 9) return 3;
    let best = -1, bd = 8;
    g.ax.forEach((a, k) => {
      if (!a.ok) return;
      const ux = a.u[0], uy = a.u[1], t = Math.max(0, Math.min(1, ((px - g.p[0]) * ux + (py - g.p[1]) * uy) / (ux * ux + uy * uy)));
      if (t < 0.25) return;
      const d = Math.hypot(g.p[0] + ux * t - px, g.p[1] + uy * t - py); if (d < bd) { bd = d; best = k; }
    });
    return best;
  }
  // la luz donde quedó: de su posición salen su dirección (en el marco de la luz del turntable) y su distancia
  function lightFromPos(li, pos) {
    const dir = pos.clone().sub(L.c), len = dir.length(); if (len < 1e-9) return;
    if (li.type !== 'dir') li.d = Math.max(0.02, Math.min(500, len / Math.max(L.r, 0.01)));
    dir.divideScalar(len);
    li.el = Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180 / Math.PI;
    li.az = ((Math.atan2(dir.x, dir.z) * 180 / Math.PI - angles().light) % 360 + 540) % 360 - 180;
    aboveFloor(li);
  }
  function gzDrag(e) {
    // siempre desde donde estaba al empezar a arrastrar (lineal); Shift: fino
    const g0 = td.gz, li = P.lights[L.lsel]; if (!li) return;
    if (e.shiftKey !== td.fine) { td.fine = e.shiftKey; td.x0 = e.clientX - (e.clientX - td.x0) * (td.fine ? 4 : 0.25); td.y0 = e.clientY - (e.clientY - td.y0) * (td.fine ? 4 : 0.25); }
    const f = td.fine ? 0.25 : 1, dx = (e.clientX - td.x0) * f, dy = (e.clientY - td.y0) * f;
    const pos = g0.pos.clone();
    if (td.axis === 3) {
      const q = cam.quaternion;
      pos.addScaledVector(new THREE.Vector3(1, 0, 0).applyQuaternion(q), dx * g0.k).addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(q), -dy * g0.k);
    } else {
      const a = g0.ax[td.axis], uu = a.u[0] * a.u[0] + a.u[1] * a.u[1]; if (uu < 1) return;
      pos.addScaledVector(a.a, (dx * a.u[0] + dy * a.u[1]) / uu * a.lw);
    }
    lightFromPos(li, pos); lightsMoved();
  }
  function gzHover(e) {
    if (L.tool !== 'light' || P.lmode !== 'move' || td) return;
    const r = el.frame.getBoundingClientRect(), hot = gzHit(e.clientX - r.left, e.clientY - r.top);
    if (hot !== (L.gzHot ?? -1)) { L.gzHot = hot; el.canvas.style.cursor = hot >= 0 ? 'move' : ''; overlay(); }
  }
  function lightHit(e) {
    const r = el.frame.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top, [w, h] = frameWH();
    let best = -1, bd = 14;
    L.lights.forEach(({ obj }, i) => { const v = obj.position.clone().project(cam); if (v.z > 1 || v.z < -1) return; const d = Math.hypot((v.x + 1) / 2 * w - px, (1 - v.y) / 2 * h - py); if (d < bd) { bd = d; best = i; } });
    return best;
  }

  // ---------- el modelo: unidades, eje arriba, de frente, en el piso y centrado, offset ----------
  function upAuto(m) {
    const ext = m.info.ext;
    if (['glb', 'gltf', 'fbx', 'usd', 'usda', 'usdc', 'usdz', 'abc'].includes(ext)) return 'y';
    const b = new THREE.Box3().setFromObject(m.object), s = b.getSize(new THREE.Vector3());
    const onY = Math.abs(b.min.y) < s.y * 0.05, onZ = Math.abs(b.min.z) < s.z * 0.05, yC = Math.abs(b.min.y + b.max.y) < s.y * 0.35;
    return !onY && onZ && yC && s.z > s.y * 0.6 ? 'z' : 'y';
  }
  function boundsOf(obj) {
    const b = new THREE.Box3();
    obj.updateMatrixWorld(true);
    obj.traverse(o => {
      if (!o.visible || !(o.isMesh || o.isPoints) || !o.geometry?.attributes?.position) return;
      o.geometry.computeBoundingBox?.();
      const gb = o.geometry.boundingBox; if (!gb || gb.isEmpty()) return;
      b.union(gb.clone().applyMatrix4(o.matrixWorld));
    });
    return b;
  }
  function place() {
    const m = M(); if (!m) return;
    if (!m.upAuto) m.upAuto = upAuto(m);
    const up = P.up === 'auto' ? m.upAuto : P.up, p = m.pivot;
    p.rotation.set(0, 0, 0); p.scale.setScalar(1); p.position.set(0, 0, 0);
    if (up === 'z') p.rotation.x = -Math.PI / 2; else if (up === '-z') p.rotation.x = Math.PI / 2; else if (up === 'x') p.rotation.z = Math.PI / 2;
    p.rotation.order = 'YXZ'; m.root.rotation.set(0, (+P.yaw || 0) * Math.PI / 180, 0);
    m.root.position.set(0, 0, 0); m.root.updateMatrixWorld(true);
    // unidades: Auto por el tamaño (un auto de 450 está en cm, de 4500 en mm)
    let k = +P.units;
    if (!(k > 0)) { const s0 = boundsOf(m.root).getSize(new THREE.Vector3()), mx = Math.max(s0.x, s0.y, s0.z); k = mx > 2000 ? 0.001 : mx > 50 ? 0.01 : 1; }
    L.fileUnit = k; p.scale.setScalar(k); m.root.updateMatrixWorld(true);
    let b = boundsOf(m.root);
    if (b.isEmpty()) b = new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    const c = b.getCenter(new THREE.Vector3());
    if (P.ground) m.root.position.set(-c.x, -b.min.y, -c.z);
    m.root.updateMatrixWorld(true);
    const bb = boundsOf(m.root), s = bb.isEmpty() ? new THREE.Vector3(1, 1, 1) : bb.getSize(new THREE.Vector3());
    L.c.copy(bb.isEmpty() ? new THREE.Vector3() : bb.getCenter(new THREE.Vector3())); L.r = Math.max(s.length() / 2, 0.01); L.size = s;
    L.floorY = bb.isEmpty() ? 0 : bb.min.y;
    L.off.set(+P.offX || 0, +P.offY || 0, +P.offZ || 0);
    m.root.position.add(L.off); m.root.updateMatrixWorld(true);
    L.mc = L.c.clone().add(L.off);
    m.upUsed = up; m.unit = k; m.bounds = bb.clone().translate(L.off);
    shadow(); refs();
    lightsUpdate(); sunUpdate((P.rot + angles().light) * Math.PI / 180);
    camApply(); dirty();
    if (L.ptBuilt) ptRebuild();
  }

  // ---------- cámara: el rig del turntable o la libre (OrbitRig del visor) ----------
  function rigCam(f = L.frame, c = cam) {
    const a = angles(f), vf = vfov() * Math.PI / 180, hf = 2 * Math.atan(Math.tan(vf / 2) * LK_ASPECT);
    const d = L.r / Math.tan(Math.min(vf, hf) / 2) / Math.max(0.1, P.fill);
    const e = P.elev * Math.PI / 180, th = a.orbit * Math.PI / 180;
    c.fov = vfov(); c.aspect = LK_ASPECT; c.near = Math.max(d / 500, 0.001); c.far = d * 200;
    // el target: el centro del modelo, más arriba / abajo (tgtY) y a izquierda / derecha de la cámara (tgtX), en metros
    const rx = Math.cos(th), rz = -Math.sin(th), tx = +P.tgtX || 0, ty = +P.tgtY || 0;
    const t = new THREE.Vector3(L.c.x + rx * tx, L.c.y + ty, L.c.z + rz * tx);
    c.position.set(t.x + d * Math.cos(e) * Math.sin(th), t.y + d * Math.sin(e), t.z + d * Math.cos(e) * Math.cos(th));
    c.up.set(0, 1, 0); c.lookAt(t); c.updateProjectionMatrix(); c.updateMatrixWorld(true);
    return d;
  }
  // la cámara de este cuadro: el turntable en Lookdev (si no se movió), si no la libre del visor
  function camApply() {
    if (look() && !L.free && M()) rigCam();
    else {
      cam.fov = look() ? vfov() : 40;
      const [w, h] = frameWH(); cam.aspect = look() ? LK_ASPECT : Math.max(1, w) / Math.max(1, h);
      rig.apply();
    }
    refsPlace();
  }
  // se movió la vista en Lookdev: la cámara queda libre, con el rig del visor arrancando donde estaba el turntable
  function goFree() {
    if (!look() || L.free) return;
    L.free = true;
    const off = cam.position.clone().sub(L.c), d = Math.max(off.length(), 1e-6);
    rig.center = [L.c.x, L.c.y, L.c.z]; rig.radius = L.r; rig.distance = d;
    rig.pitch = Math.asin(Math.max(-1, Math.min(1, off.y / d))); rig.yaw = Math.atan2(off.x, off.z);
    ctx.onFree?.(true); status();
  }
  // la cámara movida a mano pasa a ser la del turntable (la vista master): de ella salen el ángulo de arranque, la altura,
  // el zoom y el target; el lente queda
  function useView() {
    if (!look() || !L.free || !M()) return false;
    const r1 = (v, n = 1) => Math.round(v * 10 ** n) / 10 ** n;
    const vf = vfov() * Math.PI / 180, hf = 2 * Math.atan(Math.tan(vf / 2) * LK_ASPECT);
    const prog = angles().orbit - (+P.ttStart || 0), th = rig.yaw;
    P.ttStart = r1((((th * 180 / Math.PI - prog) % 360) + 540) % 360 - 180);
    P.elev = r1(Math.max(-30, Math.min(80, rig.pitch * 180 / Math.PI)));
    P.fill = r1(Math.max(0.1, Math.min(10, L.r / Math.tan(Math.min(vf, hf) / 2) / Math.max(1e-6, rig.distance))), 3);
    const dx = rig.center[0] - L.c.x, dy = rig.center[1] - L.c.y, dz = rig.center[2] - L.c.z;
    P.tgtY = r1(dy, 3); P.tgtX = r1(dx * Math.cos(th) - dz * Math.sin(th), 3);
    L.free = false; ctx.onFree?.(false); ctx.save();
    camApply(); env(); lightsUpdate(); refsPlace();
    if (P.engine === 'pt' && L.ptBuilt) ptMoved(true); else dirty();
    status();
    return true;
  }
  function back() {
    if (!L.free) return;
    L.free = false; ctx.onFree?.(false); camApply();
    if (P.engine === 'pt' && L.ptBuilt) ptMoved(true); else dirty();
  }
  // el visor movió la cámara (cualquier modo)
  function moved() {
    cam.updateMatrixWorld(true);
    if (P.engine === 'pt' && L.ptBuilt) { clearTimeout(L.keyT); ptMoved(false); L.keyT = setTimeout(() => ptMoved(true), 120); }
    else dirty();
    overlay(); status();
  }

  // ---------- referencias: chrome, gris 18 %, ColorChecker (hijas de la cámara, fijas en pantalla) ----------
  function refs() {
    if (L.refs) { cam.remove(L.refs); L.refs.traverse(o => { if (o.isMesh) o.geometry.dispose(); }); }
    const g = new THREE.Group(); g.name = 'refs';
    const sph = new THREE.SphereGeometry(0.5, 64, 32);
    const chrome = new THREE.Mesh(sph, ws(new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0 }))); chrome.name = 'chrome';
    const grey = new THREE.Mesh(sph.clone(), ws(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.18, 0.18, 0.18), metalness: 0, roughness: 0.85 }))); grey.name = 'grey';
    const chart = new THREE.Group(); chart.name = 'chart';
    const patch = (c) => ws(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: c, emissiveIntensity: 1, roughness: 1, metalness: 0 }));
    const pw = 1, gap = 0.12, bk = new THREE.Mesh(new THREE.PlaneGeometry(6 * pw + 7 * gap, 4 * pw + 5 * gap), patch(new THREE.Color(0.012, 0.012, 0.012)));
    chart.add(bk);
    LK_CHART.forEach(([r, gg, b], i) => {
      const mm = new THREE.Mesh(new THREE.PlaneGeometry(pw, pw), patch(new THREE.Color(r / 255, gg / 255, b / 255).convertSRGBToLinear()));
      mm.position.set((i % 6 - 2.5) * (pw + gap), (1.5 - Math.floor(i / 6)) * (pw + gap), 0.001); chart.add(mm);
    });
    g.add(chrome, grey, chart);
    L.refs = g; cam.add(g); if (!cam.parent) scene.add(cam);
    refsPlace();
  }
  function refsPlace() {
    if (!L.refs) return;
    const D = Math.max(cam.near * 4, 0.05) * 8;
    const hh = D * Math.tan(cam.fov * Math.PI / 360), hw = hh * LK_ASPECT, u = hh * 2;
    const ball = u * 0.11, m = u * 0.035, lift = burnBottom() * u;
    const [chrome, grey, chart] = L.refs.children;
    chrome.scale.setScalar(ball); grey.scale.setScalar(ball);
    chart.scale.setScalar(u * 0.032);
    const cw = (6 + 7 * 0.12) * u * 0.032, ch = (4 + 5 * 0.12) * u * 0.032;
    chart.position.set(hw - m - cw / 2, -hh + lift + m + ch / 2, -D);
    grey.position.set(hw - m - cw - m - ball / 2, -hh + lift + m + ball / 2, -D);
    chrome.position.set(hw - m - cw - m - ball - m * 0.6 - ball / 2, -hh + lift + m + ball / 2, -D);
    const on = look() && P.refsOn !== false;
    chrome.visible = P.chrome && on; grey.visible = P.grey && on; chart.visible = P.chart && on;
    L.refs.updateMatrixWorld(true);
  }

  // ---------- sombra de contacto ----------
  // Raster: la silueta del modelo vista desde arriba, desenfocada, en un plano en el piso. Path trace: un piso gris 18 %
  // con las sombras de verdad.
  function shadow() {
    if (L.shadowR) { scene.remove(L.shadowR); L.shadowR.material.map && L.shadowR.material.map.dispose(); L.shadowR = null; }
    if (L.shadowPT) { scene.remove(L.shadowPT); L.shadowPT = null; }
    const m = M(); if (!m) return;
    const s = L.size, R = Math.max(s.x, s.z) * 0.75 + L.r * 0.3, N = 256;
    const oc = new THREE.OrthographicCamera(-R, R, R, -R, 0.001, s.y * 4 + 1 + Math.abs(+P.offY || 0));
    const mc = L.mc, y0 = L.floorY + (+P.offY || 0);
    oc.position.set(mc.x, y0 + s.y * 2 + 0.5, mc.z); oc.up.set(0, 0, -1); oc.lookAt(mc.x, y0, mc.z);
    const t = new THREE.WebGLRenderTarget(N, N);
    const hide = []; scene.traverse(o => { if (o.visible && (o.isLine || o.isLineSegments || o.name === 'lkd-lshadow' || o === L.refs)) { hide.push(o); o.visible = false; } });
    const keep = { bg: scene.background, env: scene.environment, ov: scene.overrideMaterial };
    scene.background = new THREE.Color(1, 1, 1); scene.environment = null; scene.overrideMaterial = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });
    renderer.setRenderTarget(t); renderer.clear(); renderer.render(scene, oc); renderer.setRenderTarget(null);
    scene.background = keep.bg; scene.environment = keep.env; scene.overrideMaterial.dispose(); scene.overrideMaterial = keep.ov;
    hide.forEach(o => { o.visible = true; });
    const px = new Uint8Array(N * N * 4); renderer.readRenderTargetPixels(t, 0, 0, N, N, px); t.dispose();
    const c0 = document.createElement('canvas'); c0.width = c0.height = N; const x0 = c0.getContext('2d'), id = x0.createImageData(N, N);
    for (let i = 0; i < N * N; i++) { const v = 255 - px[i * 4]; id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = 0; id.data[i * 4 + 3] = v; }
    x0.putImageData(id, 0, 0);
    const c1 = document.createElement('canvas'); c1.width = c1.height = N; const x1 = c1.getContext('2d');
    x1.filter = `blur(${Math.round(N * 0.025)}px)`; x1.globalAlpha = 0.75; x1.drawImage(c0, 0, 0);
    x1.filter = `blur(${Math.round(N * 0.008)}px)`; x1.globalAlpha = 0.5; x1.drawImage(c0, 0, 0);
    const tex = new THREE.CanvasTexture(c1); tex.flipY = true;
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(2 * R, 2 * R), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
    pl.rotation.x = -Math.PI / 2; pl.position.set(mc.x, L.floorY - 0.002 * L.r, mc.z); pl.renderOrder = -1; pl.name = 'lkd-shadow';
    // la sombra de contacto apenas abajo del piso del modelo: si el modelo trae su propio piso, éste la tapa
    L.shadowR = pl; scene.add(pl);
    const big = L.r * 60;
    const pt = new THREE.Mesh(new THREE.PlaneGeometry(big, big), new THREE.MeshStandardMaterial({ color: new THREE.Color(0.18, 0.18, 0.18), roughness: 0.9, metalness: 0 }));
    pt.rotation.x = -Math.PI / 2; pt.position.set(L.c.x, L.floorY - 0.002 * L.r, L.c.z); pt.name = 'lkd-shadowpt';
    L.shadowPT = pt;
    shadowVis();
  }
  function shadowVis() {
    if (L.shadowR) L.shadowR.visible = P.shadow && P.engine !== 'pt';
    if (L.shadowPT) { const on = P.shadow && P.engine === 'pt'; if (on && !L.shadowPT.parent) scene.add(L.shadowPT); if (!on && L.shadowPT.parent) scene.remove(L.shadowPT); }
    if (L.lshadow) L.lshadow.visible = L.lshadow.visible && P.shadow && P.engine !== 'pt';
  }

  // ---------- tamaño del cuadro: 16:9 en Lookdev, toda la vista si no ----------
  function fit() {
    const box = el.box, fr = el.frame;
    const bw = box.clientWidth, bh = box.clientHeight;
    if (bw < 10 || bh < 10) return;
    let w = bw, h = bh;
    if (look()) { const pw = bw - 20, ph = bh - 20; w = pw; h = pw / LK_ASPECT; if (h > ph) { h = ph; w = ph * LK_ASPECT; } }
    w = Math.floor(w); h = Math.floor(h);
    fr.style.width = w + 'px'; fr.style.height = h + 'px';
    fr.classList.toggle('lk', look());
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (P.engine === 'pt') {
      // el path tracer: 1280 de ancho (escalado en pantalla)
      const W = 1280, H = Math.round(W * h / w), cur = renderer.getSize(new THREE.Vector2());
      if (cur.x !== W || cur.y !== H || renderer.getPixelRatio() !== 1) { renderer.setPixelRatio(1); renderer.setSize(W, H, false); if (L.tracer) L.tracer.reset(); }
    } else { renderer.setPixelRatio(dpr); renderer.setSize(w, h, false); }
    el.burn.width = Math.round(w * dpr); el.burn.height = Math.round(h * dpr);
    el.ov.setAttribute('viewBox', `0 0 ${w} ${h}`);
    camApply(); dirty();
  }

  // ---------- dibujo: una pasada por cuadro (main.js la llama). Devuelve si hace falta otra ----------
  function draw() {
    if (L.pbBusy) return false;
    let more = false;
    if (L.playing) {
      const f = Math.floor(L.f0 + (performance.now() - L.t0) / 1000 * fps());
      setFrame(((f - 1) % lkAllN(P)) + 1, true); more = true;
    }
    camApply();
    const m = M();
    if (P.engine === 'pt' && m) {
      if (L.ptBuilt && L.tracer) {
        const tr = L.tracer;
        tr.pausePathTracing = tr.samples >= P.spp;
        try { ptSample(); } catch (e) { console.error(e); }
        if (!el.prog.hidden && !tr.isCompiling) prog(null);
        if (tr.samples < P.spp) more = true;
      } else rasterDraw();
    } else if (L.dirty || ctx.animating()) {
      L.accN = 0; rasterDraw();
      if (P.hq && m && !L.playing && !ctx.animating()) more = true;
    } else if (P.hq && m && !L.playing && L.accN < hqN()) {
      hqStep();
      if (L.accN < hqN()) more = true;
    } else if (!m) rasterDraw();
    L.dirty = false;
    burnPreview(); overlay(); status();
    if (L.tool === 'pixel' && L.px) { const now = performance.now(); if (now - L.pxT > 200) { L.pxT = now; pxUI(); } }
    return more;
  }
  function status() {
    const m = M();
    let t = '';
    if (P.engine === 'pt' && L.tracer && L.ptBuilt && m) { const n = Math.floor(L.tracer.samples); t = `Path trace ${n >= P.spp ? 'done' : n < L.tracer.minSamples ? 'preview' : 'rendering'} ${n} / ${P.spp}`; }
    else if (P.hq && m) t = L.playing || ctx.animating() ? 'Max quality (when still)' : `Max quality ${L.accN >= hqN() ? 'done' : L.accN} / ${hqN()}`;
    if (look() && L.free) t += ' · free camera';
    ctx.onStatus?.(t);
  }
  function setFrame(f, playing) {
    f = Math.max(1, Math.min(lkAllN(P), Math.round(f)));
    if (f === L.frame && !playing) return;
    L.frame = f; ctx.onFrame?.(f);
    env(); camApply();
    if (P.engine === 'pt' && L.ptBuilt) ptMoved(true); else dirty();
  }
  function play(on = !L.playing) {
    L.playing = !!on && !!M() && look();
    if (L.playing) { if (L.frame >= lkAllN(P)) L.frame = 1; L.f0 = L.frame; L.t0 = performance.now(); }
    ctx.onPlay?.(L.playing); ctx.redraw();
  }

  // ---------- path tracer ----------
  async function ptLib() {
    if (!L.ptLib) { const [gpt, bvh] = await Promise.all([import('three-gpu-pathtracer'), import('three-mesh-bvh')]); L.ptLib = { gpt, bvh }; }
    return L.ptLib;
  }
  function prog(p) {
    el.prog.hidden = !p; if (!p) return;
    el.progT.textContent = p.t; el.progB.style.width = (Math.max(0, Math.min(1, p.f)) * 100).toFixed(1) + '%';
  }
  const paint = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
  // el BVH en otro hilo (js/bvh-worker.js), con lo que ya armó
  let bvhWorker = null;
  const BVH_WORKER = {
    generate(geometry, options) {
      return new Promise((res, rej) => {
        if (!bvhWorker) bvhWorker = new Worker(new URL('./bvh-worker.js', import.meta.url), { type: 'module' });
        const w = bvhWorker, { onProgress, ...opts } = options, pos = geometry.attributes.position.array.slice(), idx = geometry.index ? geometry.index.array.slice() : null;
        w.onmessage = (e) => {
          const d = e.data;
          if (d.progress !== undefined) { if (onProgress) onProgress(d.progress); return; }
          if (d.error) { rej(new Error(d.error)); return; }
          res(L.ptLib.bvh.MeshBVH.deserialize(d.serialized, geometry, { setIndex: false }));
        };
        w.onerror = (e) => { e.preventDefault(); rej(new Error(e.message || 'the BVH worker did not start')); };
        w.postMessage({ base: new URL('../', import.meta.url).href, position: pos, index: idx, options: opts }, idx ? [pos.buffer, idx.buffer] : [pos.buffer]);
      });
    },
    dispose() { if (bvhWorker) { bvhWorker.terminate(); bvhWorker = null; } },
  };
  // lo que no va al path tracer: la grilla, la caja de selección, la sombra del raster
  function ptHide(on) { ctx.helpers().forEach(o => { if (on) { o.userData.ptVis = o.visible; o.visible = false; } else if (o.userData.ptVis !== undefined) { o.visible = o.userData.ptVis; delete o.userData.ptVis; } }); }
  async function ptRebuild() {
    if (P.engine !== 'pt') { if (L.ptBuilt) L.ptStale = true; return; }
    if (!M() || L.ptBusy) return;
    L.ptBusy = true; L.ptStale = false;
    try {
      prog({ f: 0.02, t: 'Loading the path tracer…' }); await paint();
      const { gpt } = await ptLib();
      if (!L.tracer) {
        const tr = new gpt.WebGLPathTracer(renderer);
        tr.renderDelay = 80; tr.fadeDuration = 0; tr.minSamples = 2; tr.dynamicLowRes = true; tr.lowResScale = 0.25; tr.rasterizeScene = false;
        tr.textureSize.set(2048, 2048); tr.tiles.set(2, 2);
        const dn = new FullScreenQuad(new gpt.DenoiseMaterial({ map: null, blending: THREE.NoBlending, premultipliedAlpha: renderer.getContextAttributes().premultipliedAlpha }));
        tr.renderToCanvasCallback = (target, r, quad) => {
          const ac = r.autoClear; r.autoClear = false;
          if (P.dn) { const mm = dn.material; mm.map = target.texture; mm.sigma = 5; mm.threshold = 0.03; mm.kSigma = 1; mm.opacity = quad.material.opacity; dn.render(r); } else quad.render(r);
          r.autoClear = ac;
        };
        try { tr.setBVHWorker(BVH_WORKER); L.ptWorker = true; } catch (e) { console.warn('BVH worker', e); }
        L.dnQuad = dn; L.tracer = tr;
      }
      shadowVis(); env(); fit();
      let tris = 0; scene.traverseVisible(o => { if (o.isMesh && o.geometry) { const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
      prog({ f: 0.1, t: `Joining ${Math.round(tris).toLocaleString('en-US')} triangles…` }); await paint();
      L.tracer.bounces = P.bounces;
      ptHide(true);
      try {
        let async = !!L.ptWorker;
        if (async) {
          try { await L.tracer.setSceneAsync(scene, cam, { onProgress: (p) => prog({ f: 0.15 + 0.8 * p, t: `Building the BVH… ${Math.round(p * 100)} %` }) }); }
          catch (e) { console.warn('BVH worker', e); async = false; }
        }
        if (!async) { prog({ f: 0.5, t: 'Building the BVH (the page stops for a moment)…' }); await paint(); L.tracer.setScene(scene, cam); }
      } finally { ptHide(false); }
      prog({ f: 0.97, t: 'Compiling the shaders…' });
      L.ptBuilt = true; L.ptMats = false;
    } catch (e) { console.error(e); toast('Path tracer: ' + (e.message || e), true); prog(null); }
    finally { L.ptBusy = false; if (!L.ptBuilt) prog(null); ctx.onGpu?.(); ctx.redraw(); }
  }
  function gpuClear() {
    if (L.ptBusy) { toast('Wait until the build ends', true); return; }
    if (L.tracer) { try { L.tracer.dispose(); } catch (e) { console.warn('path tracer dispose', e); } }
    if (L.dnQuad) { L.dnQuad.material.dispose(); L.dnQuad.dispose(); L.dnQuad = null; }
    if (L.rtP) { L.rtP.dispose(); L.rtP = null; }
    BVH_WORKER.dispose();
    L.tracer = null; L.ptWorker = false; L.ptBuilt = false; L.ptStale = false; prog(null);
    toast(P.engine === 'pt' ? 'GPU cache cleared: building the path tracer again' : 'GPU cache cleared: Path trace builds it again');
    ctx.onGpu?.();
    if (P.engine === 'pt') ptRebuild(); else dirty();
  }
  function ptMoved(refit) {
    if (!L.tracer || !L.ptBuilt) return;
    const tr = L.tracer;
    if (refit && L.refs && look()) {
      scene.updateMatrixWorld(true);
      try {
        const res = tr._generator.generate(), mm = tr._pathTracer.material;
        if (res.bvhChanged) { const a = res.geometry.attributes; mm.bvh.updateFrom(res.bvh); mm.attributesArray.updateFrom(a.normal, a.tangent, a.uv, a.color); }
        if (res.needsMaterialIndexUpdate) mm.materialIndexAttribute.updateFrom(res.geometry.attributes.materialIndex);
      } catch (e) { console.error(e); }
    }
    tr.updateCamera(); tr.updateEnvironment(); if (L.lights.length || L.sun) tr.updateLights(); ctx.redraw();
  }
  function engine(e) {
    P.engine = e === 'pt' ? 'pt' : 'raster'; ctx.save(); L.accN = 0;
    shadowVis(); env(); fit();
    if (P.engine === 'pt') {
      if (L.ptBuilt && L.tracer && !L.ptStale && !L.ptBusy) {
        const tr = L.tracer; tr.bounces = P.bounces;
        try { if (L.ptMats) { tr.updateMaterials(); L.ptMats = false; } tr.updateLights(); ptMoved(true); tr.reset(); } catch (err) { console.error(err); L.ptBuilt = false; ptRebuild(); }
        ctx.redraw();
      } else { L.ptBuilt = false; ptRebuild(); }
    } else { prog(null); dirty(); }
    ctx.onGpu?.();
  }
  // los materiales cambiaron (modo de vista, una textura): el path tracer los vuelve a leer
  function materialsChanged() {
    if (P.engine === 'pt' && L.ptBuilt && L.tracer) { try { L.tracer.updateMaterials(); } catch (e) { console.error(e); } ctx.redraw(); }
    else { if (L.ptBuilt) L.ptMats = true; dirty(); }
  }

  // ---------- Measure ----------
  function pick(cx, cy) { const h = hitModel(cx, cy); return h ? h.point.clone() : null; }
  function measureClick(cx, cy) {
    const p = pick(cx, cy), m = M(); if (!p || !m) { toast('Click on the model'); return; }
    const loc = m.root.worldToLocal(p.clone());
    if (!L.mA || L.mB) { L.mA = loc; L.mB = null; } else L.mB = loc;
    overlay();
  }
  function overlay() {
    const [w, h] = frameWH(), m = M();
    let s = '';
    el.mpop.hidden = true;
    if (L.tool === 'measure' && L.mA && m) {
      const to = (pl) => { const v = m.root.localToWorld(pl.clone()).project(cam); return v.z < 1 ? [(v.x + 1) / 2 * w, (1 - v.y) / 2 * h] : null; };
      const a = to(L.mA), b = L.mB && to(L.mB);
      if (a && b) s += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}"/>`;
      for (const q of [a, b]) if (q) s += `<circle cx="${q[0]}" cy="${q[1]}" r="4.5"/>`;
      if (a && b) {
        const d = m.root.localToWorld(L.mA.clone()).distanceTo(m.root.localToWorld(L.mB.clone()));
        el.md.textContent = `${d.toFixed(3)} m · ${(d * 100).toFixed(1)} cm`;
        el.mpop.hidden = false;
        el.mpop.style.left = Math.min(w - 10, Math.max(10, (a[0] + b[0]) / 2)) + 'px'; el.mpop.style.top = Math.min(h - 10, Math.max(10, (a[1] + b[1]) / 2)) + 'px';
      }
    }
    if (m) s += lightsOverlay(w, h);
    const Px = L.px;
    if (L.tool === 'pixel' && Px && Px.a && Px.b && (Math.abs(Px.a[0] - Px.b[0]) > 1 || Math.abs(Px.a[1] - Px.b[1]) > 1)) {
      s += `<rect class="lkpx" x="${Math.min(Px.a[0], Px.b[0])}" y="${Math.min(Px.a[1], Px.b[1])}" width="${Math.abs(Px.a[0] - Px.b[0])}" height="${Math.abs(Px.a[1] - Px.b[1])}"/>`;
    }
    el.ov.innerHTML = s;
  }

  // ---------- Pixel analyzer (como el de Nuke) ----------
  const LUM_AP1 = [0.2722287, 0.6740818, 0.0536895];
  function pxRead(x0, y0, x1, y1) {
    const avg = P.engine !== 'pt' && L.accN > 0 && L.rtA, t = P.engine === 'pt' ? L.rtP : avg ? L.rtA : L.rtB; if (!t) return null;
    const [fw, fh] = frameWH(), sx = t.width / fw, sy = t.height / fh;
    let ax = Math.floor(Math.min(x0, x1) * sx), bx = Math.ceil(Math.max(x0, x1) * sx), ay = Math.floor(Math.min(y0, y1) * sy), by = Math.ceil(Math.max(y0, y1) * sy);
    ax = Math.max(0, Math.min(t.width - 1, ax)); bx = Math.max(ax + 1, Math.min(t.width, bx)); ay = Math.max(0, Math.min(t.height - 1, ay)); by = Math.max(ay + 1, Math.min(t.height, by));
    const w = bx - ax, h = by - ay, buf = new Uint16Array(w * h * 4);
    try { renderer.readRenderTargetPixels(t, ax, t.height - by, w, h, buf); } catch (e) { console.error(e); return null; }
    const g = r3ExpGain(P.ev), k = avg ? 1 / L.accN : 1, pt = P.engine === 'pt', out = [], f = THREE.DataUtils.fromHalfFloat;
    for (let i = 0; i < w * h; i++) {
      let c = [f(buf[i * 4]) * k, f(buf[i * 4 + 1]) * k, f(buf[i * 4 + 2]) * k];
      const a = f(buf[i * 4 + 3]) * k;
      if (pt) { if (a > 1e-4) c = c.map(v => v / a); c = r3M3(R3_709_TO_AP1, c); }
      else if (gradOn() && a > 1e-4 && a < 1) c = c.map(v => v / a);
      out.push(c.map(v => v * g));
    }
    return out;
  }
  function pxIn(ap1) {
    if (P.pxSpace === 'lin709') return r3M3(R3_AP1_TO_709, ap1);
    if (P.pxSpace === 'disp') return r3ViewPixel(ap1, curView(), 1).map(v => v * 255);
    return ap1;
  }
  const pxLum = (ap1) => LUM_AP1[0] * ap1[0] + LUM_AP1[1] * ap1[1] + LUM_AP1[2] * ap1[2];
  function pxRows() {
    const Px = L.px; if (!Px || L.tool !== 'pixel') return null;
    const rows = [];
    const row = (name, ap1, sw) => { const v = pxIn(ap1), l = P.pxSpace === 'acescg' ? pxLum(ap1) : 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; rows.push([name, [...v, l], sw || ap1]); };
    if (Px.cur) { const p = pxRead(Px.cur[0], Px.cur[1], Px.cur[0] + 0.5, Px.cur[1] + 0.5); if (p && p.length) row('Current', p[0]); }
    if (Px.a && Px.b && (Math.abs(Px.a[0] - Px.b[0]) > 1 || Math.abs(Px.a[1] - Px.b[1]) > 1)) {
      const px = pxRead(Px.a[0], Px.a[1], Px.b[0], Px.b[1]);
      if (px && px.length) {
        const avg = [0, 0, 0], mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
        let lmin = null, lmax = null;
        for (const c of px) { for (let k = 0; k < 3; k++) { avg[k] += c[k]; mn[k] = Math.min(mn[k], c[k]); mx[k] = Math.max(mx[k], c[k]); } const l = pxLum(c); if (!lmin || l < lmin[0]) lmin = [l, c]; if (!lmax || l > lmax[0]) lmax = [l, c]; }
        row('Average', avg.map(v => v / px.length)); row('Min', mn, lmin[1]); row('Max', mx, lmax[1]);
        Px.n = px.length;
      }
    } else Px.n = 0;
    return rows;
  }
  function pxUI() {
    el.pxa.hidden = L.tool !== 'pixel';
    if (el.pxa.hidden) return;
    const rows = pxRows() || [], d = P.pxSpace === 'disp' ? 0 : 4;
    el.pxt.innerHTML = rows.map(([n, v, sw]) => { const s = r3ViewPixel(sw, curView(), 1).map(x => Math.round(x * 255)); return `<tr><th>${n}</th><td><i style="background:rgb(${s.join(',')})"></i></td>${v.map((x, k) => `<td class="c${k}">${Number.isFinite(x) ? x.toFixed(d) : '–'}</td>`).join('')}</tr>`; }).join('');
    el.pxn.textContent = L.px && L.px.n ? `Box: ${L.px.n.toLocaleString('en-US')} px · values ${P.pxSpace === 'disp' ? 'after the Viewer (8 bit)' : 'scene linear, with the exposure'}` : 'Hover the view; drag a box for its average, min and max';
  }

  // ---------- herramientas: Navigate, Measure, Light, Pixel analyzer ----------
  function tool(t) {
    L.tool = M() || t === 'nav' ? t : 'nav';
    if (L.tool !== 'measure') { L.mA = L.mB = null; }
    if (L.tool !== 'pixel') L.px = null;
    el.canvas.classList.toggle('measuring', L.tool !== 'nav');
    pxUI(); overlay();
    return L.tool;
  }
  const framePt = (e) => { const r = el.frame.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  // el botón izquierdo (sin Alt) es de la herramienta; el resto sigue navegando (js/nav.js)
  let td = null;
  function toolDown(e) {
    if (!M() || e.button !== 0 || e.altKey || L.tool === 'nav') return false;
    td = { act: null, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY };
    if (L.tool === 'light' && P.lmode === 'move') {
      const r = el.frame.getBoundingClientRect(), ax = gzHit(e.clientX - r.left, e.clientY - r.top);
      if (L.playing) play(false);
      if (ax >= 0) { const [w, h] = frameWH(); td.act = 'gizmo'; td.axis = ax; td.gz = gizmo(w, h); td.fine = false; L.gzHot = ax; }
      else { const hit = lightHit(e); if (hit >= 0) { L.lsel = hit; ctx.onLights?.(); } else if (!P.lights.length) lightAdd('area'); td.act = 'none'; }
      overlay();
    } else if (L.tool === 'light') {
      const hit = lightHit(e); if (hit >= 0) { L.lsel = hit; ctx.onLights?.(); }
      td.act = hit >= 0 || P.lmode === 'orb' ? 'lorbit' : 'light';
      if (L.playing) play(false);
      if (td.act === 'light' && !lightAt(e.clientX, e.clientY, e.shiftKey)) toast('Click on the model where the highlight should be');
      if (td.act === 'lorbit' && !P.lights.length) lightAdd('area');
      overlay();
    } else if (L.tool === 'pixel') { td.act = 'pixel'; const p = framePt(e); L.px = Object.assign(L.px || {}, { a: p, b: p, cur: p }); pxUI(); overlay(); }
    else if (L.tool === 'measure') td.act = 'measure';
    return true;
  }
  function toolMove(e) {
    if (L.tool === 'pixel' && (!td || td.act === 'pixel')) {
      const p = framePt(e); L.px = L.px || {}; L.px.cur = p; if (td) L.px.b = p;
      const now = performance.now(); if (now - L.pxT > 30) { L.pxT = now; pxUI(); } overlay();
      if (td) return true;
    }
    if (!td) { gzHover(e); return false; }
    if (td.act === 'gizmo') { gzDrag(e); return true; }
    if (td.act === 'none') return true;
    if (td.act === 'light') { lightAt(e.clientX, e.clientY, false); return true; }
    if (td.act === 'lorbit') {
      const dx = e.clientX - td.x, dy = e.clientY - td.y; td.x = e.clientX; td.y = e.clientY;
      const li = P.lights[L.lsel]; if (!li || (!dx && !dy)) return true;
      if (e.shiftKey) { if (li.type !== 'dir') li.d = Math.max(0.05, Math.min(500, li.d * Math.exp(dy * 0.01))); }
      else { li.az = ((li.az - dx * 0.4) % 360 + 540) % 360 - 180; li.el = Math.max(-89, Math.min(89, li.el - dy * 0.3)); }
      aboveFloor(li); lightsMoved(); return true;
    }
    return true;
  }
  function toolUp(e) {
    if (!td) return false;
    const t = td; td = null;
    if (t.act === 'measure' && Math.hypot(e.clientX - t.x0, e.clientY - t.y0) < 4) measureClick(e.clientX, e.clientY);
    if (t.act === 'pixel') pxUI();
    return true;
  }
  function pxLeave() { if (L.px && !td) { L.px.cur = null; pxUI(); } }
  function escape() {
    if (L.tool === 'measure' && L.mA) { L.mA = L.mB = null; overlay(); return true; }
    if (L.tool === 'pixel' && L.px && L.px.a) { L.px.a = L.px.b = null; pxUI(); overlay(); return true; }
    if (L.tool !== 'nav') { tool('nav'); return 'tool'; }
    return false;
  }

  // ---------- burn-in (las letras de VFX Shooting Sup) ----------
  function burnRows(f) {
    const F = P.fields, up = (t) => String(t).toUpperCase(), m = M();
    const top = [F.project && P.project, F.asset && (m?.info.name || '').replace(/\.[^.]+$/, '')].filter(Boolean).map(up).join('   ·   ');
    const r1 = [], r2 = [];
    if (F.hdri) r1.push([P.env === 'hdri' ? 'HDRI' : 'Sky', P.env === 'hdri' ? L.hdriName : L.envName]);
    if (F.rot) r1.push(['Rot', `${Math.round(P.rot)}°`]);
    if (F.ev) r1.push(['EV', (P.ev >= 0 ? '+' : '') + (+P.ev).toFixed(1)]);
    if (F.ev && Math.abs((+P.gamma || 1) - 1) > 1e-3) r1.push(['Gamma', (+P.gamma).toFixed(2)]);
    if (F.lens) r1.push(['Lens', `${P.lens} mm`]);
    if (F.film) r1.push(['Film', `${+P.film} mm`]);
    if (F.view) r1.push(['View', (R3_VIEWS.find(v => v[0] === curView()) || ['', ''])[1].replace(' (no tone map)', '')]);
    if (F.engine) r1.push(['Engine', P.engine === 'pt' ? 'Path trace' : 'Raster']);
    if (F.frame) r2.push(['Frame', `${String(lkFno(f)).padStart(4, '0')} / ${String(lkFno(lkAllN(P))).padStart(4, '0')}`]);
    if (F.pass) r2.push(['', f <= lkObjN(P) ? 'Model turns' : 'Light turns']);
    if (F.date) r2.push(['Date', new Date().toLocaleDateString('sv-SE')]);
    if (F.artist && P.artist) r2.push(['Artist', P.artist]);
    return { top, rows: [r1, r2].filter(r => r.length) };
  }
  function burnDraw(x, w, h, f) {
    const sty = LK_FONT[P.font] || LK_FONT.monitor, fam = getComputedStyle(document.documentElement).getPropertyValue(sty.css) || 'sans-serif';
    const fs = Math.max(8, Math.round(w * (LK_TEXT[P.text] || LK_TEXT.small))), pad = fs * 0.9, up = (t) => String(t).toUpperCase();
    const font = (wt, ff) => { x.font = `${wt} ${ff}px ${fam}`; x.letterSpacing = (sty.track * ff).toFixed(2) + 'px'; };
    const { top, rows } = burnRows(f);
    const gapL = 0.5, gapI = 1.8;
    const dW = () => Math.max(...'0123456789'.split('').map(d => x.measureText(d).width));
    const tw = (t) => { const dw = dW(); let ww = 0; for (const run of String(t).match(/\d+|\D+/g) || []) ww += /\d/.test(run[0]) ? dw * run.length : x.measureText(run).width; return ww; };
    const tdr = (t, cx, y) => {
      const dw = dW(), al = x.textAlign; x.textAlign = 'left';
      for (const run of String(t).match(/\d+|\D+/g) || []) {
        if (/\d/.test(run[0])) for (const d of run) { x.fillText(d, cx + (dw - x.measureText(d).width) / 2, y); cx += dw; }
        else { x.fillText(run, cx, y); cx += x.measureText(run).width; }
      }
      x.textAlign = al; return cx;
    };
    const rowW = (items, ff) => items.reduce((sum, [l, v], i) => { font(sty.w, ff); const lw = l ? x.measureText(up(l)).width + gapL * ff : 0; font(sty.wv, ff); return sum + lw + tw(up(v)) + (i ? gapI * ff : 0); }, 0);
    const fitF = (items, max) => { const ww = rowW(items, fs); return ww > max ? Math.max(6, Math.floor(fs * max / ww)) : fs; };
    const at = (ww) => P.align === 'center' ? (w - ww) / 2 : P.align === 'right' ? w - pad - ww : pad;
    const drawRow = (items, y, ff) => {
      let cx = at(rowW(items, ff)); x.textAlign = 'left';
      items.forEach(([l, v], i) => {
        if (i) cx += gapI * ff;
        if (l) { font(sty.w, ff); x.fillStyle = 'rgba(255,255,255,0.62)'; x.fillText(up(l), cx, y); cx += x.measureText(up(l)).width + gapL * ff; }
        font(sty.wv, ff); x.fillStyle = '#ffffff'; cx = tdr(up(v), cx, y);
      });
    };
    const bar = (y, hh) => { x.fillStyle = `rgba(0,0,0,${P.bars})`; x.fillRect(0, y, w, hh); };
    const one = (t, wt, max) => { let ff = fs; font(wt, ff); while (x.measureText(t).width > max && ff > 6) { ff -= 1; font(wt, ff); } };
    x.save(); x.textBaseline = 'middle';
    const lg = logoOn() ? logoBox(w, h) : null, th = Math.max(fs * 2.1, lg ? lg.h + fs * 0.6 : 0); bar(0, th);
    if (lg) logoDraw(x, w, h, { y: (th - lg.h) / 2 });
    const ctr = P.talign === 'center', lw = lg ? lg.w + fs : 0;
    const tx = ctr ? (lg && lg.pos === 'center' ? null : w / 2) : pad + (lg && lg.pos === 'left' ? lw : 0);
    x.fillStyle = '#ffffff';
    if (top && tx !== null) { x.textAlign = ctr ? 'center' : 'left'; one(top, sty.wv, ctr ? w * 0.46 : w * 0.7 - lw); x.fillText(top, tx, th / 2); }
    else if (top) { x.textAlign = 'left'; one(top, sty.wv, w * 0.4); x.fillText(top, pad, th / 2); }
    const tag = String(P.tag || 'LOOKDEV').trim().toUpperCase();
    if (P.fields.tag && tag) { x.textAlign = 'right'; one(tag, sty.wv, w * 0.26); x.fillText(tag, w - pad - (lg && lg.pos === 'right' ? lw : 0), th / 2); }
    if (rows.length) {
      const lh = fs * 1.7, bh = rows.length * lh + fs * 0.7; bar(h - bh, bh);
      rows.forEach((r, i) => drawRow(r, h - bh + fs * 0.35 + lh * (i + 0.5), fitF(r, w - 2 * pad)));
    }
    x.restore();
  }
  function burnBottom() {
    if (!P.burn || !look()) return 0;
    const n = burnRows(L.frame).rows.length; if (!n) return 0;
    const fs = (LK_TEXT[P.text] || LK_TEXT.small) * LK_ASPECT;
    return (n * 1.7 + 0.7) * fs;
  }
  function burnPreview() {
    const x = el.burn.getContext('2d'); x.clearRect(0, 0, el.burn.width, el.burn.height);
    const on = look() && M() && (P.burn || logoOn());
    el.burn.hidden = !on;
    if (!on) return;
    if (P.burn) burnDraw(x, el.burn.width, el.burn.height, L.frame); else logoDraw(x, el.burn.width, el.burn.height);
  }

  // ---------- playblast ----------
  const pb = { cancel: false, url: '', blob: null };
  function pbLoadMuxer() {
    if (window.Mp4Muxer) return Promise.resolve();
    return new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = new URL('../vendor/mp4-muxer.js', import.meta.url).href; sc.onload = res; sc.onerror = () => rej(new Error('Could not load the MP4 muxer')); document.head.appendChild(sc); });
  }
  const PB_CANDS = [['avc1.640034', 'avc'], ['avc1.640033', 'avc'], ['avc1.4d0034', 'avc'], ['avc1.42003e', 'avc'], ['vp09.00.50.08', 'vp9'], ['vp09.00.41.08', 'vp9']];
  const PB_CS = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false };
  const safe = (s) => (s || 'model').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');
  const pbName = () => safe(M()?.info.name) + '_lookdev.mp4';
  const pbWH = () => P.pbSize === '2160' ? [3840, 2160] : P.pbSize === '720' ? [1280, 720] : [1920, 1080];
  async function pbProbe(W, H, bitrate) {
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const cx = cv.getContext('2d');
    const N = 6, dur = Math.round(1e6 / fps());
    const tries = [];
    for (const [codec, mux] of PB_CANDS) for (const lat of mux === 'avc' ? ['quality', 'realtime'] : ['quality']) tries.push([codec, mux, lat]);
    for (const [codec, mux, lat] of tries) {
      const cfg = Object.assign({ codec, width: W, height: H, bitrate, framerate: fps(), latencyMode: lat }, mux === 'avc' ? { avc: { format: 'avc' } } : {});
      const sup = await VideoEncoder.isConfigSupported(cfg).catch(() => null);
      if (!sup || !sup.supported) continue;
      const ts = []; let meta0 = null, err = null;
      const enc = new VideoEncoder({ output: (c, mm) => { if (!ts.length) meta0 = mm || {}; ts.push(c.timestamp); }, error: e => { err = e; } });
      try {
        enc.configure(cfg);
        for (let i = 0; i < N; i++) {
          cx.fillStyle = `rgb(${i * 40},${100 + i * 20},${200 - i * 30})`; cx.fillRect(0, 0, W, H); cx.fillStyle = '#fff'; cx.fillRect(i * W / N, 0, W / N, H);
          const fr = new VideoFrame(cv, { timestamp: i * dur, duration: dur }); enc.encode(fr, { keyFrame: i === 0 }); fr.close();
        }
        await enc.flush();
      } catch (e) { err = err || e; }
      try { if (enc.state !== 'closed') enc.close(); } catch { /* cerrado */ }
      const inOrder = ts.length === N && ts.every((t, i) => t === i * dur);
      if (err || !inOrder) continue;
      if (mux === 'avc' && !(meta0.decoderConfig && meta0.decoderConfig.description)) continue;
      return { codec, mux, lat };
    }
    return null;
  }
  // guardar: la app de escritorio pregunta dónde (ctx.saveFile); el navegador, a Descargas
  async function saveBlob(blob, name) {
    if (ctx.saveFile) { const r = await ctx.saveFile(blob, name); if (r) return r; }
    const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return 'saved to Downloads';
  }
  // el cuadro de la cámara del turntable al tamaño del playblast, con su calidad
  async function renderFrameTo(ctx2d, W, H, f, q) {
    const pt = P.engine === 'pt', tr = L.tracer;
    if (pt) {
      ptMoved(true); tr.reset(); tr.pausePathTracing = false;
      let t = performance.now();
      while (tr.samples < q.spp) {
        if (pb.cancel) return false;
        ptSample();
        if (performance.now() - t > 40) { await new Promise(r => setTimeout(r, 0)); t = performance.now(); }
      }
    } else rasterDrawHQ(+P.aa || 1);
    ctx2d.drawImage(el.canvas, 0, 0, W, H);
    if (P.burn) burnDraw(ctx2d, W, H, f); else if (logoOn()) logoDraw(ctx2d, W, H);
    return true;
  }
  async function playblast(ui) {
    if (!M() || L.pbBusy || !look()) return;
    if (typeof VideoEncoder === 'undefined') { toast('This browser cannot encode video (needs WebCodecs)', true); return; }
    const [W, H] = pbWH(), pt = P.engine === 'pt';
    if (pt && !L.ptBuilt) { toast('Wait until the path tracer is built', true); return; }
    const q = pt ? (LK_PB_Q[P.pbQ] ? { spp: LK_PB_Q[P.pbQ][0], bounces: LK_PB_Q[P.pbQ][1] } : { spp: P.spp, bounces: P.bounces }) : null;
    play(false); L.pbBusy = true; pb.cancel = false;
    if (pb.url) { URL.revokeObjectURL(pb.url); pb.url = ''; }
    ui.open(`${pbName()} · frames ${lkFno(1)}–${lkFno(lkAllN(P))} at ${fps()} fps · ${W} × ${H} · ${pt ? `path trace, ${q.spp} samples, ${q.bounces} bounces per frame` : (+P.aa > 1 ? `raster, Max quality ${P.aa} samples` : 'raster, interactive')} · ${(R3_VIEWS.find(v => v[0] === curView()) || ['', ''])[1]}${P.burn ? ' · burn-in' : ''}${logoOn() ? ' · logo' : ''}`);
    const keep = { frame: L.frame, free: L.free };
    const out = document.createElement('canvas'); out.width = W; out.height = H; const c2 = out.getContext('2d');
    let enc = null, done = 0, cancelled = false; const t0 = performance.now();
    const tr = L.tracer, trKeep = tr && { d: tr.renderDelay, l: tr.dynamicLowRes, m: tr.minSamples, b: tr.bounces };
    try {
      await pbLoadMuxer();
      const F = fps(), bitrate = Math.min(80e6, Math.max(4e6, W * H * F * 0.12));
      const cd = await pbProbe(W, H, bitrate);
      if (!cd) throw new Error(`no video encoder for ${W} × ${H} here${W > 1920 ? ': try 1080p' : ''}`);
      const { codec, mux, lat } = cd;
      const muxer = new window.Mp4Muxer.Muxer({ target: new window.Mp4Muxer.ArrayBufferTarget(), video: { codec: mux, width: W, height: H, frameRate: F }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' });
      let encErr = null, first = true, lastTs = -1;
      enc = new VideoEncoder({
        output: (chunk, meta) => {
          if (encErr) return;
          try {
            if (first) {
              first = false; meta = meta || {};
              const dc = meta.decoderConfig;
              meta = { ...meta, decoderConfig: { codec, codedWidth: W, codedHeight: H, ...(dc || {}), colorSpace: (dc && dc.colorSpace && dc.colorSpace.primaries) ? dc.colorSpace : PB_CS } };
            }
            if (chunk.timestamp <= lastTs) throw new Error('the encoder gave frames out of order');
            lastTs = chunk.timestamp;
            muxer.addVideoChunk(chunk, meta);
          } catch (e) { encErr = e; }
        },
        error: e => { encErr = encErr || e; },
      });
      enc.configure(Object.assign({ codec, width: W, height: H, bitrate, framerate: F, latencyMode: lat }, mux === 'avc' ? { avc: { format: 'avc' } } : {}));
      renderer.setPixelRatio(1); renderer.setSize(W, H, false);
      L.free = false;
      if (pt) { tr.renderDelay = 0; tr.dynamicLowRes = false; tr.minSamples = 1; tr.bounces = q.bounces; tr.reset(); }
      for (let f = 1; f <= lkAllN(P); f++) {
        if (pb.cancel) { cancelled = true; break; }
        if (encErr) throw encErr;
        L.frame = f; env(); rigCam();  refsPlace();
        if (!(await renderFrameTo(c2, W, H, f, q))) { cancelled = true; break; }
        const fr = new VideoFrame(out, { timestamp: Math.round((f - 1) * 1e6 / F), duration: Math.round(1e6 / F) });
        enc.encode(fr, { keyFrame: (f - 1) % Math.max(1, Math.round(F)) === 0 }); fr.close(); done = f;
        while (enc.encodeQueueSize > 4) await new Promise(r => setTimeout(r, 5));
        if (encErr) throw encErr;
        const per = (performance.now() - t0) / 1000 / f, left = per * (lkAllN(P) - f);
        ui.progress(f / lkAllN(P), `Frame ${lkFno(f)} (${f} / ${lkAllN(P)}) · ${per.toFixed(2)} s per frame · ${left >= 90 ? Math.round(left / 60) + ' min' : Math.round(left) + ' s'} left`);
        if (!pt && f % 4 === 0) await new Promise(r => setTimeout(r, 0));
      }
      if (!done) throw new Error('cancelled');
      await enc.flush(); if (encErr) throw encErr;
      muxer.finalize();
      const blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
      pb.url = URL.createObjectURL(blob); pb.blob = blob;
      const info = `${pbName()} · ${cancelled ? `cancelled: frames ${lkFno(1)}–${lkFno(done)} (${done} of ${lkAllN(P)})` : `${lkAllN(P)} frames`} · ${(blob.size / 1048576).toFixed(1)} MB · ${mux === 'vp9' ? 'VP9 (no usable H.264 here)' : 'H.264'} · ${((performance.now() - t0) / 1000).toFixed(0)} s`;
      ui.done(pb.url, info);
      if (!cancelled) ui.done(pb.url, `${info} · ${await saveBlob(blob, pbName())}`);
    } catch (e) {
      ui.fail(e.message === 'cancelled' ? 'Cancelled before the first frame.' : 'The playblast failed: ' + (e.message || e));
      if (e.message !== 'cancelled') console.error(e);
    } finally {
      try { if (enc && enc.state !== 'closed') enc.close(); } catch { /* cerrado */ }
      if (tr && trKeep) { tr.renderDelay = trKeep.d; tr.dynamicLowRes = trKeep.l; tr.minSamples = trKeep.m; tr.bounces = trKeep.b; }
      L.pbBusy = false;
      L.frame = keep.frame; L.free = keep.free; ctx.onFree?.(L.free); ctx.onFrame?.(L.frame);
      env(); fit(); if (pt && tr) { ptMoved(true); tr.reset(); } dirty();
    }
  }
  const pbSaveAgain = async () => (pb.blob ? `${pbName()} · ${await saveBlob(pb.blob, pbName())}` : '');
  // la captura rápida: lo que se ve en la vista, tal cual (con el burn-in si está), sin preguntar dónde
  async function snapshot() {
    if (!M()) return;
    try {
      draw(); const c = el.canvas, out = document.createElement('canvas'); out.width = c.width; out.height = c.height;
      const c2 = out.getContext('2d'); c2.drawImage(c, 0, 0);
      const b = document.getElementById('burncv'); if (b && !b.hidden && b.width) c2.drawImage(b, 0, 0, out.width, out.height);
      const blob = await new Promise(r => out.toBlob(r, 'image/png'));
      const d = new Date(), z = (n) => String(n).padStart(2, '0');
      const name = `${safe(M()?.info.name)}_${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.png`;
      if (ctx.saveAuto) toast(`Snapshot · ${await ctx.saveAuto(blob, name)}`);
      else toast(`Snapshot ${name} · ${await saveBlob(blob, name)}`);
    } catch (e) { console.error(e); toast('Could not save the snapshot: ' + (e.message || e), true); }
  }
  async function still() {
    if (!M() || L.pbBusy) return;
    const [W, H] = look() ? pbWH() : (() => { const [w, h] = frameWH(), k = 1920 / Math.max(1, w); return [1920, Math.round(h * k / 2) * 2]; })(), pt = P.engine === 'pt';
    if (pt && !L.ptBuilt) { toast('Wait until the path tracer is built', true); return; }
    const q = pt ? (LK_PB_Q[P.pbQ] ? { spp: LK_PB_Q[P.pbQ][0], bounces: LK_PB_Q[P.pbQ][1] } : { spp: P.spp, bounces: P.bounces }) : null;
    play(false); L.pbBusy = true; ctx.busy(`Still ${look() ? lkFno(L.frame) + ' · ' : ''}${W} × ${H}${pt ? ` · ${q.spp} samples` : +P.aa > 1 ? ` · Max quality ${P.aa} samples` : ''}…`);
    await new Promise(r => setTimeout(r, 30));
    const tr = L.tracer, trKeep = tr && { d: tr.renderDelay, l: tr.dynamicLowRes, m: tr.minSamples, b: tr.bounces };
    try {
      renderer.setPixelRatio(1); renderer.setSize(W, H, false);
      camApply(); if (!look()) { cam.aspect = W / H; cam.updateProjectionMatrix(); }
      if (pt) { tr.renderDelay = 0; tr.dynamicLowRes = false; tr.minSamples = 1; tr.bounces = q.bounces; }
      const out = document.createElement('canvas'); out.width = W; out.height = H; const c2 = out.getContext('2d');
      if (look()) await renderFrameTo(c2, W, H, L.frame, q);
      else {
        if (pt) { ptMoved(true); tr.reset(); tr.pausePathTracing = false; let t = performance.now(); while (tr.samples < q.spp) { ptSample(); if (performance.now() - t > 40) { await new Promise(r => setTimeout(r, 0)); t = performance.now(); } } }
        else rasterDrawHQ(+P.aa || 1);
        c2.drawImage(el.canvas, 0, 0, W, H);
      }
      const blob = await new Promise(r => out.toBlob(r, 'image/png'));
      const name = safe(M()?.info.name) + (look() ? `_lookdev_${lkFno(L.frame)}.png` : '_still.png');
      toast(`${name} · ${W} × ${H} · ${await saveBlob(blob, name)}`);
    } catch (e) { console.error(e); toast('Could not save the still: ' + (e.message || e), true); }
    finally {
      if (tr && trKeep) { tr.renderDelay = trKeep.d; tr.dynamicLowRes = trKeep.l; tr.minSamples = trKeep.m; tr.bounces = trKeep.b; }
      L.pbBusy = false; ctx.busy(''); fit(); if (pt && tr) { ptMoved(true); tr.reset(); } dirty();
    }
  }

  // ---------- quitar el modelo ----------
  function clear() {
    if (L.shadowR) { scene.remove(L.shadowR); L.shadowR.geometry.dispose(); L.shadowR.material.map && L.shadowR.material.map.dispose(); L.shadowR = null; }
    if (L.shadowPT) { scene.remove(L.shadowPT); L.shadowPT = null; }
    L.mA = L.mB = null; L.ptBuilt = false; L.ptStale = false; L.free = false; play(false);
    ctx.onGpu?.(); dirty();
  }

  return {
    L, draw, dirty, fit, place, envBuild, env, loadHdri, loadUserHdri, lightsBuild, lightsMoved, lightAdd, shadowVis, refsPlace, refs,
    camApply, goFree, back, useView, moved, setFrame, play, engine, gpuClear, ptRebuild, materialsChanged, tool, toolDown, toolMove, toolUp, pxLeave, pxUI,
    escape, overlay, playblast, pbSaveAgain, still, snapshot, clear, status, angles, fno: lkFno, pbWH, cancelPb: () => { pb.cancel = true; },
    hdriName: () => L.hdriName, envName: () => L.envName, isFree: () => L.free, frame: () => L.frame, playing: () => L.playing, ptState: () => ({ built: L.ptBuilt, stale: L.ptStale, tracer: !!L.tracer }),
  };
}
