// El BVH del path tracer en otro hilo (de BackplateLab, js/bvh-worker.js): armarlo frena la página varios segundos y
// así el visor muestra una barra de progreso. El import map no llega a los workers: three-mesh-bvh se carga con su
// `from 'three'` apuntando al three.js de vendor/. Recibe { base, position, index, options }; devuelve { progress }
// mientras arma y al final { serialized }, o { error }.
let lib = null;
async function bvhLib(base) {
  if (lib) return lib;
  const three = base + 'vendor/three/build/three.module.js';
  const src = await (await fetch(base + 'vendor/three-mesh-bvh/build/index.module.js')).text();
  const url = URL.createObjectURL(new Blob([src.replace(/from\s*(['"])three\1/g, `from '${three}'`)], { type: 'text/javascript' }));
  const [T, B] = await Promise.all([import(three), import(url)]);
  lib = { T, B };
  return lib;
}
self.onmessage = async (e) => {
  const { base, position, index, options } = e.data;
  try {
    const { T, B } = await bvhLib(base);
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(position, 3));
    if (index) g.setIndex(new T.BufferAttribute(index, 1));
    let last = 0;
    const bvh = new B.MeshBVH(g, { ...options, onProgress: (p) => { const t = performance.now(); if (t - last > 60) { last = t; self.postMessage({ progress: p }); } } });
    const s = B.MeshBVH.serialize(bvh, { cloneBuffers: false });
    s.index = null; // el índice no cambia (BVH indirecto): no hace falta devolverlo
    const move = s.roots.slice(); if (s.indirectBuffer) move.push(s.indirectBuffer.buffer);
    self.postMessage({ serialized: s }, move);
  } catch (err) {
    self.postMessage({ error: String(err && err.message || err) });
  }
};
