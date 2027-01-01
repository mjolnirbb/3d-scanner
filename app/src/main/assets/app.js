/* 3D Scanner app logic. Offline, no external resources.
   Profile-traced parametric reconstruction, not full photogrammetry. */
(function () {
  'use strict';
  var G = window.ScannerGeometry;
  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function num(v, d) { var n = parseFloat(v); return isFinite(n) ? n : d; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var ANGLES = ['Front', 'Back', 'Left', 'Right', 'Top', 'Detail'];
  var REF_PRESETS = {
    card: { mm: 85.6, hint: 'Standard bank/ID card long edge: 85.6 mm.' },
    ruler: { mm: 100, hint: 'Mark a 100 mm segment on the ruler, or type your segment length.' },
    coin: { mm: 25, hint: 'Type your coin diameter in mm.' },
    battery: { mm: 50.5, hint: 'AA battery length: about 50.5 mm.' },
    a4: { mm: 297, hint: 'A4 long edge: 297 mm.' },
    custom: { mm: 100, hint: 'Type the agreed dimension of your reference.' }
  };

  var state = freshState();
  function freshState() {
    return {
      id: null, name: '', shape: 'tumbler', color: '#334155',
      refType: 'card', refMm: 85.6, tolerance: 2,
      widthMm: 100, depthMm: 100, heightMm: 200,
      photos: {}, // angle -> {dataUrl, quality, blur, exposure}
      profile: G.defaultProfile('tumbler'),
      traced: null, // {points:[{h,r}], fitError, angled}
      check: { label: '', realMm: null, modelMm: null, errorPct: null, pass: null },
      createdAt: null, updatedAt: null
    };
  }

  /* ---------- step navigation ---------- */
  var currentStep = 'agree';
  function goto(step) {
    syncFromForm();
    currentStep = step;
    var secs = document.querySelectorAll('.step');
    for (var i = 0; i < secs.length; i++) {
      secs[i].classList.toggle('on', secs[i].id === 'step-' + step);
    }
    var btns = document.querySelectorAll('#steps button');
    for (var j = 0; j < btns.length; j++) {
      btns[j].classList.toggle('on', btns[j].getAttribute('data-step') === step);
    }
    window.scrollTo(0, 0);
    if (step === 'capture') onEnterCapture();
    if (step === 'measure') drawMeasure();
    if (step === 'profile') drawProfile();
    if (step === 'model') drawModel();
    if (step === 'saved') renderSaved();
  }
  document.querySelectorAll('#steps button').forEach(function (b) {
    b.addEventListener('click', function () { goto(b.getAttribute('data-step')); });
  });
  document.querySelectorAll('[data-goto]').forEach(function (b) {
    b.addEventListener('click', function () { goto(b.getAttribute('data-goto')); });
  });
  $('btnSavedTop').addEventListener('click', function () { goto('saved'); });

  /* ---------- form sync ---------- */
  function syncFromForm() {
    state.name = $('fName').value.trim();
    var newShape = $('fShape').value;
    if (newShape !== state.shape) {
      state.shape = newShape;
      state.profile = G.defaultProfile(newShape);
      state.traced = null;
    }
    state.color = $('fColor').value || '#334155';
    state.refType = $('fRefType').value;
    state.refMm = Math.max(0.1, num($('fRefMm').value, 85.6));
    state.tolerance = Math.max(0.1, num($('fTol').value, 2));
    if ($('fW').value) state.widthMm = Math.max(1, num($('fW').value, state.widthMm));
    if ($('fD').value) state.depthMm = Math.max(1, num($('fD').value, state.depthMm));
    if ($('fH').value) state.heightMm = Math.max(1, num($('fH').value, state.heightMm));
  }
  function syncToForm() {
    $('fName').value = state.name || '';
    $('fShape').value = state.shape;
    $('fColor').value = state.color || '#334155';
    $('fRefType').value = state.refType;
    $('fRefMm').value = state.refMm;
    $('fTol').value = state.tolerance;
    $('fW').value = state.widthMm;
    $('fD').value = state.depthMm;
    $('fH').value = state.heightMm;
    $('refHint').textContent = (REF_PRESETS[state.refType] || {}).hint || '';
    renderAngles();
  }
  $('fRefType').addEventListener('change', function () {
    var p = REF_PRESETS[this.value];
    if (p) { $('fRefMm').value = p.mm; $('refHint').textContent = p.hint; }
  });
  $('fShape').addEventListener('change', function () {
    syncFromForm(); drawProfile(); drawModel();
  });

  /* ---------- camera permission (first, before Take photo) ---------- */
  var permGranted = null; // null unknown, true/false
  function nativeBridge() {
    return (window.ScannerNative && typeof window.ScannerNative === 'object')
      ? window.ScannerNative : null;
  }
  window.__cameraPermissionResult = function (granted) {
    permGranted = !!granted;
    updatePermUI();
    if (!granted) {
      $('permText').textContent =
        'Camera permission denied. Take photo needs it on this phone. ' +
        'Tap Allow camera to retry, open App settings to grant it, or use gallery photos.';
    }
  };
  function checkPermission() {
    var nb = nativeBridge();
    if (nb && nb.hasCameraPermission) {
      try { permGranted = !!nb.hasCameraPermission(); } catch (e) { permGranted = null; }
    } else if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'camera' }).then(function (st) {
        permGranted = st.state === 'granted';
        updatePermUI();
      }).catch(function () { /* keep unknown */ });
    }
    updatePermUI();
  }
  function requestPermission() {
    var nb = nativeBridge();
    if (nb && nb.requestCameraPermission) {
      nb.requestCameraPermission(); // result via __cameraPermissionResult
    } else if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      // Browser fallback: a short stream request prompts for permission.
      navigator.mediaDevices.getUserMedia({ video: true }).then(function (s) {
        s.getTracks().forEach(function (t) { t.stop(); });
        window.__cameraPermissionResult(true);
      }).catch(function () { window.__cameraPermissionResult(false); });
    } else {
      window.__cameraPermissionResult(false);
    }
  }
  function updatePermUI() {
    var box = $('permBox');
    if (permGranted === true) {
      box.hidden = true;
    } else {
      box.hidden = false;
      if (permGranted === null) {
        $('permText').textContent =
          'Camera permission first: allow it so Take photo returns your photo.';
      }
    }
    renderAngles();
  }
  $('btnPerm').addEventListener('click', requestPermission);
  $('btnSettings').addEventListener('click', function () {
    var nb = nativeBridge();
    if (nb && nb.openAppSettings) nb.openAppSettings();
  });
  function onEnterCapture() {
    checkPermission();
    if (permGranted === false || permGranted === null) {
      // Request up front at Capture start (spike finding: Take photo
      // before permission returned without a photo on A51 and Oppo).
      requestPermission();
    }
  }

  /* ---------- capture ---------- */
  var pendingAngle = 'Front';
  function renderAngles() {
    var grid = $('angleGrid');
    if (!grid) return;
    var done = 0, html = '';
    ANGLES.forEach(function (angle) {
      var ph = state.photos[angle];
      if (ph) done++;
      html += '<div class="angle' + (ph ? ' done' : '') + '">' +
        (ph ? '<img src="' + ph.dataUrl + '" alt="' + angle + ' photo">'
            : '<div class="ph">+</div>') +
        '<b>' + angle + (ph ? ' &#10003;' : '') + '</b>' +
        '<div class="q">' + (ph ? esc(ph.quality || '') : 'not captured') + '</div>' +
        '<button type="button" data-take="' + angle + '"' +
          (permGranted === false ? ' disabled' : '') + '>' +
          (ph ? 'Retake photo' : 'Take photo') + '</button>' +
        '<button type="button" data-gallery="' + angle + '">Gallery</button>' +
        '</div>';
    });
    grid.innerHTML = html;
    $('coverage').textContent = done + ' / 6';
    grid.querySelectorAll('[data-take]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (permGranted !== true) {
          pendingAngle = b.getAttribute('data-take');
          requestPermission();
          $('permBox').hidden = false;
          return;
        }
        pendingAngle = b.getAttribute('data-take');
        $('fileCamera').value = '';
        $('fileCamera').click();
      });
    });
    grid.querySelectorAll('[data-gallery]').forEach(function (b) {
      b.addEventListener('click', function () {
        pendingAngle = b.getAttribute('data-gallery');
        $('fileGallery').value = '';
        $('fileGallery').click();
      });
    });
  }
  function onFileChosen(input) {
    var file = input.files && input.files[0];
    if (!file) return;
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      storePhoto(pendingAngle, img);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      alert('Could not read that photo. Try again.');
    };
    img.src = url;
  }
  $('fileCamera').addEventListener('change', function () { onFileChosen(this); });
  $('fileGallery').addEventListener('change', function () { onFileChosen(this); });

  function storePhoto(angle, img) {
    var maxDim = 1600;
    var scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    var w = Math.max(1, Math.round(img.naturalWidth * scale));
    var h = Math.max(1, Math.round(img.naturalHeight * scale));
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    var q = qualityScore(c);
    state.photos[angle] = {
      dataUrl: c.toDataURL('image/jpeg', 0.82),
      width: w, height: h,
      blur: q.blur, exposure: q.exposure, quality: q.label
    };
    if (angle === 'Front') { taps = []; state.traced = null; skinCache = null; }
    renderAngles();
  }

  function qualityScore(canvas) {
    var s = 160;
    var c = document.createElement('canvas');
    c.width = s; c.height = Math.max(1, Math.round(s * canvas.height / canvas.width));
    var ctx = c.getContext('2d');
    ctx.drawImage(canvas, 0, 0, c.width, c.height);
    var d;
    try { d = ctx.getImageData(0, 0, c.width, c.height).data; }
    catch (e) { return { blur: 0, exposure: 0, label: 'quality n/a' }; }
    var gray = new Float32Array(c.width * c.height);
    var sum = 0, clipped = 0, i;
    for (i = 0; i < gray.length; i++) {
      var g = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      gray[i] = g; sum += g;
      if (g < 8 || g > 247) clipped++;
    }
    var mean = sum / gray.length;
    var lapVar = 0, count = 0, lapMean = 0;
    var laps = [];
    for (var y = 1; y < c.height - 1; y++) {
      for (var x = 1; x < c.width - 1; x++) {
        var idx = y * c.width + x;
        var lap = 4 * gray[idx] - gray[idx - 1] - gray[idx + 1] -
          gray[idx - c.width] - gray[idx + c.width];
        laps.push(lap); lapMean += lap; count++;
      }
    }
    lapMean /= Math.max(1, count);
    laps.forEach(function (v) { lapVar += (v - lapMean) * (v - lapMean); });
    lapVar /= Math.max(1, count);
    var blurScore = clamp(Math.round(Math.log10(lapVar + 1) * 33), 0, 100);
    var clipPct = clipped / gray.length * 100;
    var expScore = clamp(Math.round(100 - Math.abs(mean - 128) * 0.45 - clipPct * 0.8), 0, 100);
    var label = 'sharp ' + blurScore + ' · light ' + expScore +
      (blurScore < 35 ? ' · blurry, retake' : '') +
      (expScore < 40 ? ' · poor light' : '');
    return { blur: blurScore, exposure: expScore, label: label };
  }

  /* ---------- live preview ---------- */
  var liveStream = null;
  $('btnLive').addEventListener('click', function () {
    if (liveStream) { stopLive(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('liveStatus').textContent =
        'Live preview unavailable: getUserMedia missing. Use Take photo.';
      return;
    }
    $('liveStatus').textContent = 'Starting live preview...';
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    }).then(function (stream) {
      liveStream = stream;
      var v = $('liveVideo');
      v.srcObject = stream; v.hidden = false;
      v.play();
      $('btnLive').textContent = 'Stop live preview';
      $('btnSnap').hidden = false;
      permGranted = true; updatePermUI();
      $('liveStatus').textContent = 'LIVE PREVIEW: PASS — guidance only; Take photo for measuring.';
    }).catch(function (err) {
      $('liveStatus').textContent = 'LIVE PREVIEW: FAIL — ' +
        (err && err.name ? err.name : 'Error') + ': ' +
        (err && err.message ? err.message : err) +
        ' — falling back to Take photo.';
      if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
        permGranted = false; updatePermUI();
      }
    });
  });
  function stopLive() {
    if (liveStream) liveStream.getTracks().forEach(function (t) { t.stop(); });
    liveStream = null;
    $('liveVideo').hidden = true;
    $('liveVideo').srcObject = null;
    $('btnLive').textContent = 'Start live preview';
    $('btnSnap').hidden = true;
    $('liveStatus').textContent = 'Live preview off. Take photo is recommended for measuring.';
  }
  $('btnSnap').addEventListener('click', function () {
    var v = $('liveVideo');
    if (!v.videoWidth) return;
    var c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    var img = new Image();
    img.onload = function () {
      // Snap into the first missing angle, else Front.
      var target = ANGLES.filter(function (a) { return !state.photos[a]; })[0] || 'Front';
      storePhoto(target, img);
      $('liveStatus').textContent = 'Snapped frame saved as ' + target + ' photo.';
    };
    img.src = c.toDataURL('image/jpeg', 0.9);
  });

  /* ---------- measure: tap-to-measure ---------- */
  var taps = []; // up to 6 points in canvas coords
  var TAP_LABELS = ['reference start', 'reference end', 'width left',
    'width right', 'object top', 'object bottom'];
  var measureImg = null, measureImgKey = '';
  function loadPhotoImage(angle, cb) {
    var ph = state.photos[angle];
    if (!ph) { cb(null); return; }
    var img = new Image();
    img.onload = function () { cb(img); };
    img.onerror = function () { cb(null); };
    img.src = ph.dataUrl;
  }
  function containRect(cw, ch, iw, ih) {
    var s = Math.min(cw / iw, ch / ih);
    var w = iw * s, h = ih * s;
    return { x: (cw - w) / 2, y: (ch - h) / 2, w: w, h: h, s: s };
  }
  function drawMeasure() {
    var canvas = $('measureCanvas');
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    var ph = state.photos.Front;
    if (!ph) {
      ctx.fillStyle = '#64748b'; ctx.font = '15px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('No front photo yet', canvas.width / 2, canvas.height / 2);
      $('tapStatus').textContent =
        'No front photo yet — capture one first, or type dimensions below.';
      return;
    }
    var key = ph.dataUrl.length + ':' + ph.width;
    function paint(img) {
      if (!img) return;
      var r = containRect(canvas.width, canvas.height, img.naturalWidth, img.naturalHeight);
      ctx.drawImage(img, r.x, r.y, r.w, r.h);
      var colors = ['#22d3ee', '#22d3ee', '#f59e0b', '#f59e0b', '#4ade80', '#4ade80'];
      for (var i = 0; i < taps.length; i++) {
        ctx.fillStyle = colors[i];
        ctx.beginPath(); ctx.arc(taps[i].x, taps[i].y, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#0b1220'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(String(i + 1), taps[i].x, taps[i].y + 3.5);
        if (i % 2 === 1) {
          ctx.strokeStyle = colors[i]; ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(taps[i - 1].x, taps[i - 1].y);
          ctx.lineTo(taps[i].x, taps[i].y); ctx.stroke();
        }
      }
      updateTapStatus();
    }
    if (measureImg && measureImgKey === key) paint(measureImg);
    else loadPhotoImage('Front', function (img) {
      measureImg = img; measureImgKey = key; paint(img);
    });
  }
  function dist(a, b) {
    var dx = a.x - b.x, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function tapResults() {
    if (taps.length < 2) return null;
    var refPx = dist(taps[0], taps[1]);
    if (refPx < 4) return null;
    var mmPerPx = state.refMm / refPx;
    var out = { mmPerPx: mmPerPx };
    if (taps.length >= 4) out.widthMm = dist(taps[2], taps[3]) * mmPerPx;
    if (taps.length >= 6) out.heightMm = dist(taps[4], taps[5]) * mmPerPx;
    return out;
  }
  function updateTapStatus() {
    var el = $('tapStatus');
    if (taps.length < 6) {
      el.textContent = 'Tap ' + (taps.length + 1) + ' of 6: ' + TAP_LABELS[taps.length] + '.';
    } else {
      el.textContent = 'All 6 taps done. Apply, or clear to redo.';
    }
    var r = tapResults();
    if (r) {
      $('measureResult').textContent = 'Tap scale: ' + r.mmPerPx.toFixed(3) +
        ' mm/px' +
        (r.widthMm ? ' · width ≈ ' + r.widthMm.toFixed(1) + ' mm' : '') +
        (r.heightMm ? ' · height ≈ ' + r.heightMm.toFixed(1) + ' mm' : '');
    }
  }
  function canvasPoint(canvas, ev) {
    var rect = canvas.getBoundingClientRect();
    var cx = (ev.touches && ev.touches[0]) ? ev.touches[0].clientX : ev.clientX;
    var cy = (ev.touches && ev.touches[0]) ? ev.touches[0].clientY : ev.clientY;
    return {
      x: (cx - rect.left) * canvas.width / rect.width,
      y: (cy - rect.top) * canvas.height / rect.height
    };
  }
  $('measureCanvas').addEventListener('click', function (ev) {
    if (!state.photos.Front || taps.length >= 6) return;
    taps.push(canvasPoint(this, ev));
    drawMeasure();
  });
  $('btnTapClear').addEventListener('click', function () {
    taps = []; $('measureResult').textContent = ''; drawMeasure();
  });
  $('btnTapApply').addEventListener('click', function () {
    syncFromForm();
    var r = tapResults();
    if (!r || (!r.widthMm && !r.heightMm)) {
      $('measureResult').textContent =
        'Tap at least the reference ends plus width or height ends first.';
      return;
    }
    if (r.widthMm) {
      state.widthMm = Math.round(r.widthMm * 10) / 10;
      if (!$('fD').value || num($('fD').value, 0) === num($('fW').value, -1)) {
        state.depthMm = state.widthMm; // round objects: depth = width default
      }
    }
    if (r.heightMm) state.heightMm = Math.round(r.heightMm * 10) / 10;
    syncToForm();
    $('measureResult').textContent = 'Applied: ' + state.widthMm + ' × ' +
      state.depthMm + ' × ' + state.heightMm + ' mm (edit typed values to override).';
  });

  /* ---------- profile: trace, drag, typed ---------- */
  var profileImg = null, profileImgKey = '';
  var dragIdx = -1;
  // Plot area inside profile canvas: object silhouette centred.
  function profilePlot(canvas) {
    return { cx: canvas.width / 2, top: 26, bottom: canvas.height - 26,
             maxHalf: canvas.width * 0.36 };
  }
  function profilePointXY(canvas, pt) {
    var p = profilePlot(canvas);
    return { x: p.cx + pt.r * p.maxHalf, y: p.bottom - pt.h * (p.bottom - p.top) };
  }
  function drawProfile() {
    var canvas = $('profileCanvas');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    var ph = state.photos.Front;
    function paint(img) {
      var p = profilePlot(canvas);
      if (img) {
        var r = containRect(canvas.width, canvas.height, img.naturalWidth, img.naturalHeight);
        ctx.globalAlpha = 0.45;
        ctx.drawImage(img, r.x, r.y, r.w, r.h);
        ctx.globalAlpha = 1;
      }
      // centre axis
      ctx.strokeStyle = '#334155'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(p.cx, p.top - 8); ctx.lineTo(p.cx, p.bottom + 8); ctx.stroke();
      ctx.setLineDash([]);
      // traced silhouette (cyan, both sides)
      if (state.traced && state.traced.points.length) {
        ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2;
        [1, -1].forEach(function (side) {
          ctx.beginPath();
          state.traced.points.forEach(function (pt, i) {
            var xy = profilePointXY(canvas, pt);
            var x = p.cx + side * (xy.x - p.cx);
            if (i === 0) ctx.moveTo(x, xy.y); else ctx.lineTo(x, xy.y);
          });
          ctx.stroke();
        });
      }
      // model profile (amber, both sides) + draggable points (right)
      var prof = G.normalizeProfile(state.profile, state.shape);
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2.5;
      [1, -1].forEach(function (side) {
        ctx.beginPath();
        prof.forEach(function (pt, i) {
          var xy = profilePointXY(canvas, pt);
          var x = p.cx + side * (xy.x - p.cx);
          if (i === 0) ctx.moveTo(x, xy.y); else ctx.lineTo(x, xy.y);
        });
        ctx.stroke();
      });
      prof.forEach(function (pt, i) {
        var xy = profilePointXY(canvas, pt);
        ctx.fillStyle = i === dragIdx ? '#fde68a' : '#f59e0b';
        ctx.beginPath(); ctx.arc(xy.x, xy.y, 8, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#0b1220'; ctx.lineWidth = 2; ctx.stroke();
      });
      updateProfileStatus();
    }
    if (!ph) { paint(null); return; }
    var key = ph.dataUrl.length + ':' + ph.width;
    if (profileImg && profileImgKey === key) paint(profileImg);
    else loadPhotoImage('Front', function (img) {
      profileImg = img; profileImgKey = key; paint(img);
    });
  }
  function fitErrorPct() {
    if (!state.traced || !state.traced.points.length) return null;
    var prof = G.normalizeProfile(state.profile, state.shape);
    var sum = 0;
    state.traced.points.forEach(function (pt) {
      sum += Math.abs(G.profileRadiusAt(prof, pt.h) - pt.r);
    });
    return sum / state.traced.points.length * 100;
  }
  function updateProfileStatus() {
    var el = $('profileStatus');
    var parts = [];
    parts.push(state.profile.length + ' profile points · shape ' + state.shape);
    var fe = fitErrorPct();
    if (fe !== null) parts.push('silhouette fit error ' + fe.toFixed(1) + '%');
    if (state.traced && state.traced.angled) {
      parts.push('WARNING: photo looks angled — retake straight-on at object ' +
        'height, further back with zoom if possible, before trusting this profile');
    }
    if (!state.photos.Front) parts.push('no front photo: drag points or type measurements');
    el.textContent = parts.join(' · ');
  }
  function profilePointer(canvas, ev, isDown) {
    var pt = canvasPoint(canvas, ev);
    var prof = G.normalizeProfile(state.profile, state.shape);
    if (isDown) {
      dragIdx = -1;
      var best = 30;
      prof.forEach(function (q, i) {
        var xy = profilePointXY(canvas, q);
        var d = dist(pt, xy);
        if (d < best) { best = d; dragIdx = i; }
      });
      if (dragIdx >= 0) state.profile = prof;
    }
    if (dragIdx >= 0) {
      var p = profilePlot(canvas);
      var q = state.profile[dragIdx];
      q.r = clamp(Math.abs(pt.x - p.cx) / p.maxHalf, 0.03, 1);
      if (dragIdx > 0 && dragIdx < state.profile.length - 1) {
        var lo = state.profile[dragIdx - 1].h + 0.01;
        var hi = state.profile[dragIdx + 1].h - 0.01;
        q.h = clamp((p.bottom - pt.y) / (p.bottom - p.top), lo, Math.max(lo, hi));
      }
      drawProfile();
    }
    if (ev.preventDefault) ev.preventDefault();
  }
  (function bindProfileDrag() {
    var canvas = $('profileCanvas');
    canvas.addEventListener('mousedown', function (ev) { profilePointer(canvas, ev, true); });
    canvas.addEventListener('mousemove', function (ev) {
      if (dragIdx >= 0) profilePointer(canvas, ev, false);
    });
    canvas.addEventListener('mouseup', function () { dragIdx = -1; drawProfile(); });
    canvas.addEventListener('touchstart', function (ev) { profilePointer(canvas, ev, true); }, { passive: false });
    canvas.addEventListener('touchmove', function (ev) {
      if (dragIdx >= 0) profilePointer(canvas, ev, false);
    }, { passive: false });
    canvas.addEventListener('touchend', function () { dragIdx = -1; drawProfile(); });
  })();

  function tracePhoto(angle) {
    var ph = state.photos[angle];
    if (!ph) {
      $('profileStatus').textContent = 'No ' + angle + ' photo to trace — capture one first.';
      return;
    }
    loadPhotoImage(angle, function (img) {
      if (!img) return;
      var W = 240;
      var H = Math.max(1, Math.round(W * img.naturalHeight / img.naturalWidth));
      var c = document.createElement('canvas');
      c.width = W; c.height = H;
      var ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, W, H);
      var data;
      try { data = ctx.getImageData(0, 0, W, H).data; }
      catch (e) {
        $('profileStatus').textContent = 'Trace failed: could not read photo pixels.';
        return;
      }
      // Background colour from corners.
      function px(x, y) {
        var i = (y * W + x) * 4;
        return [data[i], data[i + 1], data[i + 2]];
      }
      var corners = [px(2, 2), px(W - 3, 2), px(2, H - 3), px(W - 3, H - 3)];
      var bg = [0, 1, 2].map(function (k) {
        return corners.reduce(function (s, c2) { return s + c2[k]; }, 0) / 4;
      });
      function isFg(x, y) {
        var p = px(x, y);
        var d = Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]);
        return d > 70;
      }
      var rows = [], minY = H, maxY = -1, x, y;
      for (y = 0; y < H; y++) {
        var minX = W, maxX = -1, count = 0;
        for (x = 0; x < W; x++) {
          if (isFg(x, y)) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            count++;
          }
        }
        rows.push(count > W * 0.02 ? { minX: minX, maxX: maxX, count: count } : null);
        if (rows[y]) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
      }
      if (maxY <= minY) {
        $('profileStatus').textContent =
          'Trace found no clear silhouette — use a plain contrasting background, ' +
          'or drag points / type measurements.';
        return;
      }
      var maxHalf = 0, centres = [];
      for (y = minY; y <= maxY; y++) {
        if (!rows[y]) continue;
        maxHalf = Math.max(maxHalf, (rows[y].maxX - rows[y].minX) / 2);
        centres.push({ y: y, cx: (rows[y].minX + rows[y].maxX) / 2 });
      }
      var N = 14, points = [];
      for (var i = 0; i < N; i++) {
        var hFrac = i / (N - 1);
        var yy = Math.round(maxY - hFrac * (maxY - minY));
        var row = rows[yy];
        var half = row ? (row.maxX - row.minX) / 2 : maxHalf * 0.5;
        points.push({ h: hFrac, r: clamp(half / maxHalf, 0.03, 1) });
      }
      // Angled-photo heuristic: silhouette centre drifts top vs bottom.
      var topC = centres.slice(0, Math.max(1, centres.length / 5 | 0));
      var botC = centres.slice(-Math.max(1, centres.length / 5 | 0));
      function avgCx(a) {
        return a.reduce(function (s, c2) { return s + c2.cx; }, 0) / Math.max(1, a.length);
      }
      var angled = Math.abs(avgCx(topC) - avgCx(botC)) > W * 0.06;
      state.traced = { points: points, angled: angled, angle: angle };
      state.profile = points.map(function (q) { return { h: q.h, r: q.r }; });
      drawProfile();
    });
  }
  $('btnTrace').addEventListener('click', function () { tracePhoto('Front'); });
  $('btnTraceSide').addEventListener('click', function () {
    tracePhoto(state.photos.Left ? 'Left' : 'Right');
  });
  $('btnProfileReset').addEventListener('click', function () {
    syncFromForm();
    state.profile = G.defaultProfile(state.shape);
    drawProfile();
  });
  $('btnProfileTyped').addEventListener('click', function () {
    syncFromForm();
    var H = num($('pH').value, state.heightMm);
    var widest = num($('pWidest').value, state.widthMm);
    var top = num($('pTop').value, NaN);
    var lidH = num($('pLidH').value, NaN);
    var shoulder = num($('pShoulder').value, NaN);
    var base = num($('pBase').value, NaN);
    var footH = num($('pFootH').value, NaN);
    if (H > 0) state.heightMm = H;
    if (widest > 0) { state.widthMm = widest; state.depthMm = widest; }
    var maxD = Math.max(widest || 0, top || 0, shoulder || 0, base || 0, 1);
    function rOf(d, fallback) { return isFinite(d) && d > 0 ? clamp(d / maxD, 0.03, 1) : fallback; }
    var pts = [];
    pts.push({ h: 0, r: rOf(base, 0.8) });
    if (isFinite(footH) && footH > 0 && footH < H) {
      pts.push({ h: clamp(footH / H, 0.01, 0.5), r: rOf(base, 0.8) * 0.96 });
      pts.push({ h: clamp(footH / H + 0.03, 0.02, 0.6), r: rOf(widest, 1) });
    }
    pts.push({ h: 0.45, r: rOf(widest, 1) });
    if (isFinite(shoulder) && shoulder > 0) {
      var sh = isFinite(lidH) && lidH > 0 ? clamp(1 - lidH / H - 0.04, 0.5, 0.95) : 0.8;
      pts.push({ h: sh, r: rOf(shoulder, 0.95) });
    }
    if (isFinite(lidH) && lidH > 0 && lidH < H) {
      pts.push({ h: clamp(1 - lidH / H, 0.55, 0.98), r: rOf(top, 0.92) });
      pts.push({ h: clamp(1 - lidH / H + 0.015, 0.56, 0.99), r: rOf(top, 0.92) * 0.97 });
    }
    pts.push({ h: 1, r: rOf(top, 0.9) });
    state.profile = G.normalizeProfile(pts, state.shape);
    syncToForm();
    drawProfile();
    $('profileStatus').textContent =
      'Typed profile applied (typed values win over trace). ' + $('profileStatus').textContent;
  });

  /* ---------- model renderer (canvas software, Lite-friendly) ---------- */
  var rotY = -0.6, rotX = 0.32;
  var skinCache = null;
  function currentMesh(segments) {
    syncFromForm();
    return G.buildMesh({
      shape: state.shape, widthMm: state.widthMm, depthMm: state.depthMm,
      heightMm: state.heightMm, profile: state.profile, segments: segments
    });
  }
  function skinSampler(cb) {
    if (skinCache) { cb(skinCache); return; }
    if (!state.photos.Front) { cb(null); return; }
    loadPhotoImage('Front', function (img) {
      if (!img) { cb(null); return; }
      var s = 96;
      var c = document.createElement('canvas');
      c.width = s; c.height = s;
      var ctx = c.getContext('2d');
      // Centre-crop square: object roughly fills front photo centre.
      var side = Math.min(img.naturalWidth, img.naturalHeight);
      ctx.drawImage(img, (img.naturalWidth - side) / 2,
        (img.naturalHeight - side) / 2, side, side, 0, 0, s, s);
      try {
        skinCache = { data: ctx.getImageData(0, 0, s, s).data, size: s };
      } catch (e) { skinCache = null; }
      cb(skinCache);
    });
  }
  function shadeColor(rgb, f) {
    return 'rgb(' + Math.round(clamp(rgb[0] * f, 0, 1) * 255) + ',' +
      Math.round(clamp(rgb[1] * f, 0, 1) * 255) + ',' +
      Math.round(clamp(rgb[2] * f, 0, 1) * 255) + ')';
  }
  function drawModel() {
    var canvas = $('modelCanvas');
    if (!canvas || currentStep !== 'model') {
      // Still allow explicit draws when entering the step.
      if (!canvas) return;
    }
    skinSampler(function (skin) { paintModel(canvas, skin); });
  }
  function paintModel(canvas, skin) {
    syncFromForm();
    var lite = $('optLite').checked;
    var mesh = currentMesh(lite ? 28 : 56);
    var ctx = canvas.getContext('2d');
    var W = canvas.width, H = canvas.height;
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#16233c'); grad.addColorStop(1, '#0b1220');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

    var showRef = $('optRef').checked;
    var refMm = state.refMm;
    var gap = Math.max(12, state.widthMm * 0.15);
    var totalW = state.widthMm + (showRef ? gap + refMm : 0);
    var scale = Math.min(W * 0.86 / totalW, H * 0.8 / Math.max(state.heightMm, refMm));
    var originX = W / 2 - (showRef ? (gap + refMm) * scale / 2 : 0);
    var originY = H * 0.54;

    var cosY = Math.cos(rotY), sinY = Math.sin(rotY);
    var cosX = Math.cos(rotX), sinX = Math.sin(rotX);
    function project(x, y, z) {
      var x1 = x * cosY + z * sinY;
      var z1 = -x * sinY + z * cosY;
      var y2 = y * cosX - z1 * sinX;
      var z2 = y * sinX + z1 * cosX;
      return { x: originX + x1 * scale, y: originY - y2 * scale, z: z2 };
    }
    // Ground shadow ellipse.
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(originX, originY + state.heightMm / 2 * scale * cosX + 8,
      state.widthMm * scale * 0.55, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    var faces = [];
    function addMeshFaces(m, rgb, offsetX, useSkin) {
      var p = m.positions, idx = m.indices, uv = m.uvs;
      for (var i = 0; i < idx.length; i += 3) {
        var a = idx[i], b = idx[i + 1], c = idx[i + 2];
        var pa = project(p[a * 3] + offsetX, p[a * 3 + 1], p[a * 3 + 2]);
        var pb = project(p[b * 3] + offsetX, p[b * 3 + 1], p[b * 3 + 2]);
        var pc = project(p[c * 3] + offsetX, p[c * 3 + 1], p[c * 3 + 2]);
        var n = G.faceNormal(p, a, b, c);
        // Rotate normal like points; light from upper-left-front.
        var nx1 = n[0] * cosY + n[2] * sinY;
        var nz1 = -n[0] * sinY + n[2] * cosY;
        var ny2 = n[1] * cosX - nz1 * sinX;
        var nz2 = n[1] * sinX + nz1 * cosX;
        var light = clamp(0.38 + 0.75 * Math.max(0,
          -nx1 * 0.45 + ny2 * 0.55 + nz2 * 0.7), 0.18, 1.12);
        var base = rgb;
        if (useSkin && skin) {
          var u = (uv[a * 2] + uv[b * 2] + uv[c * 2]) / 3;
          var v = (uv[a * 2 + 1] + uv[b * 2 + 1] + uv[c * 2 + 1]) / 3;
          // Front of object is u=0.5; map u 0.25..0.75 across photo width.
          var su = clamp((u - 0.25) * 2, 0, 0.999);
          var sv = clamp(1 - v, 0, 0.999);
          var si = ((sv * skin.size | 0) * skin.size + (su * skin.size | 0)) * 4;
          base = [skin.data[si] / 255, skin.data[si + 1] / 255, skin.data[si + 2] / 255];
        }
        faces.push({
          pts: [pa, pb, pc], z: (pa.z + pb.z + pc.z) / 3,
          color: shadeColor(base, light)
        });
      }
    }
    addMeshFaces(mesh, G.hexToRgb(state.color), 0,
      $('optSkin').checked && !!skin);
    if (showRef) {
      var refMesh = G.buildMesh({
        shape: 'box', widthMm: refMm, depthMm: refMm, heightMm: refMm, segments: 4
      });
      // Sit reference block on same ground line as object base.
      var refOffsetX = state.widthMm / 2 + gap + refMm / 2;
      var refMeshShifted = {
        positions: refMesh.positions.map(function (v, i) {
          return i % 3 === 1 ? v + (refMm - state.heightMm) / 2 : v;
        }),
        indices: refMesh.indices, uvs: refMesh.uvs
      };
      addMeshFaces(refMeshShifted, [0.13, 0.83, 0.93], refOffsetX, false);
    }
    faces.sort(function (a, b) { return a.z - b.z; });
    faces.forEach(function (f) {
      ctx.fillStyle = f.color;
      ctx.strokeStyle = 'rgba(2,6,23,0.18)';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(f.pts[0].x, f.pts[0].y);
      ctx.lineTo(f.pts[1].x, f.pts[1].y);
      ctx.lineTo(f.pts[2].x, f.pts[2].y);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    });

    if ($('optDims').checked) {
      ctx.strokeStyle = '#f59e0b'; ctx.fillStyle = '#fbbf24';
      ctx.lineWidth = 1.4; ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
      var bl = project(-state.widthMm / 2, -state.heightMm / 2, state.depthMm / 2);
      var br = project(state.widthMm / 2, -state.heightMm / 2, state.depthMm / 2);
      var ty = Math.max(bl.y, br.y) + 18;
      ctx.beginPath(); ctx.moveTo(bl.x, ty); ctx.lineTo(br.x, ty); ctx.stroke();
      ctx.fillText(state.widthMm + ' mm', (bl.x + br.x) / 2, ty + 15);
      var hb = project(-state.widthMm / 2, -state.heightMm / 2, 0);
      var ht = project(-state.widthMm / 2, state.heightMm / 2, 0);
      var hx = Math.min(hb.x, ht.x) - 16;
      ctx.beginPath(); ctx.moveTo(hx, hb.y); ctx.lineTo(hx, ht.y); ctx.stroke();
      ctx.save();
      ctx.translate(hx - 6, (hb.y + ht.y) / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(state.heightMm + ' mm', 0, 0);
      ctx.restore();
      if (showRef) {
        ctx.fillStyle = '#67e8f9';
        var rp = project(state.widthMm / 2 + gap + refMm / 2,
          -state.heightMm / 2 + refMm, 0);
        ctx.fillText('ref ' + refMm + ' mm', rp.x, rp.y - 8);
      }
    }
    $('modelDims').textContent = 'Exact agreed size: ' + state.widthMm + ' × ' +
      state.depthMm + ' × ' + state.heightMm + ' mm · ' +
      (mesh.indices.length / 3) + ' triangles' + (lite ? ' (Lite)' : '') + '.';
  }
  (function bindModelDrag() {
    var canvas = $('modelCanvas');
    var dragging = false, lastX = 0, lastY = 0;
    function start(ev) {
      dragging = true;
      var p = canvasPoint(canvas, ev); lastX = p.x; lastY = p.y;
    }
    function move(ev) {
      if (!dragging) return;
      var p = canvasPoint(canvas, ev);
      rotY += (p.x - lastX) * 0.012;
      rotX = clamp(rotX + (p.y - lastY) * 0.008, -0.2, 1.2);
      lastX = p.x; lastY = p.y;
      drawModel();
      if (ev.preventDefault) ev.preventDefault();
    }
    canvas.addEventListener('mousedown', start);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mouseup', function () { dragging = false; });
    canvas.addEventListener('touchstart', start, { passive: true });
    canvas.addEventListener('touchmove', move, { passive: false });
    canvas.addEventListener('touchend', function () { dragging = false; });
  })();
  ['optLite', 'optDims', 'optSkin', 'optRef'].forEach(function (id) {
    $(id).addEventListener('change', drawModel);
  });

  /* ---------- validation ---------- */
  $('vPreset').addEventListener('change', function () {
    syncFromForm();
    var map = { width: state.widthMm, depth: state.depthMm, height: state.heightMm };
    if (map[this.value]) $('vModel').value = map[this.value];
  });
  $('btnValidate').addEventListener('click', function () {
    syncFromForm();
    var real = num($('vReal').value, NaN);
    var model = num($('vModel').value, NaN);
    var el = $('validateResult');
    if (!(real > 0) || !(model > 0)) {
      el.textContent = 'Enter real and model measurements in mm.';
      return;
    }
    var err = Math.abs(model - real) / real * 100;
    var pass = err <= state.tolerance;
    state.check = {
      label: $('vLabel').value.trim(), realMm: real, modelMm: model,
      errorPct: Math.round(err * 100) / 100, pass: pass
    };
    el.innerHTML = (state.check.label ? esc(state.check.label) + ': ' : '') +
      'real ' + real + ' mm vs model ' + model + ' mm — error ' +
      err.toFixed(2) + '% vs tolerance ' + state.tolerance + '%: ' +
      (pass ? '<span class="pass">PASS</span>' : '<span class="fail">FAIL</span>');
  });

  /* ---------- saved scans: IndexedDB + localStorage fallback ---------- */
  var DB_NAME = 'scanner3d', STORE = 'scans';
  function idb(cb) {
    if (!window.indexedDB) { cb(null); return; }
    var req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = function () {
      req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = function () { cb(req.result); };
    req.onerror = function () { cb(null); };
  }
  function storageAll(cb) {
    idb(function (db) {
      if (!db) {
        try { cb(JSON.parse(localStorage.getItem('scanner3d-scans') || '[]')); }
        catch (e) { cb([]); }
        return;
      }
      var tx = db.transaction(STORE, 'readonly');
      var req = tx.objectStore(STORE).getAll();
      req.onsuccess = function () { cb(req.result || []); };
      req.onerror = function () { cb([]); };
    });
  }
  function storagePut(scan, cb) {
    idb(function (db) {
      if (!db) {
        storageAll(function (all) {
          var next = all.filter(function (s) { return s.id !== scan.id; });
          next.push(scan);
          try {
            localStorage.setItem('scanner3d-scans', JSON.stringify(next));
            cb(true);
          } catch (e) { cb(false); }
        });
        return;
      }
      var tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(scan);
      tx.oncomplete = function () { cb(true); };
      tx.onerror = function () { cb(false); };
    });
  }
  function storageDelete(id, cb) {
    idb(function (db) {
      if (!db) {
        storageAll(function (all) {
          try {
            localStorage.setItem('scanner3d-scans',
              JSON.stringify(all.filter(function (s) { return s.id !== id; })));
          } catch (e) { /* ignore */ }
          cb();
        });
        return;
      }
      var tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = function () { cb(); };
      tx.onerror = function () { cb(); };
    });
  }
  $('btnSave').addEventListener('click', function () {
    syncFromForm();
    var now = new Date().toISOString();
    if (!state.id) { state.id = 'scan-' + Date.now(); state.createdAt = now; }
    state.updatedAt = now;
    if (!state.name) state.name = 'Untitled scan';
    var copy = JSON.parse(JSON.stringify(state));
    storagePut(copy, function (ok) {
      $('saveStatus').textContent = ok
        ? 'Saved "' + state.name + '" on this phone (' +
          Object.keys(state.photos).length + ' photos, profile ' +
          state.profile.length + ' pts).'
        : 'Save failed: storage full or unavailable. Export JSON as backup.';
    });
  });
  function renderSaved() {
    var list = $('savedList');
    list.innerHTML = '<p class="hint">Loading...</p>';
    storageAll(function (all) {
      if (!all.length) {
        list.innerHTML = '<p class="hint">No saved scans yet.</p>';
        return;
      }
      all.sort(function (a, b) {
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      });
      list.innerHTML = '';
      all.forEach(function (scan) {
        var div = document.createElement('div');
        div.className = 'savedItem';
        var front = scan.photos && scan.photos.Front;
        div.innerHTML =
          (front ? '<img src="' + front.dataUrl + '" alt="">' : '') +
          '<div class="meta"><b>' + esc(scan.name || 'Untitled') + '</b><br>' +
          esc(scan.shape) + ' · ' + scan.widthMm + ' × ' + scan.depthMm + ' × ' +
          scan.heightMm + ' mm · ref ' + scan.refMm + ' mm<br>' +
          Object.keys(scan.photos || {}).length + ' photos · profile ' +
          (scan.profile ? scan.profile.length : 0) + ' pts' +
          (scan.check && scan.check.pass !== null && scan.check.pass !== undefined
            ? ' · check ' + (scan.check.pass ? 'PASS' : 'FAIL') +
              ' (' + scan.check.errorPct + '%)' : '') +
          '<br>' + esc(String(scan.updatedAt || '').slice(0, 10)) + '</div>';
        var openBtn = document.createElement('button');
        openBtn.type = 'button'; openBtn.textContent = 'Open';
        openBtn.addEventListener('click', function () {
          state = Object.assign(freshState(), JSON.parse(JSON.stringify(scan)));
          taps = []; skinCache = null; measureImg = null; profileImg = null;
          syncToForm();
          goto('profile');
        });
        var delBtn = document.createElement('button');
        delBtn.type = 'button'; delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', function () {
          if (!confirm('Delete saved scan "' + (scan.name || 'Untitled') + '"?')) return;
          storageDelete(scan.id, renderSaved);
        });
        div.appendChild(openBtn);
        div.appendChild(delBtn);
        list.appendChild(div);
      });
    });
  }

  /* ---------- exports ---------- */
  function bytesToBase64(bytes) {
    var bin = '', chunk = 0x8000, i;
    for (i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  function saveExport(filename, mime, bytes) {
    var nb = nativeBridge();
    if (nb && nb.saveFile) {
      try {
        var result = nb.saveFile(filename, mime, bytesToBase64(bytes));
        $('exportStatus').textContent = String(result || ('Saved ' + filename));
        return;
      } catch (e) {
        $('exportStatus').textContent = 'Native save failed (' + e + '), trying download...';
      }
    }
    var blob = new Blob([bytes], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url); a.remove();
    }, 4000);
    $('exportStatus').textContent = 'Exported ' + filename + ' (' + bytes.length + ' bytes).';
  }
  function exportReport(mesh) {
    var bb = G.bbox(mesh);
    return {
      app: '3D Scanner', version: '0.2.0',
      method: 'profile-traced parametric reconstruction (not full photogrammetry)',
      name: state.name, shape: state.shape, color: state.color,
      reference: { type: state.refType, agreedMm: state.refMm, tolerancePct: state.tolerance },
      dimensionsMm: {
        width: state.widthMm, depth: state.depthMm, height: state.heightMm
      },
      exportBboxMm: {
        width: Math.round(bb.size[0] * 1000) / 1000,
        height: Math.round(bb.size[1] * 1000) / 1000,
        depth: Math.round(bb.size[2] * 1000) / 1000
      },
      profile: G.normalizeProfile(state.profile, state.shape),
      silhouetteFitErrorPct: fitErrorPct(),
      photos: Object.keys(state.photos).map(function (angle) {
        var p = state.photos[angle];
        return { angle: angle, width: p.width, height: p.height,
                 blurScore: p.blur, exposureScore: p.exposure };
      }),
      validation: state.check,
      exportedAt: new Date().toISOString()
    };
  }
  document.querySelectorAll('[data-export]').forEach(function (b) {
    b.addEventListener('click', function () {
      syncFromForm();
      var kind = b.getAttribute('data-export');
      var mesh = currentMesh(64);
      var base = (state.name || 'scan').replace(/[^a-z0-9-_]+/gi, '-')
        .replace(/^-+|-+$/g, '') || 'scan';
      try {
        if (kind === 'stl') {
          saveExport(base + '.stl', 'model/stl', G.toSTL(mesh));
        } else if (kind === 'obj') {
          saveExport(base + '.obj', 'text/plain',
            new TextEncoder().encode(G.toOBJ(mesh, base)));
        } else if (kind === 'glb') {
          saveExport(base + '.glb', 'model/gltf-binary',
            G.toGLB(mesh, base, state.color));
        } else if (kind === 'json') {
          saveExport(base + '.json', 'application/json',
            new TextEncoder().encode(JSON.stringify(exportReport(mesh), null, 2)));
        }
      } catch (e) {
        $('exportStatus').textContent = 'Export failed: ' + (e && e.message ? e.message : e);
      }
    });
  });

  /* ---------- init ---------- */
  syncToForm();
  checkPermission();
  $('diagLine').textContent = 'origin ' + location.origin +
    ' · secure ' + window.isSecureContext +
    ' · getUserMedia ' + !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) +
    ' · v0.2.0';
})();
