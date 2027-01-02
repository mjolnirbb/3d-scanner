/* Scanner Part Mobil core: segmentation, shell reconstruction, mirror, ZIP.
   Original code, no third-party libraries. Units mm, Y up, Z toward viewer. */
(function (global) {
  'use strict';
  function clamp(v,a,b){return Math.max(a,Math.min(b,v));}

  /* Segment foreground: background colour sampled from image corners,
     threshold by colour distance, keep largest component, drop specks.
     Large enclosed background (e.g. foglamp hole) is preserved. */
  function segment(rgba, w, h) {
    var corners=[[2,2],[w-3,2],[2,h-3],[w-3,h-3],[w>>1,2],[w>>1,h-3]];
    var bg=[0,0,0],n=0;
    corners.forEach(function(c){var i=(c[1]*w+c[0])*4;bg[0]+=rgba[i];bg[1]+=rgba[i+1];bg[2]+=rgba[i+2];n++;});
    bg=bg.map(function(v){return v/n;});
    var dist=new Float32Array(w*h), maxD=0;
    for(var p=0;p<w*h;p++){var i=p*4;var d=Math.sqrt(
      Math.pow(rgba[i]-bg[0],2)+Math.pow(rgba[i+1]-bg[1],2)+Math.pow(rgba[i+2]-bg[2],2));
      dist[p]=d; if(d>maxD)maxD=d;}
    var thr=clamp(maxD*0.28,28,90);
    var mask=new Uint8Array(w*h);
    for(p=0;p<w*h;p++) mask[p]=dist[p]>thr?1:0;
    // largest connected component (4-neighbour BFS)
    var seen=new Uint8Array(w*h), best=null;
    for(p=0;p<w*h;p++){
      if(!mask[p]||seen[p])continue;
      var q=[p],comp=[],head=0;seen[p]=1;
      while(head<q.length){var cur=q[head++];comp.push(cur);
        var x=cur%w,y=(cur/w)|0;
        var nb=[x>0?cur-1:-1,x<w-1?cur+1:-1,y>0?cur-w:-1,y<h-1?cur+w:-1];
        for(var k=0;k<4;k++){var m=nb[k];if(m>=0&&mask[m]&&!seen[m]){seen[m]=1;q.push(m);}}}
      if(!best||comp.length>best.length)best=comp;
    }
    var out=new Uint8Array(w*h),minX=w,minY=h,maxX=-1,maxY=-1;
    if(best)best.forEach(function(idx){out[idx]=1;var x=idx%w,y=(idx/w)|0;
      if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;});
    return {mask:out,w:w,h:h,bbox:maxX<0?null:{x:minX,y:minY,w:maxX-minX+1,h:maxY-minY+1},
      area:best?best.length:0,bg:bg,threshold:thr};
  }

  function sampleMask(seg,u,v){ // u,v 0..1 inside bbox
    if(!seg||!seg.bbox)return 0;var b=seg.bbox;
    var x=Math.round(b.x+u*(b.w-1)),y=Math.round(b.y+v*(b.h-1));
    return seg.mask[y*seg.w+x]||0;
  }
  function sampleColor(rgba,seg,u,v){
    var b=seg.bbox,x=Math.round(b.x+u*(b.w-1)),y=Math.round(b.y+v*(b.h-1));
    var i=(y*seg.w+x)*4;return [rgba[i]/255,rgba[i+1]/255,rgba[i+2]/255];
  }
  /* BFS distance (cells) from mask boundary, for curvature bulge. */
  function distanceField(grid,gw,gh){
    var d=new Float32Array(gw*gh),q=[];
    for(var i=0;i<gw*gh;i++){d[i]=grid[i]?1e9:0;if(!grid[i])q.push(i);}
    var head=0;
    while(head<q.length){var cur=q[head++],x=cur%gw,y=(cur/gw)|0;
      var nb=[x>0?cur-1:-1,x<gw-1?cur+1:-1,y>0?cur-gw:-1,y<gh-1?cur+gw:-1];
      for(var k=0;k<4;k++){var m=nb[k];if(m>=0&&d[m]>d[cur]+1){d[m]=d[cur]+1;q.push(m);}}}
    return d;
  }

  /* Build a closed shell: front surface from front mask, back surface from
     back mask (mirrored alignment), walls on every boundary incl. holes.
     depthMm = total front-to-back depth; thicknessMm = wall offset. */
  function buildShell(opts){
    var front=opts.front, back=opts.back||null;
    var P=opts.widthMm,L=opts.heightMm,T=opts.depthMm,thick=opts.thicknessMm||3;
    var gw=opts.gridW||72, gh=Math.max(24,Math.round(gw*L/P));
    gh=clamp(gh,24,90);
    var fg=new Uint8Array(gw*gh),bg2=new Uint8Array(gw*gh),i,x,y;
    for(y=0;y<gh;y++)for(x=0;x<gw;x++){
      var u=x/(gw-1),v=y/(gh-1);
      fg[y*gw+x]=sampleMask(front,u,v);
      // back photo seen from behind: mirror u to align with front
      bg2[y*gw+x]=back?sampleMask(back,1-u,v):fg[y*gw+x];
    }
    var solid=new Uint8Array(gw*gh);
    for(i=0;i<gw*gh;i++)solid[i]=(fg[i]||bg2[i])?1:0;
    var dist=distanceField(solid,gw,gh),maxD=0;
    for(i=0;i<dist.length;i++)if(dist[i]<1e8&&dist[i]>maxD)maxD=dist[i];
    var positions=[],indices=[],uvs=[],colors=[];
    var fIdx=new Int32Array(gw*gh).fill(-1),bIdx=new Int32Array(gw*gh).fill(-1);
    function vertex(px,py,pz,u,v,col){positions.push(px,py,pz);uvs.push(u,v);
      colors.push(col[0],col[1],col[2]);return positions.length/3-1;}
    for(y=0;y<gh;y++)for(x=0;x<gw;x++){
      i=y*gw+x; if(!solid[i])continue;
      var u2=x/(gw-1),v2=y/(gh-1);
      var bulge=maxD>1?Math.sqrt(clamp((dist[i]-1)/(maxD-1),0,1)):0;
      var px=(u2-0.5)*P, py=(0.5-v2)*L;
      var zf=T/2-(1-bulge)*(T-thick); // curved front, rim at back plane
      var zb=zf-thick; // back surface offset by wall thickness
      zb=Math.max(zb,-T/2);
      var cf=opts.frontRgba?sampleColor(opts.frontRgba,front,u2,v2):[0.15,0.15,0.16];
      var cb=opts.backRgba&&back?sampleColor(opts.backRgba,back,1-u2,v2):cf;
      fIdx[i]=vertex(px,py,zf,u2,1-v2,cf);
      bIdx[i]=vertex(px,py,zb,u2,1-v2,cb);
    }
    function tri(a,b,c){if(a>=0&&b>=0&&c>=0)indices.push(a,b,c);}
    for(y=0;y<gh-1;y++)for(x=0;x<gw-1;x++){
      var a=y*gw+x,b=a+1,c=a+gw,d=c+1;
      if(solid[a]&&solid[b]&&solid[c])tri(fIdx[a],fIdx[c],fIdx[b]);
      if(solid[b]&&solid[c]&&solid[d])tri(fIdx[b],fIdx[c],fIdx[d]);
      if(solid[a]&&solid[b]&&solid[c])tri(bIdx[a],bIdx[b],bIdx[c]);
      if(solid[b]&&solid[c]&&solid[d])tri(bIdx[b],bIdx[d],bIdx[c]);
    }
    // boundary walls: edges used once by front faces get a wall to back
    var edgeCount={},edgeList=[];
    var frontTris=indices.slice();
    for(i=0;i<frontTris.length;i+=3)for(var k3=0;k3<3;k3++){
      var ea=frontTris[i+k3],eb=frontTris[i+(k3+1)%3];
      var key=ea<eb?ea+'_'+eb:eb+'_'+ea;
      if(!edgeCount[key]){edgeCount[key]=0;edgeList.push([ea,eb,key]);}
      edgeCount[key]++;
    }
    // map front vertex index -> back vertex index
    var f2b={};
    for(i=0;i<gw*gh;i++)if(fIdx[i]>=0)f2b[fIdx[i]]=bIdx[i];
    edgeList.forEach(function(e){
      if(edgeCount[e[2]]!==1)return;
      var fa=e[0],fb=e[1],ba=f2b[fa],bb=f2b[fb];
      if(ba===undefined||bb===undefined)return;
      indices.push(fa,ba,fb, fb,ba,bb);
    });
    return {positions:positions,indices:indices,uvs:uvs,colors:colors,
      widthMm:P,heightMm:L,depthMm:T,gridW:gw,gridH:gh,
      triangles:indices.length/3};
  }

  function mirrorMesh(mesh){
    var pos=mesh.positions.slice();
    for(var i=0;i<pos.length;i+=3)pos[i]=-pos[i];
    var idx=mesh.indices.slice();
    for(i=0;i<idx.length;i+=3){var t=idx[i+1];idx[i+1]=idx[i+2];idx[i+2]=t;}
    return Object.assign({},mesh,{positions:pos,indices:idx,mirrored:!mesh.mirrored});
  }
  function scaleMesh(mesh,f){
    var pos=mesh.positions.map(function(v){return v*f;});
    return Object.assign({},mesh,{positions:pos,widthMm:mesh.widthMm*f,
      heightMm:mesh.heightMm*f,depthMm:mesh.depthMm*f});
  }
  function bbox(mesh){
    var p=mesh.positions,min=[1e18,1e18,1e18],max=[-1e18,-1e18,-1e18];
    for(var i=0;i<p.length;i+=3)for(var k=0;k<3;k++){
      if(p[i+k]<min[k])min[k]=p[i+k];if(p[i+k]>max[k])max[k]=p[i+k];}
    return {min:min,max:max,size:[max[0]-min[0],max[1]-min[1],max[2]-min[2]]};
  }
  /* Watertight check: every undirected edge shared by exactly 2 triangles. */
  function edgeReport(mesh){
    var map={},idx=mesh.indices,boundary=0,nonManifold=0;
    for(var i=0;i<idx.length;i+=3)for(var k=0;k<3;k++){
      var a=idx[i+k],b=idx[i+(k+1)%3],key=a<b?a+'_'+b:b+'_'+a;
      map[key]=(map[key]||0)+1;}
    Object.keys(map).forEach(function(key){
      if(map[key]===1)boundary++;else if(map[key]>2)nonManifold++;});
    return {edges:Object.keys(map).length,boundaryEdges:boundary,
      nonManifoldEdges:nonManifold,watertight:boundary===0&&nonManifold===0};
  }

  /* ---- ZIP (store, no compression) ---- */
  var CRC_TABLE=null;
  function crc32(bytes){
    if(!CRC_TABLE){CRC_TABLE=[];for(var n=0;n<256;n++){var c=n;
      for(var k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;CRC_TABLE[n]=c>>>0;}}
    var crc=0xFFFFFFFF;
    for(var i=0;i<bytes.length;i++)crc=CRC_TABLE[(crc^bytes[i])&255]^(crc>>>8);
    return (crc^0xFFFFFFFF)>>>0;
  }
  function zipStore(files){ // [{name, data:Uint8Array}]
    var enc=new TextEncoder(),chunks=[],central=[],offset=0;
    files.forEach(function(f){
      var name=enc.encode(f.name),crc=crc32(f.data),size=f.data.length;
      var lh=new DataView(new ArrayBuffer(30));
      lh.setUint32(0,0x04034b50,true);lh.setUint16(4,20,true);
      lh.setUint16(8,0,true);lh.setUint32(14,crc,true);
      lh.setUint32(18,size,true);lh.setUint32(22,size,true);
      lh.setUint16(26,name.length,true);
      chunks.push(new Uint8Array(lh.buffer),name,f.data);
      var ch=new DataView(new ArrayBuffer(46));
      ch.setUint32(0,0x02014b50,true);ch.setUint16(4,20,true);ch.setUint16(6,20,true);
      ch.setUint32(16,crc,true);ch.setUint32(20,size,true);ch.setUint32(24,size,true);
      ch.setUint16(28,name.length,true);ch.setUint32(42,offset,true);
      central.push(new Uint8Array(ch.buffer),name);
      offset+=30+name.length+size;
    });
    var centralSize=central.reduce(function(s,c){return s+c.length;},0);
    var end=new DataView(new ArrayBuffer(22));
    end.setUint32(0,0x06054b50,true);
    end.setUint16(8,files.length,true);end.setUint16(10,files.length,true);
    end.setUint32(12,centralSize,true);end.setUint32(16,offset,true);
    var all=chunks.concat(central,[new Uint8Array(end.buffer)]);
    var total=all.reduce(function(s,c){return s+c.length;},0),out=new Uint8Array(total),pos=0;
    all.forEach(function(c){out.set(c,pos);pos+=c.length;});
    return out;
  }

  var api={segment:segment,buildShell:buildShell,mirrorMesh:mirrorMesh,
    scaleMesh:scaleMesh,bbox:bbox,edgeReport:edgeReport,crc32:crc32,zipStore:zipStore};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  global.PartScan=api;
})(typeof window!=='undefined'?window:this);
