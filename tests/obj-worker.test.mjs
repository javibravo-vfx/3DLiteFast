// El lector de OBJ del worker: caras, materiales por grupo, objetos, índices negativos
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('obj worker parses objects, groups and negative indices', async () => {
  const src = readFileSync(new URL('../web/js/obj-worker.js', import.meta.url), 'utf8');
  let result;
  const self = { postMessage: (m) => { if (m.type !== 'progress') result = m; } };
  new Function('self', src)(self);
  const obj = `mtllib a.mtl\no Quad\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nusemtl Red\nf 1/1 2/2 3/3 4/4\no Tri\nv 0 0 1\nv 1 0 1\nv 0 1 1\nusemtl Blue\nf -3 -2 -1\nusemtl Red\nf -3 -1 -2\n`;
  await self.onmessage({ data: { file: new Blob([obj]) } });
  assert.equal(result.type, 'done');
  assert.equal(result.mtllib, 'a.mtl');
  const [quad, tri] = result.meshes;
  assert.equal(quad.name, 'Quad');
  assert.equal(quad.position.length, 6 * 3, 'a quad is two triangles');
  assert.ok(quad.uv && !quad.normal);
  assert.deepEqual(tri.groups.map(g => [g.material, g.count]), [['Blue', 3], ['Red', 3]]);
  assert.deepEqual(Array.from(tri.position.slice(0, 3)), [0, 0, 1]);
});
