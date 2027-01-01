/* Node verification: export geometry must match agreed bbox exactly.
   Run: node tests/geometry.test.js */
'use strict';
const assert = require('assert');
const G = require('../app/src/main/assets/geometry.js');

const shapes = ['tumbler', 'bottle', 'can', 'jar', 'mug', 'box', 'cone', 'cylinder'];
const W = 100, D = 90, H = 227.3;
for (const shape of shapes) {
  const mesh = G.buildMesh({ shape, widthMm: W, depthMm: D, heightMm: H, segments: 64 });
  const size = G.bbox(mesh).size;
  assert(Math.abs(size[0] - W) < 0.01, shape + ' width ' + size[0]);
  assert(Math.abs(size[1] - H) < 0.01, shape + ' height ' + size[1]);
  assert(Math.abs(size[2] - D) < 0.01, shape + ' depth ' + size[2]);

  // Parse binary STL back and check bbox (Z-up, base at z=0).
  const stl = G.toSTL(mesh);
  const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
  const tris = dv.getUint32(80, true);
  assert.strictEqual(stl.length, 84 + tris * 50, shape + ' STL length');
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let i = 0; i < tris; i++) {
    for (let k = 0; k < 3; k++) {
      for (let a = 0; a < 3; a++) {
        const v = dv.getFloat32(84 + i * 50 + 12 + k * 12 + a * 4, true);
        if (v < mn[a]) mn[a] = v;
        if (v > mx[a]) mx[a] = v;
      }
    }
  }
  assert(Math.abs((mx[0] - mn[0]) - W) < 0.01, shape + ' STL width');
  assert(Math.abs((mx[1] - mn[1]) - D) < 0.01, shape + ' STL depth');
  assert(Math.abs(mx[2] - H) < 0.01 && Math.abs(mn[2]) < 0.01, shape + ' STL height/base');

  const obj = G.toOBJ(mesh, shape);
  assert(obj.includes('\nv ') && obj.includes('\nf '), shape + ' OBJ content');

  const glb = G.toGLB(mesh, shape, '#111314');
  const gdv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  assert.strictEqual(gdv.getUint32(0, true), 0x46546C67, shape + ' GLB magic');
  assert.strictEqual(gdv.getUint32(4, true), 2, shape + ' GLB version');
  assert.strictEqual(gdv.getUint32(8, true), glb.length, shape + ' GLB length');
  console.log(shape, 'bbox', size.map(v => v.toFixed(2)).join('x'),
    'tris', tris, 'stl', stl.length, 'glb', glb.length, 'OK');
}
// Traced-style profile still exact after normalization.
const traced = G.buildMesh({ shape: 'tumbler', widthMm: 100, depthMm: 100, heightMm: 227.3,
  profile: [{h:0,r:0.7},{h:0.5,r:0.85},{h:1,r:0.9}], segments: 48 });
assert(Math.abs(G.bbox(traced).size[0] - 100) < 0.01, 'traced width exact');
console.log('ALL GEOMETRY/EXPORT TESTS PASS');
