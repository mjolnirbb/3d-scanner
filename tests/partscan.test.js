'use strict';
const assert=require('assert');
const PS=require('../app/src/main/assets/partscan.js');
const GEO=require('../app/src/main/assets/geometry.js');
// synthetic foglamp cover: dark ring with centre hole on light background
const w=200,h=140,rgba=new Uint8ClampedArray(w*h*4);
for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;
  const dx=(x-100)/80,dy=(y-70)/50,r=dx*dx+dy*dy;
  const c=(r<1&&r>0.18)?30:230;rgba[i]=rgba[i+1]=rgba[i+2]=c;rgba[i+3]=255;}
const seg=PS.segment(rgba,w,h);
assert(seg.bbox&&seg.bbox.w>140,'bbox detected');
assert(seg.mask[70*w+100]===0,'centre hole preserved');
const mesh=PS.buildShell({front:seg,frontRgba:rgba,widthMm:240,heightMm:150,depthMm:55,thicknessMm:3});
const bb=PS.bbox(mesh).size;
assert(Math.abs(bb[0]-240)<1&&Math.abs(bb[1]-150)<1&&Math.abs(bb[2]-55)<1,'dims P×L×T '+bb);
assert(PS.edgeReport(mesh).watertight,'watertight incl hole walls');
const mir=PS.mirrorMesh(mesh);
assert(PS.edgeReport(mir).watertight,'mirror watertight');
assert(Math.abs(PS.bbox(mir).size[0]-240)<1,'mirror dims');
const scaled=PS.scaleMesh(mesh,0.5);
assert(Math.abs(PS.bbox(scaled).size[0]-120)<1,'calibration scale');
// exports
const stl=GEO.toSTL(mesh);assert(stl.length===84+mesh.triangles*50,'STL size');
const obj=GEO.toOBJ(mesh,'foglamp');assert(obj.includes('\nv '),'OBJ verts');
const glb=GEO.toGLB(mesh,'foglamp','#222222');
assert(glb[0]===0x67&&glb[1]===0x6c,'GLB magic');
const zip=PS.zipStore([{name:'model.stl',data:stl},
  {name:'catatan-ukuran.md',data:new TextEncoder().encode('# halo')}]);
assert(zip[0]===0x50&&zip[1]===0x4b,'ZIP magic');
require('fs').writeFileSync('/tmp/paket-tes.zip',zip);
console.log('partscan tests OK',mesh.triangles,'tris, dims',bb.map(v=>v.toFixed(1)).join('x'));
