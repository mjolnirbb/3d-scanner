/* 3D Scanner geometry + export module.
   Pure JS, no DOM: also loadable in Node for bbox verification tests.
   Units are millimetres. Origin at object centre, Y up, base at y=-H/2.
   Profile points: {h:0..1 bottom->top, r:0..1 of max radius}. */
(function (global) {
  'use strict';

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function num(v, d) { var n = parseFloat(v); return isFinite(n) ? n : d; }

  var DEFAULT_PROFILES = {
    cylinder: [
      { h: 0, r: 0.96 }, { h: 0.02, r: 1 }, { h: 0.98, r: 1 }, { h: 1, r: 0.96 }
    ],
    tumbler: [
      { h: 0, r: 0.72 }, { h: 0.015, r: 0.76 }, { h: 0.04, r: 0.73 },
      { h: 0.07, r: 0.78 }, { h: 0.45, r: 0.88 }, { h: 0.78, r: 0.97 },
      { h: 0.84, r: 1 }, { h: 0.86, r: 0.94 }, { h: 0.88, r: 0.99 },
      { h: 0.93, r: 0.99 }, { h: 0.95, r: 0.94 }, { h: 1, r: 0.9 }
    ],
    bottle: [
      { h: 0, r: 0.92 }, { h: 0.03, r: 1 }, { h: 0.55, r: 1 },
      { h: 0.72, r: 0.92 }, { h: 0.84, r: 0.45 }, { h: 0.88, r: 0.34 },
      { h: 0.94, r: 0.34 }, { h: 0.95, r: 0.4 }, { h: 1, r: 0.4 }
    ],
    can: [
      { h: 0, r: 0.9 }, { h: 0.02, r: 0.97 }, { h: 0.05, r: 1 },
      { h: 0.92, r: 1 }, { h: 0.96, r: 0.94 }, { h: 0.985, r: 0.86 },
      { h: 1, r: 0.84 }
    ],
    jar: [
      { h: 0, r: 0.9 }, { h: 0.03, r: 1 }, { h: 0.7, r: 1 },
      { h: 0.78, r: 0.94 }, { h: 0.82, r: 0.98 }, { h: 0.9, r: 0.98 },
      { h: 0.92, r: 0.93 }, { h: 1, r: 0.93 }
    ],
    mug: [
      { h: 0, r: 0.88 }, { h: 0.03, r: 0.96 }, { h: 0.08, r: 1 },
      { h: 0.92, r: 1 }, { h: 0.97, r: 0.97 }, { h: 1, r: 0.94 }
    ],
    cone: [
      { h: 0, r: 1 }, { h: 0.02, r: 0.99 }, { h: 0.98, r: 0.04 }, { h: 1, r: 0.02 }
    ],
    box: [
      { h: 0, r: 1 }, { h: 1, r: 1 }
    ],
    vase: [
      { h: 0, r: 0.62 }, { h: 0.04, r: 0.78 }, { h: 0.35, r: 1 },
      { h: 0.68, r: 0.72 }, { h: 0.86, r: 0.48 }, { h: 0.94, r: 0.52 },
      { h: 1, r: 0.62 }
    ],
    bowl: [
      { h: 0, r: 0.42 }, { h: 0.08, r: 0.5 }, { h: 0.35, r: 0.78 },
      { h: 0.75, r: 0.96 }, { h: 1, r: 1 }
    ],
    bucket: [
      { h: 0, r: 0.72 }, { h: 0.04, r: 0.76 }, { h: 0.9, r: 0.97 },
      { h: 0.96, r: 1 }, { h: 1, r: 0.98 }
    ],
    pot: [
      { h: 0, r: 0.66 }, { h: 0.05, r: 0.7 }, { h: 0.82, r: 0.92 },
      { h: 0.88, r: 1 }, { h: 1, r: 1 }
    ],
    sphere: [
      { h: 0, r: 0.03 }, { h: 0.12, r: 0.62 }, { h: 0.3, r: 0.92 },
      { h: 0.5, r: 1 }, { h: 0.7, r: 0.92 }, { h: 0.88, r: 0.62 },
      { h: 1, r: 0.03 }
    ],
    egg: [
      { h: 0, r: 0.03 }, { h: 0.14, r: 0.72 }, { h: 0.38, r: 1 },
      { h: 0.68, r: 0.86 }, { h: 0.9, r: 0.52 }, { h: 1, r: 0.03 }
    ],
    capsule: [
      { h: 0, r: 0.03 }, { h: 0.08, r: 0.72 }, { h: 0.18, r: 1 },
      { h: 0.82, r: 1 }, { h: 0.92, r: 0.72 }, { h: 1, r: 0.03 }
    ],
    pyramid: [
      { h: 0, r: 1 }, { h: 0.02, r: 0.98 }, { h: 0.98, r: 0.04 },
      { h: 1, r: 0.02 }
    ],
    tube: [
      { h: 0, r: 1 }, { h: 0.03, r: 0.96 }, { h: 0.97, r: 0.96 },
      { h: 1, r: 1 }
    ],
    plate: [
      { h: 0, r: 0.48 }, { h: 0.18, r: 0.55 }, { h: 0.55, r: 0.86 },
      { h: 1, r: 1 }
    ],
    freeform: [
      { h: 0, r: 0.78 }, { h: 0.25, r: 0.95 }, { h: 0.55, r: 1 },
      { h: 0.82, r: 0.88 }, { h: 1, r: 0.72 }
    ]
  };

  function defaultProfile(shape) {
    var p = DEFAULT_PROFILES[shape] || DEFAULT_PROFILES.cylinder;
    return p.map(function (q) { return { h: q.h, r: q.r }; });
  }

  function normalizeProfile(profile, shape) {
    var p = (profile && profile.length >= 2) ? profile.slice() : defaultProfile(shape);
    p = p.map(function (q) {
      return { h: clamp(num(q.h, 0), 0, 1), r: clamp(num(q.r, 0.5), 0.01, 1) };
    }).sort(function (a, b) { return a.h - b.h; });
    // Force exact ends so height bbox is exact.
    if (p[0].h > 0) p.unshift({ h: 0, r: p[0].r });
    if (p[p.length - 1].h < 1) p.push({ h: 1, r: p[p.length - 1].r });
    p[0].h = 0; p[p.length - 1].h = 1;
    // Force max radius 1 so width/depth bbox is exact.
    var maxR = 0, i;
    for (i = 0; i < p.length; i++) maxR = Math.max(maxR, p[i].r);
    if (maxR > 0 && maxR !== 1) {
      for (i = 0; i < p.length; i++) p[i].r = clamp(p[i].r / maxR, 0.01, 1);
    }
    return p;
  }

  function profileRadiusAt(profile, h) {
    var p = profile;
    if (h <= p[0].h) return p[0].r;
    for (var i = 1; i < p.length; i++) {
      if (h <= p[i].h) {
        var span = p[i].h - p[i - 1].h || 1;
        var t = (h - p[i - 1].h) / span;
        return p[i - 1].r + (p[i].r - p[i - 1].r) * t;
      }
    }
    return p[p.length - 1].r;
  }

  function MeshBuilder() { this.positions = []; this.indices = []; this.uvs = []; }
  MeshBuilder.prototype.vertex = function (x, y, z, u, v) {
    this.positions.push(x, y, z);
    this.uvs.push(u || 0, v || 0);
    return this.positions.length / 3 - 1;
  };
  MeshBuilder.prototype.tri = function (a, b, c) { this.indices.push(a, b, c); };
  MeshBuilder.prototype.quad = function (a, b, c, d) {
    this.indices.push(a, b, c, a, c, d);
  };

  /* Lathe a profile. cx = centre x offset. rx/rz = max radii. */
  function addLathe(mb, profile, W, D, H, segments, cx, profileDepth, silhouettes, footprint) {
    var rings = [];
    var i, j;
    for (i = 0; i < profile.length; i++) {
      var ring = [];
      var y = -H / 2 + profile[i].h * H;
      for (j = 0; j <= segments; j++) {
        var a = (j / segments) * Math.PI * 2;
        // Start seam at back (-Z) so front (+Z) gets u=0.5 for photo skin.
        var rz = profileDepth ? profileRadiusAt(profileDepth, profile[i].h)
                              : profile[i].r;
        var rx = profile[i].r;
        if (silhouettes && silhouettes.length >= 2) {
          // Visual hull: cross-section radius in direction a is carved by
          // every silhouette strip |cos(a - theta)| * rho <= r_theta(h).
          var rho = 1.3;
          for (var si = 0; si < silhouettes.length; si++) {
            var sil = silhouettes[si];
            var c = Math.abs(Math.cos(a - sil.theta));
            if (c < 0.08) continue;
            var lim = profileRadiusAt(sil.points, profile[i].h) / c;
            if (lim < rho) rho = lim;
          }
          rx = rho; rz = rho;
        }
        if (footprint && footprint.length >= 8) {
          // Top-view footprint carves the plan shape in every direction.
          var fb = ((Math.round(a / (Math.PI * 2) * footprint.length) %
            footprint.length) + footprint.length) % footprint.length;
          var fr = footprint[fb];
          if (fr < rx) rx = fr;
          if (fr < rz) rz = fr;
        }
        var x = cx + Math.sin(a) * rx * (W / 2);
        var z = -Math.cos(a) * rz * (D / 2);
        ring.push(mb.vertex(x, y, z, j / segments, profile[i].h));
      }
      rings.push(ring);
    }
    for (i = 0; i < rings.length - 1; i++) {
      for (j = 0; j < segments; j++) {
        mb.quad(rings[i][j], rings[i][j + 1], rings[i + 1][j + 1], rings[i + 1][j]);
      }
    }
    // Bottom and top caps (fans).
    var bc = mb.vertex(cx, -H / 2, 0, 0.5, 0);
    var tc = mb.vertex(cx, H / 2, 0, 0.5, 1);
    var last = rings.length - 1;
    for (j = 0; j < segments; j++) {
      mb.tri(bc, rings[0][j + 1], rings[0][j]);
      mb.tri(tc, rings[last][j], rings[last][j + 1]);
    }
  }

  function addBox(mb, cx, cy, cz, sx, sy, sz) {
    var x0 = cx - sx / 2, x1 = cx + sx / 2;
    var y0 = cy - sy / 2, y1 = cy + sy / 2;
    var z0 = cz - sz / 2, z1 = cz + sz / 2;
    var v = [
      mb.vertex(x0, y0, z1, 0, 0), mb.vertex(x1, y0, z1, 1, 0),
      mb.vertex(x1, y1, z1, 1, 1), mb.vertex(x0, y1, z1, 0, 1),
      mb.vertex(x1, y0, z0, 0, 0), mb.vertex(x0, y0, z0, 1, 0),
      mb.vertex(x0, y1, z0, 1, 1), mb.vertex(x1, y1, z0, 0, 1)
    ];
    mb.quad(v[0], v[1], v[2], v[3]); // front
    mb.quad(v[4], v[5], v[6], v[7]); // back
    mb.quad(v[1], v[4], v[7], v[2]); // right
    mb.quad(v[5], v[0], v[3], v[6]); // left
    mb.quad(v[3], v[2], v[7], v[6]); // top
    mb.quad(v[5], v[4], v[1], v[0]); // bottom
  }

  /* Mug handle: tube along an arc in the XY plane. Total width incl.
     handle must equal W; body diameter is 0.78W. */
  function addMugHandle(mb, W, H, bodyCx, bodyR) {
    var tubeR = Math.min(W * 0.055, H * 0.07);
    var arcCx = bodyCx + bodyR * 0.55;
    var arcRx = (W / 2 - tubeR) - arcCx;
    var arcRy = H * 0.30;
    var arcCy = H * 0.02;
    var steps = 20, sides = 10, rings = [], i, j;
    for (i = 0; i <= steps; i++) {
      var t = i / steps;
      var ang = -Math.PI * 0.42 + t * Math.PI * 0.84; // -75..75 deg from +X
      var px = arcCx + Math.cos(ang) * arcRx;
      var py = arcCy + Math.sin(ang) * arcRy;
      // Tangent approx for ring orientation.
      var tx = -Math.sin(ang) * arcRx, ty = Math.cos(ang) * arcRy;
      var tl = Math.sqrt(tx * tx + ty * ty) || 1; tx /= tl; ty /= tl;
      var ring = [];
      for (j = 0; j <= sides; j++) {
        var b = (j / sides) * Math.PI * 2;
        var nx = -ty * Math.cos(b), ny = tx * Math.cos(b), nz = Math.sin(b);
        ring.push(mb.vertex(px + nx * tubeR, py + ny * tubeR, nz * tubeR, t, j / sides));
      }
      rings.push(ring);
    }
    for (i = 0; i < steps; i++) {
      for (j = 0; j < sides; j++) {
        mb.quad(rings[i][j], rings[i][j + 1], rings[i + 1][j + 1], rings[i + 1][j]);
      }
    }
  }

  function buildMesh(opts) {
    opts = opts || {};
    var shape = opts.shape || 'cylinder';
    var W = Math.max(1, num(opts.widthMm, 100));
    var D = Math.max(1, num(opts.depthMm, W));
    var H = Math.max(1, num(opts.heightMm, 100));
    var segments = clamp(Math.round(num(opts.segments, 48)), 8, 96);
    var profile = normalizeProfile(opts.profile, shape);
    var profileDepth = opts.profileDepth && opts.profileDepth.length >= 2
      ? normalizeProfile(opts.profileDepth, shape) : null;
    var silhouettes = (opts.silhouettes || []).filter(function (sil) {
      return sil && sil.points && sil.points.length >= 2;
    }).map(function (sil) {
      return { theta: sil.theta || 0,
               points: normalizeProfile(sil.points, shape) };
    });
    if (silhouettes.length < 2) silhouettes = null;
    var footprint = opts.footprint && opts.footprint.length >= 8
      ? opts.footprint : null;
    var mb = new MeshBuilder();
    if (shape === 'box') {
      addBox(mb, 0, 0, 0, W, H, D);
      // Lid slab inside the agreed bbox.
      addBox(mb, 0, H / 2 - H * 0.03, 0, W * 0.96, H * 0.06, D * 0.96);
    } else if (shape === 'pyramid') {
      addLathe(mb, profile, W, D, H, 4, 0, profileDepth, silhouettes, footprint);
    } else if (shape === 'mug') {
      var bodyW = W * 0.78;
      var bodyCx = -W / 2 + bodyW / 2;
      addLathe(mb, profile, bodyW, D, H, segments, bodyCx, profileDepth, silhouettes, footprint);
      addMugHandle(mb, W, H, bodyCx, bodyW / 2);
    } else {
      addLathe(mb, profile, W, D, H, segments, 0, profileDepth, silhouettes, footprint);
    }
    return {
      positions: mb.positions, indices: mb.indices, uvs: mb.uvs,
      profile: profile, shape: shape,
      widthMm: W, depthMm: D, heightMm: H
    };
  }

  function bbox(mesh) {
    var p = mesh.positions;
    var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (var i = 0; i < p.length; i += 3) {
      for (var k = 0; k < 3; k++) {
        if (p[i + k] < min[k]) min[k] = p[i + k];
        if (p[i + k] > max[k]) max[k] = p[i + k];
      }
    }
    return {
      min: min, max: max,
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
    };
  }

  function faceNormal(p, a, b, c) {
    var ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
    var ux = p[b * 3] - ax, uy = p[b * 3 + 1] - ay, uz = p[b * 3 + 2] - az;
    var vx = p[c * 3] - ax, vy = p[c * 3 + 1] - ay, vz = p[c * 3 + 2] - az;
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    var l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    return [nx / l, ny / l, nz / l];
  }

  function vertexNormals(mesh) {
    var p = mesh.positions, idx = mesh.indices;
    var n = new Array(p.length);
    var i;
    for (i = 0; i < n.length; i++) n[i] = 0;
    for (i = 0; i < idx.length; i += 3) {
      var fn = faceNormal(p, idx[i], idx[i + 1], idx[i + 2]);
      for (var k = 0; k < 3; k++) {
        var vi = idx[i + k] * 3;
        n[vi] += fn[0]; n[vi + 1] += fn[1]; n[vi + 2] += fn[2];
      }
    }
    for (i = 0; i < n.length; i += 3) {
      var l = Math.sqrt(n[i] * n[i] + n[i + 1] * n[i + 1] + n[i + 2] * n[i + 2]) || 1;
      n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
    }
    return n;
  }

  /* Binary STL. Returns Uint8Array. Y-up converted to Z-up for printers:
     (x, y, z) -> (x, -z, y) so height is Z and base sits at z=0. */
  function toSTL(mesh) {
    var p = mesh.positions, idx = mesh.indices;
    var triCount = idx.length / 3;
    var buf = new ArrayBuffer(84 + triCount * 50);
    var dv = new DataView(buf);
    var H = mesh.heightMm;
    dv.setUint32(80, triCount, true);
    var off = 84;
    function conv(vi) {
      return [p[vi * 3], -p[vi * 3 + 2], p[vi * 3 + 1] + H / 2];
    }
    for (var i = 0; i < idx.length; i += 3) {
      var a = conv(idx[i]), b = conv(idx[i + 1]), c = conv(idx[i + 2]);
      var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      var vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      var l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      dv.setFloat32(off, nx / l, true);
      dv.setFloat32(off + 4, ny / l, true);
      dv.setFloat32(off + 8, nz / l, true);
      var pts = [a, b, c];
      for (var k = 0; k < 3; k++) {
        dv.setFloat32(off + 12 + k * 12, pts[k][0], true);
        dv.setFloat32(off + 16 + k * 12, pts[k][1], true);
        dv.setFloat32(off + 20 + k * 12, pts[k][2], true);
      }
      dv.setUint16(off + 48, 0, true);
      off += 50;
    }
    return new Uint8Array(buf);
  }

  function toOBJ(mesh, name) {
    var p = mesh.positions, idx = mesh.indices, uv = mesh.uvs;
    var n = vertexNormals(mesh);
    var H = mesh.heightMm;
    var lines = ['# 3D Scanner - profile-traced parametric reconstruction (mm)',
      '# Not full photogrammetry. Height is +Z, base at z=0.',
      'o ' + String(name || 'scan').replace(/\s+/g, '_')];
    var i;
    for (i = 0; i < p.length; i += 3) {
      var line = 'v ' + p[i].toFixed(4) + ' ' + (-p[i + 2]).toFixed(4) + ' ' +
        (p[i + 1] + H / 2).toFixed(4);
      if (mesh.colors) line += ' ' + mesh.colors[i].toFixed(3) + ' ' +
        mesh.colors[i + 1].toFixed(3) + ' ' + mesh.colors[i + 2].toFixed(3);
      lines.push(line);
    }
    for (i = 0; i < uv.length; i += 2) {
      lines.push('vt ' + uv[i].toFixed(4) + ' ' + uv[i + 1].toFixed(4));
    }
    for (i = 0; i < n.length; i += 3) {
      lines.push('vn ' + n[i].toFixed(4) + ' ' + (-n[i + 2]).toFixed(4) + ' ' +
        n[i + 1].toFixed(4));
    }
    for (i = 0; i < idx.length; i += 3) {
      var a = idx[i] + 1, b = idx[i + 1] + 1, c = idx[i + 2] + 1;
      lines.push('f ' + a + '/' + a + '/' + a + ' ' + b + '/' + b + '/' + b +
        ' ' + c + '/' + c + '/' + c);
    }
    return lines.join('\n') + '\n';
  }

  function hexToRgb(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return [0.7, 0.7, 0.7];
    var v = parseInt(m[1], 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  }

  /* Minimal binary glTF 2.0 (GLB): one mesh, positions/normals/uv/indices,
     PBR base colour. Metres, Y-up, base at y=0 (glTF convention). */
  function toGLB(mesh, name, colorHex) {
    var p = mesh.positions, idx = mesh.indices, uv = mesh.uvs;
    var normals = vertexNormals(mesh);
    var vCount = p.length / 3;
    var H = mesh.heightMm;
    var posF = new Float32Array(p.length);
    var i;
    var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (i = 0; i < p.length; i += 3) {
      posF[i] = p[i] / 1000;
      posF[i + 1] = (p[i + 1] + H / 2) / 1000;
      posF[i + 2] = p[i + 2] / 1000;
      for (var k = 0; k < 3; k++) {
        if (posF[i + k] < min[k]) min[k] = posF[i + k];
        if (posF[i + k] > max[k]) max[k] = posF[i + k];
      }
    }
    var norF = new Float32Array(normals);
    var uvF = new Float32Array(uv);
    var idx32 = new Uint32Array(idx);
    var colF = mesh.colors ? new Float32Array(mesh.colors) : null;
    var chunks = colF ? [posF, norF, uvF, colF, idx32] : [posF, norF, uvF, idx32];
    var binLen = 0, offsets = [];
    chunks.forEach(function (c) {
      while (binLen % 4) binLen++;
      offsets.push(binLen);
      binLen += c.byteLength;
    });
    var rgb = hexToRgb(colorHex);
    var gltf = {
      asset: { version: '2.0', generator: '3D Scanner (profile-traced parametric)' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, name: String(name || 'scan') }],
      meshes: [{
        name: String(name || 'scan'),
        primitives: [{
          attributes: colF ? { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, COLOR_0: 3 }
            : { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
          indices: colF ? 4 : 3, material: 0
        }]
      }],
      materials: [{
        name: 'scan-material',
        pbrMetallicRoughness: {
          baseColorFactor: [rgb[0], rgb[1], rgb[2], 1],
          metallicFactor: 0.0, roughnessFactor: 0.65
        }
      }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: vCount, type: 'VEC3', min: min, max: max },
        { bufferView: 1, componentType: 5126, count: vCount, type: 'VEC3' },
        { bufferView: 2, componentType: 5126, count: vCount, type: 'VEC2' }
      ].concat(colF ? [
        { bufferView: 3, componentType: 5126, count: vCount, type: 'VEC3' },
        { bufferView: 4, componentType: 5125, count: idx.length, type: 'SCALAR' }
      ] : [
        { bufferView: 3, componentType: 5125, count: idx.length, type: 'SCALAR' }
      ]),
      bufferViews: [
        { buffer: 0, byteOffset: offsets[0], byteLength: posF.byteLength, target: 34962 },
        { buffer: 0, byteOffset: offsets[1], byteLength: norF.byteLength, target: 34962 },
        { buffer: 0, byteOffset: offsets[2], byteLength: uvF.byteLength, target: 34962 },
        { buffer: 0, byteOffset: offsets[3], byteLength: idx32.byteLength, target: 34963 }
      ],
      buffers: [{ byteLength: binLen }]
    };
    var jsonStr = JSON.stringify(gltf);
    while (jsonStr.length % 4) jsonStr += ' ';
    var jsonBytes = new Uint8Array(jsonStr.length);
    for (i = 0; i < jsonStr.length; i++) jsonBytes[i] = jsonStr.charCodeAt(i) & 0xff;
    var total = 12 + 8 + jsonBytes.length + 8 + binLen;
    var buf = new ArrayBuffer(total);
    var dv = new DataView(buf);
    var out = new Uint8Array(buf);
    dv.setUint32(0, 0x46546C67, true); // 'glTF'
    dv.setUint32(4, 2, true);
    dv.setUint32(8, total, true);
    dv.setUint32(12, jsonBytes.length, true);
    dv.setUint32(16, 0x4E4F534A, true); // 'JSON'
    out.set(jsonBytes, 20);
    var binOff = 20 + jsonBytes.length;
    dv.setUint32(binOff, binLen, true);
    dv.setUint32(binOff + 4, 0x004E4942, true); // 'BIN\0'
    chunks.forEach(function (c, ci) {
      out.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength),
        binOff + 8 + offsets[ci]);
    });
    return out;
  }

  var api = {
    DEFAULT_PROFILES: DEFAULT_PROFILES,
    defaultProfile: defaultProfile,
    normalizeProfile: normalizeProfile,
    profileRadiusAt: profileRadiusAt,
    buildMesh: buildMesh,
    bbox: bbox,
    vertexNormals: vertexNormals,
    faceNormal: faceNormal,
    toSTL: toSTL,
    toOBJ: toOBJ,
    toGLB: toGLB,
    hexToRgb: hexToRgb
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ScannerGeometry = api;
})(typeof window !== 'undefined' ? window : this);
