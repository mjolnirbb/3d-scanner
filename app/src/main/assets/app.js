'use strict';
const $=id=>document.getElementById(id);
const PS=window.PartScan, GEO=window.ScannerGeometry;
let project=null, stream=null, paused=false, side='front';
let lastCapture=0,lastOrient=null,lastFrame=null,orient={alpha:null,beta:null};
let mesh=null, baseMesh=null, rotX=-0.35, rotY=0.6, zoom=1, mirrored=false;
let captureStarted=0, buildMs=0;

function show(id){document.querySelectorAll('.scr').forEach(s=>s.classList.toggle('on',s.id===id));window.scrollTo(0,0);}
function uid(){return 'p'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);}
function newProject(){return{id:uid(),name:'',car:'',side:'',code:'',notes:'',createdAt:new Date().toISOString(),
  status:'draft',photos:{front:[],back:[]},coverage:{front:[],back:[]},
  dimsMm:null,calibration:null,depthMm:null,thickMm:3,mirrored:false};}

/* IndexedDB projects (photos included -> scan survives app close) */
function db(){return new Promise((res,rej)=>{const r=indexedDB.open('scanner-part-mobil',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('projects',{keyPath:'id'});
  r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
async function dbPut(p){const d=await db();return new Promise((res,rej)=>{
  const tx=d.transaction('projects','readwrite');tx.objectStore('projects').put(p);
  tx.oncomplete=res;tx.onerror=()=>rej(tx.error);});}
async function dbAll(){const d=await db();return new Promise((res,rej)=>{
  const rq=d.transaction('projects').objectStore('projects').getAll();
  rq.onsuccess=()=>res(rq.result||[]);rq.onerror=()=>rej(rq.error);});}
async function dbDel(id){const d=await db();return new Promise(res=>{
  const tx=d.transaction('projects','readwrite');tx.objectStore('projects').delete(id);tx.oncomplete=res;});}

/* ---------- home ---------- */
async function renderHome(){
  const all=(await dbAll()).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const draft=all.find(p=>p.status==='draft'&&(p.photos.front.length||p.photos.back.length));
  $('draftBox').innerHTML=draft?`<div class="card"><b>Draft belum selesai:</b> ${draft.photos.front.length} foto depan, ${draft.photos.back.length} belakang.
    <div class="row"><button id="btnResume">Lanjutkan scan</button><button id="btnDropDraft">Hapus draft</button></div></div>`:'';
  if(draft){$('btnResume').onclick=()=>resumeDraft(draft);
    $('btnDropDraft').onclick=async()=>{await dbDel(draft.id);renderHome();};}
  $('projectList').innerHTML=all.filter(p=>p.status!=='draft').map(p=>`
    <div class="project">${p.photos.front[0]?`<img src="${p.photos.front[0].data}">`:'<img>'}
    <div style="flex:1"><b>${escapeHtml(p.name||'Part tanpa nama')}</b><br>
    <span class="hint">${new Date(p.createdAt).toLocaleString('id-ID')} · ${p.status}<br>
    ${p.dimsMm?fmtDims(p.dimsMm):'belum ada ukuran'}</span></div>
    <button data-open="${p.id}">Buka</button><button data-del="${p.id}">Hapus</button></div>`).join('')
    ||'<p class="hint">Belum ada proyek selesai.</p>';
  document.querySelectorAll('[data-open]').forEach(b=>b.onclick=async()=>{
    project=(await dbAll()).find(p=>p.id===b.dataset.open);await buildModel();show('scr-result');});
  document.querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{await dbDel(b.dataset.del);renderHome();});
}
function escapeHtml(s){return String(s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
function fmtDims(d){return `${d.P.toFixed(1)} × ${d.L.toFixed(1)} × ${d.T.toFixed(1)} mm`;}

/* ---------- capture ---------- */
const SECTORS=['kiri-atas','atas','kanan-atas','kiri','tengah','kanan','kiri-bawah','bawah','kanan-bawah'];
function renderCoverage(){
  for(const s of['front','back']){
    $(s==='front'?'covFront':'covBack').innerHTML=SECTORS.map((n,i)=>{
      const done=project.coverage[s].includes(i);
      const next=s===side&&!done&&project.coverage[s].length===SECTORS.findIndex((_,j)=>!project.coverage[s].includes(j))&&i===SECTORS.findIndex((_,j)=>!project.coverage[s].includes(j));
      return `<div class="${done?'done':next?'next':''}">${done?'✓':n}</div>`;}).join('');
  }
  const missing=SECTORS.filter((_,i)=>!project.coverage[side].includes(i));
  $('covHint').textContent=missing.length?
    `Sisi ${side==='front'?'depan':'belakang'} masih kurang: ${missing.join(', ')}. Gerakkan HP perlahan mengelilingi part.`:
    `Sisi ${side==='front'?'depan':'belakang'} lengkap ✓`;
  $('capCount').textContent=`${project.photos.front.length} foto depan · ${project.photos.back.length} belakang`;
}
function updateBbox(){const s=+$('bboxSize').value,o=$('bboxOverlay');
  o.style.left=((100-s)/2)+'%';o.style.top=((100-s*0.75)/2)+'%';
  o.style.width=s+'%';o.style.height=(s*0.75)+'%';}
$('bboxSize').oninput=updateBbox;

async function startCapture(resume){
  if(!resume){project=newProject();side='front';}
  captureStarted=Date.now();paused=false;$('btnPause').textContent='⏸ Jeda';
  $('capTitle').textContent=side==='front'?'Sisi depan — kelilingi part':'Sisi belakang — kelilingi part';
  $('btnFlip').hidden=side!=='front';$('btnBuild').hidden=side==='front';
  show('scr-capture');renderCoverage();updateBbox();
  try{
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment',width:{ideal:1920}},audio:false});
    $('video').srcObject=stream;await $('video').play();
    $('guide').textContent='Gerakkan HP perlahan mengelilingi part — foto diambil otomatis.';
  }catch(e){$('guide').textContent='Kamera tidak bisa dibuka ('+e.name+'). Pakai "Tambah dari galeri".';}
}
function stopCamera(){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}}
function resumeDraft(d){project=d;side=d.photos.back.length?'back':'front';startCapture(true);}
$('btnScan').onclick=()=>startCapture(false);
$('btnPause').onclick=()=>{paused=!paused;$('btnPause').textContent=paused?'▶ Lanjut':'⏸ Jeda';
  if(paused)dbPut(project);};
$('btnCancelCap').onclick=async()=>{stopCamera();await dbPut(project);show('scr-home');renderHome();};
$('btnFlip').onclick=async()=>{side='back';await dbPut(project);
  $('capTitle').textContent='Balik part, lalu scan sisi belakang';
  $('guide').textContent='Part sudah dibalik? Kelilingi sisi belakang — klip dan kode part ikut terfoto.';
  $('btnFlip').hidden=true;$('btnBuild').hidden=false;renderCoverage();};
$('btnBuild').onclick=async()=>{stopCamera();await buildModel();show('scr-result');};
$('btnManual').onclick=()=>capturePhoto(true);
$('fileGallery').onchange=async e=>{for(const f of e.target.files){
  const data=await fileToData(f);addPhoto(data);}e.target.value='';};
function fileToData(f){return new Promise(res=>{const img=new Image();
  img.onload=()=>res(drawToData(img,img.naturalWidth,img.naturalHeight));
  img.src=URL.createObjectURL(f);});}
function drawToData(src,w,h){const scale=Math.min(1,1280/Math.max(w,h));
  const c=document.createElement('canvas');c.width=Math.round(w*scale);c.height=Math.round(h*scale);
  c.getContext('2d').drawImage(src,0,0,c.width,c.height);
  return c.toDataURL('image/jpeg',0.85);}

window.addEventListener('deviceorientation',e=>{orient={alpha:e.alpha,beta:e.beta};});
function currentSector(){
  if(orient.alpha==null||orient.beta==null)
    return Math.min(8,project.coverage[side].length);
  const col=orient.alpha<120?0:orient.alpha<240?1:2; // coarse heading buckets
  const row=orient.beta<35?0:orient.beta<75?1:2;
  return row*3+col;
}
function analyzeFrame(){
  const v=$('video');if(!v.videoWidth)return null;
  const c=$('analyze'),ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(v,0,0,c.width,c.height);
  const img=ctx.getImageData(0,0,c.width,c.height),d=img.data;
  let bright=0,grad=0,n=0;const gray=new Float32Array(c.width*c.height);
  for(let i=0;i<gray.length;i++){gray[i]=(d[i*4]+d[i*4+1]+d[i*4+2])/3;bright+=gray[i];}
  bright/=gray.length;
  for(let y=1;y<c.height;y+=2)for(let x=1;x<c.width;x+=2){
    grad+=Math.abs(gray[y*c.width+x]-gray[y*c.width+x-1]);n++;}
  grad/=Math.max(1,n);
  let diff=0;
  if(lastFrame){let s=0;for(let i=0;i<gray.length;i+=16)s+=Math.abs(gray[i]-lastFrame[i]);diff=s/(gray.length/16);}
  lastFrame=gray;
  return{bright,sharp:grad,diff};
}
setInterval(()=>{
  if(!stream||paused||!project||!$('scr-capture').classList.contains('on'))return;
  const a=analyzeFrame();if(!a)return;
  let msg='';
  if(a.bright<45)msg='Terlalu gelap — tambah cahaya.';
  else if(a.bright>225)msg='Terlalu terang / silau — ubah sudut.';
  else if(a.sharp<2.2)msg='Gambar blur — gerak lebih pelan, tahan sebentar.';
  else if(a.diff>26)msg='Terlalu cepat — pelankan gerakan.';
  $('quality').textContent=`cahaya ${Math.round(a.bright)} · tajam ${a.sharp.toFixed(1)}`;
  const now=Date.now();
  const orientMoved=!lastOrient||orient.alpha==null||
    Math.abs((orient.alpha-lastOrient.alpha+540)%360-180)>14||
    Math.abs((orient.beta||0)-(lastOrient.beta||0))>10;
  const sector=currentSector();
  const needSector=!project.coverage[side].includes(sector);
  if(!msg&&now-lastCapture>1100&&(orientMoved||a.diff>7||needSector)&&
     project.photos[side].length<48){
    capturePhoto(false,sector);
    msg='📸 Terambil — lanjut gerak ke sisi berikutnya.';
  }
  if(msg)$('guide').textContent=msg;
},650);

async function capturePhoto(manual,sector){
  const v=$('video');if(!v.videoWidth)return;
  const data=drawToData(v,v.videoWidth,v.videoHeight);
  addPhoto(data,sector);
  lastCapture=Date.now();lastOrient={...orient};
}
async function addPhoto(data,sector){
  if(sector==null)sector=currentSector();
  project.photos[side].push({data,sector,at:new Date().toISOString()});
  if(!project.coverage[side].includes(sector))project.coverage[side].push(sector);
  renderCoverage();await dbPut(project); // autosave: app closed != scan lost
}

/* ---------- reconstruction ---------- */
function loadImage(data){return new Promise((res,rej)=>{const i=new Image();
  i.onload=()=>res(i);i.onerror=rej;i.src=data;});}
async function bestSegment(photos){
  let best=null;
  for(const p of photos.slice(0,14)){
    const img=await loadImage(p.data);
    const w=320,h=Math.round(320*img.naturalHeight/img.naturalWidth);
    const c=document.createElement('canvas');c.width=w;c.height=h;
    const ctx=c.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(img,0,0,w,h);
    const rgba=ctx.getImageData(0,0,w,h).data;
    const seg=PS.segment(rgba,w,h);
    if(seg.bbox&&(!best||seg.area>best.seg.area))best={seg,rgba,photo:p};
  }
  return best;
}
async function buildModel(){
  const t0=Date.now();
  $('dims').textContent='Membuat model…';
  const front=await bestSegment(project.photos.front);
  const back=project.photos.back.length?await bestSegment(project.photos.back):null;
  if(!front||!front.seg.bbox){$('dims').textContent='Part tidak terdeteksi dari foto depan. Foto ulang dengan latar polos kontras.';return;}
  const aspect=front.seg.bbox.w/front.seg.bbox.h;
  let P=project.dimsMm?project.dimsMm.P:240;
  let L=P/aspect;
  let T=project.depthMm||Math.max(20,Math.min(P,L)*0.32);
  if(project.dimsMm){P=project.dimsMm.P;L=project.dimsMm.L;T=project.dimsMm.T;}
  baseMesh=PS.buildShell({front:front.seg,back:back?back.seg:null,
    frontRgba:front.rgba,backRgba:back?back.rgba:null,
    widthMm:P,heightMm:L,depthMm:T,thicknessMm:project.thickMm||3,gridW:76});
  mirrored=!!project.mirrored;
  mesh=mirrored?PS.mirrorMesh(baseMesh):baseMesh;
  project.dimsMm={P,L,T};project.depthMm=T;
  buildMs=Date.now()-t0;
  $('fName').value=project.name||'';$('fCar').value=project.car||'';
  $('fSide').value=project.side||'';$('fCode').value=project.code||'';
  $('fNotes').value=project.notes||'';
  $('depthMm').value=Math.round(T);$('thickMm').value=project.thickMm||3;
  updateDims();drawViewer();
}
function updateDims(){
  const d=project.dimsMm;$('dims').textContent=fmtDims(d);
  $('calibStatus').textContent=project.calibration?
    `Skala terkalibrasi dari jangka sorong: ${project.calibration.axis} = ${project.calibration.valueMm} mm (faktor ${project.calibration.factor.toFixed(3)}).`:
    '⚠ Skala belum terkalibrasi (angka awal perkiraan). Ukur satu sisi dengan jangka sorong lalu kalibrasi.';
  const er=PS.edgeReport(mesh);
  $('meshInfo').textContent=`${mesh.triangles.toLocaleString('id-ID')} segitiga · `+
    (er.watertight?'mesh tertutup (watertight) ✓':`belum watertight: ${er.boundaryEdges} tepi terbuka`)+
    ` · rekonstruksi ${buildMs} ms · ${project.photos.front.length+project.photos.back.length} foto`+
    (mirrored?' · hasil mirror':'');
}
$('btnCalibrate').onclick=async()=>{
  const axis=$('calAxis').value,val=parseFloat($('calValue').value);
  if(!val||val<=0){alert('Isi ukuran jangka sorong (mm).');return;}
  const factor=val/project.dimsMm[axis];
  project.dimsMm={P:project.dimsMm.P*factor,L:project.dimsMm.L*factor,T:project.dimsMm.T*factor};
  project.depthMm=project.dimsMm.T;
  project.calibration={axis,valueMm:val,factor,at:new Date().toISOString()};
  await buildModel();await dbPut(project);
};
$('btnRebuild').onclick=async()=>{
  project.depthMm=parseFloat($('depthMm').value)||project.depthMm;
  project.thickMm=parseFloat($('thickMm').value)||3;
  if(project.dimsMm)project.dimsMm.T=project.depthMm;
  await buildModel();
};
$('btnMirror').onclick=async()=>{mirrored=!mirrored;project.mirrored=mirrored;
  mesh=PS.mirrorMesh(mesh);updateDims();drawViewer();await dbPut(project);};

/* ---------- viewer (painter) ---------- */
function drawViewer(){
  if(!mesh)return;
  const c=$('viewer'),ctx=c.getContext('2d');
  const W=c.width=c.clientWidth*2||720,H=c.height=720;
  ctx.fillStyle='#020617';ctx.fillRect(0,0,W,H);
  const p=mesh.positions,idx=mesh.indices;
  const d=project.dimsMm,scale=Math.min(W,H)*0.42/Math.max(d.P,d.L,d.T)*zoom;
  const cx=Math.cos(rotX),sx=Math.sin(rotX),cy=Math.cos(rotY),sy=Math.sin(rotY);
  const proj=new Float32Array(p.length),depth=new Float32Array(p.length/3);
  for(let i=0;i<p.length;i+=3){
    let x=p[i],y=p[i+1],z=p[i+2];
    let x1=x*cy+z*sy,z1=-x*sy+z*cy;
    let y1=y*cx-z1*sx,z2=y*sx+z1*cx;
    proj[i]=W/2+x1*scale;proj[i+1]=H/2-y1*scale;proj[i+2]=z2;depth[i/3]=z2;
  }
  const clipZ=($('clip').value/100)*(d.T/2+5);
  const tris=[];
  for(let i=0;i<idx.length;i+=3){
    const a=idx[i],b=idx[i+1],cc=idx[i+2];
    if((p[a*3+2]+p[b*3+2]+p[cc*3+2])/3>clipZ)continue;
    tris.push([depth[a]+depth[b]+depth[cc],a,b,cc]);
  }
  tris.sort((m,n)=>m[0]-n[0]);
  const wire=$('optWire').checked,useColor=$('optColor').checked;
  for(const[,a,b,cc]of tris){
    ctx.beginPath();
    ctx.moveTo(proj[a*3],proj[a*3+1]);ctx.lineTo(proj[b*3],proj[b*3+1]);
    ctx.lineTo(proj[cc*3],proj[cc*3+1]);ctx.closePath();
    if(wire){ctx.strokeStyle='#22d3ee';ctx.stroke();}
    else{
      let r=90,g=110,bl=130;
      if(useColor&&mesh.colors){r=mesh.colors[a*3]*255;g=mesh.colors[a*3+1]*255;bl=mesh.colors[a*3+2]*255;
        const lum=0.55+0.45*clamp01((depth[a]/Math.max(1,d.T))+0.5);
        r*=lum;g*=lum;bl*=lum;}
      ctx.fillStyle=`rgb(${r|0},${g|0},${bl|0})`;ctx.fill();
    }
  }
}
function clamp01(v){return Math.max(0,Math.min(1,v));}
let dragging=null;
$('viewer').addEventListener('pointerdown',e=>{dragging={x:e.clientX,y:e.clientY};});
window.addEventListener('pointermove',e=>{if(!dragging)return;
  rotY+=(e.clientX-dragging.x)*0.01;rotX+=(e.clientY-dragging.y)*0.01;
  dragging={x:e.clientX,y:e.clientY};drawViewer();});
window.addEventListener('pointerup',()=>dragging=null);
$('zoomIn').onclick=()=>{zoom*=1.2;drawViewer();};
$('zoomOut').onclick=()=>{zoom/=1.2;drawViewer();};
$('optWire').onchange=drawViewer;$('optColor').onchange=drawViewer;$('clip').oninput=drawViewer;

/* ---------- save & export ---------- */
function collectNotes(){project.name=$('fName').value;project.car=$('fCar').value;
  project.side=$('fSide').value;project.code=$('fCode').value;project.notes=$('fNotes').value;}
$('btnSave').onclick=async()=>{collectNotes();project.status='selesai';
  await dbPut(project);$('exportStatus').textContent='Proyek tersimpan di HP ini ✓';};
$('btnHome').onclick=()=>{show('scr-home');renderHome();};
function dataUrlBytes(u){const b=atob(u.split(',')[1]);const out=new Uint8Array(b.length);
  for(let i=0;i<b.length;i++)out[i]=b.charCodeAt(i);return out;}
function saveBytes(name,mime,bytes){
  const nb=window.ScannerNative;
  if(nb&&nb.saveFile){
    let bin='';for(let i=0;i<bytes.length;i+=8192)
      bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+8192));
    return String(nb.saveFile(name,mime,btoa(bin)));
  }
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([bytes],{type:mime}));a.download=name;a.click();
  return 'Terunduh '+name;
}
$('btnExport').onclick=async()=>{
  collectNotes();
  const enc=new TextEncoder(),d=project.dimsMm,er=PS.edgeReport(mesh);
  const files=[
    {name:'model.stl',data:GEO.toSTL(mesh)},
    {name:'model.obj',data:enc.encode(GEO.toOBJ(mesh,project.name||'part'))},
    {name:'model.glb',data:GEO.toGLB(mesh,project.name||'part','#222222')},
  ];
  project.photos.front.slice(0,12).forEach((p,i)=>files.push(
    {name:`foto/depan-${String(i+1).padStart(2,'0')}.jpg`,data:dataUrlBytes(p.data)}));
  project.photos.back.slice(0,12).forEach((p,i)=>files.push(
    {name:`foto/belakang-${String(i+1).padStart(2,'0')}.jpg`,data:dataUrlBytes(p.data)}));
  const notes=`# Catatan ukuran — ${project.name||'Part'}\n\n`+
    `- Mobil/tahun: ${project.car||'-'}\n- Sisi: ${project.side||'-'}\n- Kode part: ${project.code||'-'}\n`+
    `- Ukuran model P×L×T: ${fmtDims(d)}\n`+
    `- Kalibrasi jangka sorong: ${project.calibration?`${project.calibration.axis} = ${project.calibration.valueMm} mm, faktor ${project.calibration.factor.toFixed(4)}`:'BELUM terkalibrasi'}\n`+
    `- Ketebalan dinding: ${project.thickMm} mm\n- Mirror: ${mirrored?'ya':'tidak'}\n`+
    `- Watertight: ${er.watertight?'ya':'tidak ('+er.boundaryEdges+' tepi terbuka)'}\n\n`+
    `## Catatan user\n${project.notes||'-'}\n\n`+
    `Model adalah referensi bentuk dari siluet foto (bukan fotogrametri penuh). `+
    `Gambar ulang bersih di Fusion 360 dengan ukuran kunci jangka sorong.\n`;
  files.push({name:'catatan-ukuran.md',data:enc.encode(notes)});
  files.push({name:'metadata.json',data:enc.encode(JSON.stringify({
    platform:'android',app:'Scanner Part Mobil',version:'0.5.0',
    exportedAt:new Date().toISOString(),createdAt:project.createdAt,
    photos:{front:project.photos.front.length,back:project.photos.back.length},
    coverage:project.coverage,dimsMm:d,calibration:project.calibration,
    reconstruction:'silhouette shell (on-device, original code)',
    reconstructionMs:buildMs,triangles:mesh.triangles,watertight:er.watertight,
    boundaryEdges:er.boundaryEdges,mirrored},null,2))});
  const zip=PS.zipStore(files);
  const name=(project.name||'part').replace(/[^\w-]+/g,'-').toLowerCase()+'-paket-scan.zip';
  $('exportStatus').textContent=saveBytes(name,'application/zip',zip);
  project.status='diekspor';await dbPut(project);
};

$('diag').textContent='Scanner Part Mobil v0.5.0 · rekonstruksi di HP · skala wajib kalibrasi jangka sorong';
renderHome();
