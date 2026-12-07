// Lector de OBJ en un worker, por streaming: no traba la ventana, da progreso y aguanta archivos de cientos de MB
// (el OBJLoader de three arma un string con el archivo entero). Devuelve una malla por objeto (o / g), con un grupo
// por material (usemtl), sin índice: posición, normal y UV por esquina, como el OBJLoader.

class Grow {
  constructor(n = 1 << 16) { this.a = new Float32Array(n); this.n = 0; }
  push3(x, y, z) { if (this.n + 3 > this.a.length) this.grow(); const a = this.a, n = this.n; a[n] = x; a[n + 1] = y; a[n + 2] = z; this.n = n + 3; }
  push2(x, y) { if (this.n + 2 > this.a.length) this.grow(); this.a[this.n] = x; this.a[this.n + 1] = y; this.n += 2; }
  grow() { const b = new Float32Array(this.a.length * 2); b.set(this.a); this.a = b; }
  done() { return this.a.slice(0, this.n); }
}

self.onmessage = async (e) => {
  const { file } = e.data;
  try {
    const V = new Grow(), N = new Grow(), T = new Grow(), C = new Grow();
    let hasColor = false;
    const objects = [];
    let cur = null;
    const newObject = (name) => {
      cur = { name, pos: new Grow(), nor: new Grow(), uv: new Grow(), col: null, groups: [], hasN: true, hasT: true, smooth: true };
      objects.push(cur);
      return cur;
    };
    let mtl = null, mtllib = null;
    const startGroup = (material) => {
      const o = cur || newObject('default');
      const start = o.pos.n / 3, g = o.groups[o.groups.length - 1];
      if (g && g.start === start) { g.material = material; return; } // grupo todavía vacío: sólo cambia el material
      if (g) g.count = start - g.start;
      o.groups.push({ start, count: 0, material });
    };
    const idx = (s, len) => { const i = parseInt(s, 10); return i < 0 ? len + i : i - 1; };
    const corner = (o, tok) => {
      const a = tok.split('/');
      const vi = idx(a[0], V.n / 3) * 3;
      o.pos.push3(V.a[vi], V.a[vi + 1], V.a[vi + 2]);
      if (hasColor) { if (!o.col) o.col = new Grow(); o.col.push3(C.a[vi], C.a[vi + 1], C.a[vi + 2]); }
      if (a[1]) { const ti = idx(a[1], T.n / 2) * 2; o.uv.push2(T.a[ti], T.a[ti + 1]); } else { o.hasT = false; o.uv.push2(0, 0); }
      if (a[2]) { const ni = idx(a[2], N.n / 3) * 3; o.nor.push3(N.a[ni], N.a[ni + 1], N.a[ni + 2]); } else { o.hasN = false; o.nor.push3(0, 0, 0); }
    };
    const line = (s) => {
      const c0 = s.charCodeAt(0);
      if (c0 === 118) { // v
        const c1 = s.charCodeAt(1);
        const p = s.trim().split(/\s+/);
        if (c1 === 32 || c1 === 9) {
          V.push3(+p[1], +p[2], +p[3]);
          if (p.length >= 7) { hasColor = true; while (C.n < V.n - 3) C.push3(1, 1, 1); C.push3(+p[4], +p[5], +p[6]); }
        } else if (c1 === 110) N.push3(+p[1], +p[2], +p[3]);
        else if (c1 === 116) T.push2(+p[1], +(p[2] ?? 0));
      } else if (c0 === 102) { // f
        const p = s.trim().split(/\s+/);
        const o = cur || newObject('default');
        if (!o.groups.length) startGroup(mtl);
        for (let i = 2; i < p.length - 1; i++) { corner(o, p[1]); corner(o, p[i]); corner(o, p[i + 1]); }
      } else if (c0 === 111 || c0 === 103) { // o, g
        const name = s.slice(2).trim() || 'object';
        if (c0 === 103 && cur && cur.pos.n === 0) { cur.name = name; return; }
        // un objeto nuevo (o) empieza sin material, como lo importa Blender; un grupo (g) sigue con el que venía
        if (c0 === 111) mtl = null;
        newObject(name); if (mtl) startGroup(mtl);
      } else if (c0 === 117 && s.startsWith('usemtl')) { mtl = s.slice(7).trim(); startGroup(mtl); }
      else if (c0 === 109 && s.startsWith('mtllib')) { mtllib = s.slice(7).trim(); }
    };

    const total = file.size; let done = 0, lastReport = 0, rest = '';
    const reader = file.stream().getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      done += value.length;
      const text = rest + dec.decode(value, { stream: true });
      let a = 0, b;
      while ((b = text.indexOf('\n', a)) !== -1) { if (b > a) line(text.slice(a, b)); a = b + 1; }
      rest = text.slice(a);
      if (done - lastReport > 4e6) { lastReport = done; self.postMessage({ type: 'progress', done, total }); }
    }
    if (rest) line(rest);
    while (hasColor && C.n < V.n) C.push3(1, 1, 1);

    const out = [], transfer = [];
    for (const o of objects) {
      if (!o.pos.n) continue;
      const g = o.groups[o.groups.length - 1]; if (g) g.count = o.pos.n / 3 - g.start;
      const m = { name: o.name, position: o.pos.done(), groups: o.groups.filter(x => x.count > 0) };
      if (o.hasN) m.normal = o.nor.done();
      if (o.hasT) m.uv = o.uv.done();
      if (o.col) m.color = o.col.done();
      for (const k of ['position', 'normal', 'uv', 'color']) if (m[k]) transfer.push(m[k].buffer);
      out.push(m);
    }
    self.postMessage({ type: 'done', meshes: out, mtllib }, transfer);
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
