// Tests de la navegación (los mismos casos que tenía el prototipo nativo en C++)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gesture, OrbitRig } from '../web/js/nav.js';

test('gestures per profile', () => {
  assert.equal(gesture('maya', 0, { alt: true }), 'orbit');
  assert.equal(gesture('maya', 2, { alt: true }), 'dolly');
  assert.equal(gesture('max', 1, { alt: true }), 'orbit');
  assert.equal(gesture('max', 1), 'pan');
  assert.equal(gesture('blender', 1, { shift: true }), 'pan');
  assert.equal(gesture('blender', 1, { ctrl: true }), 'dolly');
  assert.equal(gesture('houdini', 0, { space: true }), 'orbit');
  for (const p of ['maya', 'max', 'blender', 'houdini']) assert.equal(gesture(p, 2), 'fly');
});

test('camera math', () => {
  const cam = { fov: 40, position: { set() {} }, up: { set() {} }, lookAt() {}, updateProjectionMatrix() {} };
  const c = new OrbitRig(cam);
  c.frame([2, 3, 4], 2, 1.7, 45);
  assert.ok(c.distance > 2);
  const eye = c.position();
  c.look(30, 20);
  assert.ok(Math.hypot(...c.position().map((v, i) => v - eye[i])) < 1e-9, 'free look keeps the eye in place');
  const old = c.position(); c.fly(1, 0, 0, 0.1, false);
  assert.ok(Math.hypot(...c.position().map((v, i) => v - old[i])) > 0);
  const d = c.distance; c.dolly(1); assert.ok(c.distance < d);
  c.orbit(0, 1e6); assert.ok(c.pitch <= 1.54);
  c.frame([0, 0, 0], 2, 0.3, 45); assert.ok(c.distance > 10, 'tall viewports back off');
});
