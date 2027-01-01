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

  // Guided orbit: 8 views around (45° apart) + top + detail.
  var ANGLES = ['Front', 'FrontRight', 'Right', 'BackRight', 'Back',
    'BackLeft', 'Left', 'FrontLeft', 'Top', 'Detail'];
  var ANGLE_LABELS = { Front: 'Depan ⭐', FrontRight: 'Depan-kanan 45°',
    Right: 'Kanan 90°', BackRight: 'Belakang-kanan', Back: 'Belakang',
    BackLeft: 'Belakang-kiri', Left: 'Kiri 90°', FrontLeft: 'Depan-kiri 45°',
    Top: 'Atas', Detail: 'Detail' };
  // Width-axis angle of each view's silhouette strip (radians).
  var ANGLE_THETA = { Front: Math.PI / 2, FrontRight: Math.PI / 4,
    Right: 0, BackRight: -Math.PI / 4, Back: Math.PI / 2,
    BackLeft: Math.PI / 4, Left: 0, FrontLeft: -Math.PI / 4 };
  var SHAPE_LABELS = { tumbler:'Tumbler', bottle:'Botol', can:'Kaleng', jar:'Toples',
    mug:'Mug', bowl:'Mangkuk', plate:'Piring', bucket:'Ember', box:'Kotak',
    cylinder:'Silinder', cone:'Kerucut', pyramid:'Piramida', sphere:'Bola',
    egg:'Telur', capsule:'Kapsul', tube:'Tabung', vase:'Vas', pot:'Pot tanaman',
    freeform:'Bentuk bebas' };
  var STEP_HINTS = { agree:'Langkah 1 dari 5 — siapkan benda dan pembanding ukuran',
    capture:'Langkah 2 dari 5 — foto Depan dulu, sudut lain menyusul',
    measure:'Langkah 3 dari 5 — ketuk 6 titik atau ketik ukurannya',
    profile:'Langkah 4 dari 5 — ikuti bentuk foto, geser titik kuning',
    model:'Langkah 5 dari 5 — putar hasilnya, simpan, lalu ekspor',
    saved:'Scan yang tersimpan di HP ini' };
  var REF_PRESETS = {
    sticker: { mm: 50, widthMm: 30, hint: 'Referensi resmi: stiker persegi panjang yang ditempel rata di benda. Isi ukuran stiker aslimu P × L (mm) — contoh 50 × 30. Tempel di permukaan paling rata menghadap kamera, jangan melengkung, warna stiker beda jauh dari benda biar terdeteksi otomatis.' },
    card: { mm: 85.6, hint: 'Sisi panjang kartu bank/KTP standar: 85,6 mm. Letakkan kartunya di samping benda.' },
    ruler: { mm: 100, hint: 'Tandai bagian penggaris yang terlihat, misalnya 100 mm, atau ketik panjang tandamu.' },
    coin: { mm: 25, hint: 'Ketik diameter koinmu dalam mm.' },
    battery: { mm: 50.5, hint: 'Panjang baterai AA sekitar 50,5 mm.' },
    a4: { mm: 297, hint: 'Sisi panjang kertas A4: 297 mm.' },
    custom: { mm: 100, hint: 'Tulis nama pembandingmu dan panjang P-nya. Lebar L boleh kosong.' }
  };

  var state = freshState();
  function freshState() {
    return {
      id: null, name: '', shape: 'tumbler', shapeLabel: '', color: '#334155',
      refType: 'sticker', refLabel: 'Stiker persegi panjang', refMm: 50, refWidthMm: 30, tolerance: 2,
      widthMm: 100, depthMm: 100, heightMm: 200,
      photos: {}, // angle -> {dataUrl, quality, blur, exposure}
      profile: G.defaultProfile('tumbler'),
      traced: null, // front silhouette {points, angled, photoKey}
      profileDepth: null, // side silhouette points -> depth shape
      silhouettes: {}, // angle -> {points, photoKey} visual hull
      footprint: null, footprintKey: null, // top-view radial shape
      manualProfile: false, // user dragged points: auto must not overwrite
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
    var order = ['agree','capture','measure','profile','model'];
    var idx = order.indexOf(step);
    $('progressBar').style.width = (idx >= 0 ? (idx + 1) * 20 : 100) + '%';
    $('stepHint').textContent = STEP_HINTS[step] || '';
    saveDraft();
    window.scrollTo(0, 0);
    if (step === 'capture') onEnterCapture();
    if (step === 'measure') drawMeasure();
    if (step === 'profile') { drawProfile(); autoProfile(); }
    if (step === 'model') { autoProfile(); drawModel(); }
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
    state.shapeLabel = $('fShapeLabel').value.trim();
    state.color = $('fColor').value || '#334155';
    state.refType = $('fRefType').value;
    state.refLabel = $('fRefLabel').value.trim();
    state.refWidthMm = $('fRefWidth').value ? Math.max(0, num($('fRefWidth').value, 0)) : null;
    state.refMm = Math.max(0.1, num($('fRefMm').value, 85.6));
    state.tolerance = Math.max(0.1, num($('fTol').value, 2));
    if ($('fW').value) state.widthMm = Math.max(1, num($('fW').value, state.widthMm));
    if ($('fD').value) state.depthMm = Math.max(1, num($('fD').value, state.depthMm));
    if ($('fH').value) state.heightMm = Math.max(1, num($('fH').value, state.heightMm));
  }
  function syncToForm() {
    $('fName').value = state.name || '';
    $('fShape').value = SHAPE_LABELS[state.shape] ? state.shape : 'freeform';
    $('fShapeLabel').value = state.shapeLabel || '';
    $('shapeLabelWrap').hidden = state.shape !== 'freeform';
    $('fColor').value = state.color || '#334155';
    $('fRefType').value = state.refType;
    $('fRefLabel').value = state.refLabel || '';
    $('refLabelWrap').hidden = state.refType !== 'custom';
    $('fRefWidth').value = state.refWidthMm == null ? '' : state.refWidthMm;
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
    if (p) {
      $('fRefMm').value = p.mm;
      if (p.widthMm) $('fRefWidth').value = p.widthMm;
      $('refHint').textContent = p.hint;
    }
    $('refLabelWrap').hidden = this.value !== 'custom';
  });
  $('fShape').addEventListener('change', function () {
    $('shapeLabelWrap').hidden = this.value !== 'freeform';
    syncFromForm(); drawProfile(); drawModel();
  });
  // Shape search: filter options, keep grouped select simple on old phones.
  $('fShapeSearch').addEventListener('input', function () {
    var q = this.value.trim().toLowerCase(), first = null;
    Array.prototype.forEach.call($('fShape').options, function (o) {
      var show = !q || o.textContent.toLowerCase().indexOf(q) >= 0;
      o.hidden = !show;
      if (show && !first) first = o;
    });
    if (q && first && $('fShape').selectedOptions[0] &&
        $('fShape').selectedOptions[0].hidden) {
      $('fShape').value = first.value;
      $('fShape').dispatchEvent(new Event('change'));
    }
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
        'Izin kamera ditolak. Tombol Ambil foto membutuhkannya di HP ini. Ketuk Izinkan kamera untuk coba lagi, buka Pengaturan aplikasi, atau pakai foto galeri.';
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
          'Izinkan kamera dulu ya, supaya foto yang kamu ambil bisa masuk ke aplikasi.';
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
    var nextAngle = ANGLES.filter(function (a) { return !state.photos[a]; })[0];
    ANGLES.forEach(function (angle) {
      var ph = state.photos[angle];
      if (ph) done++;
      html += '<div class="angle' + (ph ? ' done' : '') +
        (angle === nextAngle ? ' next' : '') + '">' +
        (ph ? '<img src="' + ph.dataUrl + '" alt="' + angle + ' photo">'
            : '<div class="ph">+</div>') +
        '<b>' + ANGLE_LABELS[angle] + (ph ? ' &#10003;' : '') + '</b>' +
        '<div class="q">' + (ph ? esc(ph.quality || '') :
          (angle === 'Front' ? 'wajib untuk mengukur' : 'belum difoto')) + '</div>' +
        '<button class="takeBtn" type="button" data-take="' + angle + '"' +
          (permGranted === false ? ' disabled' : '') + '>' +
          (ph ? '📷 Foto ulang' : '📷 Ambil foto') + '</button>' +
        '<button type="button" data-gallery="' + angle + '">Pilih dari galeri</button>' +
        '</div>';
    });
    grid.innerHTML = html;
    $('coverage').textContent = done + ' / ' + ANGLES.length;
    var nh = $('nextAngleHint');
    if (nh) nh.textContent = nextAngle
      ? (nextAngle === 'Front' ? 'Mulai dari foto Depan ya — itu yang dipakai mengukur.'
         : 'Putar bendanya 45°, lalu foto ' + ANGLE_LABELS[nextAngle] +
           '. Makin lengkap kelilingnya, makin mirip bentuk aslinya — atau langsung lanjut mengukur.')
      : 'Semua sudut lengkap. Mantap, lanjut mengukur!';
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
      alert('Foto itu nggak bisa dibaca. Coba foto lain ya.');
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
    if (angle === 'Front') { taps = []; state.traced = null; state.photoBox = null; state.manualProfile = false; skinCache = null; }
    if (angle === 'Left' || angle === 'Right') state.profileDepth = null;
    if (state.silhouettes) delete state.silhouettes[angle];
    if (angle === 'Top') { state.footprint = null; state.footprintKey = null; }
    skinCache = null;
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
    catch (e) { return { blur: 0, exposure: 0, label: 'kualitas tidak terbaca' }; }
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
    var label = 'tajam ' + blurScore + ' · cahaya ' + expScore +
      (blurScore < 35 ? ' · agak blur, foto ulang lebih baik' : '') +
      (expScore < 40 ? ' · cahaya kurang' : '') +
      (blurScore >= 35 && expScore >= 40 ? ' · bagus ✓' : '');
    return { blur: blurScore, exposure: expScore, label: label };
  }

  /* ---------- live preview ---------- */
  var liveStream = null;
  $('btnLive').addEventListener('click', function () {
    if (liveStream) { stopLive(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('liveStatus').textContent =
        'Live camera tidak tersedia di sini. Pakai Ambil foto saja.';
      return;
    }
    $('liveStatus').textContent = 'Menyalakan live camera...';
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    }).then(function (stream) {
      liveStream = stream;
      var v = $('liveVideo');
      v.srcObject = stream; v.hidden = false;
      v.play();
      $('btnLive').textContent = 'Matikan live camera';
      $('btnSnap').hidden = false;
      permGranted = true; updatePermUI();
      $('liveStatus').textContent = 'Live camera jalan ✓ Putar benda 45° tiap jepretan, tombol Jepret menyimpan ke sudut berikutnya.';
    }).catch(function (err) {
      $('liveStatus').textContent = 'Live camera tidak bisa jalan (' +
        (err && err.name ? err.name : 'error') + '). Nggak apa-apa, pakai Ambil foto saja.';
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
    $('btnLive').textContent = '🎥 Nyalakan live camera';
    $('btnSnap').hidden = true;
    $('liveStatus').textContent = 'Live camera mati.';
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
      $('liveStatus').textContent = 'Gambar tersimpan sebagai foto ' + ANGLE_LABELS[target] + '.';
    };
    img.src = c.toDataURL('image/jpeg', 0.9);
  });

  /* ---------- measure: tap-to-measure ---------- */
  var taps = []; // up to 6 points in canvas coords
  var TAP_LABELS = ['ujung kiri stiker/pembanding', 'ujung kanan stiker/pembanding',
    'sisi kiri benda', 'sisi kanan benda', 'ujung atas benda', 'ujung bawah benda'];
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
      ctx.fillText('Belum ada foto Depan', canvas.width / 2, canvas.height / 2);
      $('tapStatus').textContent =
        'Belum ada foto Depan — ambil dulu di langkah Foto, atau ketik P × L × T di bawah.';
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
      el.textContent = 'Ketuk titik ' + (taps.length + 1) + ' dari 6: ' + TAP_LABELS[taps.length] + '.';
    } else {
      el.textContent = '6 titik selesai ✓ Tekan “Pakai hasil titik ini”, atau batalkan titik terakhir kalau meleset.';
    }
    var r = tapResults();
    if (r) {
      $('measureResult').textContent = 'Perkiraan sementara: ' +
        (r.widthMm ? 'P ≈ ' + r.widthMm.toFixed(1) + ' mm' : '') +
        (r.widthMm && r.heightMm ? ' · ' : '') +
        (r.heightMm ? 'T ≈ ' + r.heightMm.toFixed(1) + ' mm' : '');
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
  $('btnStickerDetect').addEventListener('click', function () {
    if (!state.photos.Front) {
      $('measureResult').textContent = 'Ambil foto Depan dulu ya, stikernya harus terlihat.';
      return;
    }
    loadPhotoImage('Front', function (img) {
      if (!img) return;
      var W = 240, H = Math.max(1, Math.round(W * img.naturalHeight / img.naturalWidth));
      var c = document.createElement('canvas'); c.width = W; c.height = H;
      var ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, W, H);
      var data;
      try { data = ctx.getImageData(0, 0, W, H).data; } catch (e) { return; }
      // Sticker = strongly saturated patch (colour very different from object).
      var mask = new Uint8Array(W * H), i, x, y;
      for (i = 0; i < W * H; i++) {
        var r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        if (mx - mn > 70 && mx > 60) mask[i] = 1;
      }
      // Largest connected saturated component.
      var seen = new Uint8Array(W * H), best = null;
      for (i = 0; i < W * H; i++) {
        if (!mask[i] || seen[i]) continue;
        var stack = [i]; seen[i] = 1;
        var n = 0, minX = W, maxX = 0, minY = H, maxY = 0;
        while (stack.length) {
          var cur = stack.pop(); n++;
          x = cur % W; y = (cur / W) | 0;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          [[1,0],[-1,0],[0,1],[0,-1]].forEach(function (d) {
            var nx = x + d[0], ny = y + d[1];
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
            var ni = ny * W + nx;
            if (mask[ni] && !seen[ni]) { seen[ni] = 1; stack.push(ni); }
          });
        }
        if (!best || n > best.n) best = { n: n, minX: minX, maxX: maxX, minY: minY, maxY: maxY };
      }
      var bw = best ? best.maxX - best.minX : 0, bh = best ? best.maxY - best.minY : 0;
      var fill = best && bw > 0 && bh > 0 ? best.n / (bw * bh) : 0;
      if (!best || best.n < 80 || bw < 12 || fill < 0.45) {
        $('measureResult').textContent =
          'Stiker belum terdeteksi otomatis. Pakai stiker warna mencolok yang beda jauh dari benda, atau ketuk manual kedua ujung stikernya.';
        return;
      }
      // Map long edge into measure-canvas coordinates as taps 1-2.
      var canvas = $('measureCanvas');
      var rect = containRect(canvas.width, canvas.height, img.naturalWidth, img.naturalHeight);
      function toCanvas(px, py) {
        return { x: rect.x + px / W * rect.w, y: rect.y + py / H * rect.h };
      }
      var cy = (best.minY + best.maxY) / 2, cx = (best.minX + best.maxX) / 2;
      taps = bw >= bh
        ? [toCanvas(best.minX, cy), toCanvas(best.maxX, cy)]
        : [toCanvas(cx, best.minY), toCanvas(cx, best.maxY)];
      drawMeasure();
      $('measureResult').textContent =
        'Stiker terdeteksi ✓ Titik 1-2 terpasang di ujung panjang stiker (' +
        state.refMm + ' mm). Lanjut ketuk sisi kiri-kanan lalu atas-bawah benda.';
    });
  });
  $('btnTapUndo').addEventListener('click', function () {
    taps.pop(); drawMeasure();
  });
  $('btnTapClear').addEventListener('click', function () {
    taps = []; $('measureResult').textContent = ''; drawMeasure();
  });
  $('btnTapApply').addEventListener('click', function () {
    syncFromForm();
    var r = tapResults();
    if (!r || (!r.widthMm && !r.heightMm)) {
      $('measureResult').textContent =
        'Ketuk dulu kedua ujung pembanding, lalu sisi kiri-kanan atau atas-bawah benda.';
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
    $('measureResult').textContent = 'Dipakai: P ' + state.widthMm + ' × L ' +
      state.depthMm + ' × T ' + state.heightMm + ' mm. Boleh kamu ubah manual kalau punya ukuran persis.';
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
        ctx.globalAlpha = 0.55;
        var box = state.photoBox;
        if (box && box.w > 0.03 && box.h > 0.03) {
          // Register photo so the object box aligns with the profile plot:
          // yellow points then sit on the object's real silhouette.
          var sx = (p.maxHalf * 2) / (box.w * img.naturalWidth);
          var sy = (p.bottom - p.top) / (box.h * img.naturalHeight);
          ctx.drawImage(img, p.cx - p.maxHalf - box.x * img.naturalWidth * sx,
            p.top - box.y * img.naturalHeight * sy,
            img.naturalWidth * sx, img.naturalHeight * sy);
        } else {
          var r = containRect(canvas.width, canvas.height, img.naturalWidth, img.naturalHeight);
          ctx.drawImage(img, r.x, r.y, r.w, r.h);
        }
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
    var hullCount = Object.keys(state.silhouettes || {}).length;
    if (hullCount >= 2) parts.push('bentuk digabung dari ' + hullCount + ' sudut foto');
    parts.push((state.manualProfile ? 'Titik kuning: geseranmu' : 'Titik kuning: otomatis dari foto') + ' · Bentuk: ' + (state.shapeLabel || SHAPE_LABELS[state.shape] || state.shape) + ' · ' + state.profile.length + ' titik bentuk');
    var fe = fitErrorPct();
    if (fe !== null) parts.push('beda dari siluet foto ' + fe.toFixed(1) + '% (makin kecil makin nempel)');
    if (state.traced && state.traced.angled) {
      parts.push('⚠ Foto terlihat miring — foto ulang lurus sejajar tinggi benda, agak jauh lalu zoom, sebelum percaya bentuk ini');
    }
    if (!state.photos.Front) parts.push('belum ada foto Depan: geser titik kuning atau isi ukuran detail');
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
      if (dragIdx >= 0) { state.profile = prof; state.manualProfile = true; }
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

  function tracePhoto(angle, done) {
    var ph = state.photos[angle];
    if (!ph) {
      $('profileStatus').textContent = 'Belum ada foto ' + ANGLE_LABELS[angle] + ' — ambil dulu di langkah Foto ya.';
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
        $('profileStatus').textContent = 'Gagal membaca foto. Coba foto ulang ya.';
        return;
      }
      function px(x, y) {
        var i = (y * W + x) * 4;
        return [data[i], data[i + 1], data[i + 2]];
      }
      // Background model from the whole border, then flood-fill it:
      // foreground is whatever the border flood cannot reach. This
      // survives gradients/shadows far better than a fixed threshold.
      var border = [], bx, by;
      for (bx = 0; bx < W; bx += 4) { border.push(px(bx, 1)); border.push(px(bx, H - 2)); }
      for (by = 0; by < H; by += 4) { border.push(px(1, by)); border.push(px(W - 2, by)); }
      var bg = [0, 1, 2].map(function (k) {
        return border.reduce(function (sum, c2) { return sum + c2[k]; }, 0) / border.length;
      });
      var bgVar = border.reduce(function (sum, c2) {
        return sum + Math.abs(c2[0] - bg[0]) + Math.abs(c2[1] - bg[1]) +
          Math.abs(c2[2] - bg[2]);
      }, 0) / border.length;
      var bgTol = clamp(bgVar * 2.2, 42, 130);
      function bgLike(x, y) {
        var p = px(x, y);
        return Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) +
          Math.abs(p[2] - bg[2]) <= bgTol;
      }
      var reached = new Uint8Array(W * H), stack = [];
      function seed(x, y) {
        var i = y * W + x;
        if (!reached[i] && bgLike(x, y)) { reached[i] = 1; stack.push(i); }
      }
      for (bx = 0; bx < W; bx++) { seed(bx, 0); seed(bx, H - 1); }
      for (by = 0; by < H; by++) { seed(0, by); seed(W - 1, by); }
      while (stack.length) {
        var cur = stack.pop(), cx2 = cur % W, cy2 = (cur / W) | 0;
        if (cx2 > 0) seed(cx2 - 1, cy2);
        if (cx2 < W - 1) seed(cx2 + 1, cy2);
        if (cy2 > 0) seed(cx2, cy2 - 1);
        if (cy2 < H - 1) seed(cx2, cy2 + 1);
      }
      function isFg(x, y) { return !reached[y * W + x]; }
      var rows = [], minY = H, maxY = -1, allMinX = W, allMaxX = -1, x, y;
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
        if (rows[y]) { if (y < minY) minY = y; if (y > maxY) maxY = y; if (minX < allMinX) allMinX = minX; if (maxX > allMaxX) allMaxX = maxX; }
      }
      if (maxY <= minY) {
        $('profileStatus').textContent =
          'Bentuk benda belum ketemu jelas di foto. Pakai latar polos yang warnanya beda jauh dari benda, atau geser titik kuning manual.';
        return;
      }
      if (angle === 'Top') {
        // Footprint: radial extent of the top silhouette in 36 directions.
        var fcx = 0, fcy = 0, fn = 0, fx, fy;
        for (fy = 0; fy < H; fy++) for (fx = 0; fx < W; fx++) {
          if (isFg(fx, fy)) { fcx += fx; fcy += fy; fn++; }
        }
        if (fn > 50) {
          fcx /= fn; fcy /= fn;
          var bins = new Array(36).fill(0);
          for (fy = 0; fy < H; fy++) for (fx = 0; fx < W; fx++) {
            if (!isFg(fx, fy)) continue;
            var dx = fx - fcx, dy = fy - fcy;
            var ang = Math.atan2(dx, -dy); // 0 = up in photo
            var bin = ((Math.round(ang / (Math.PI * 2) * 36) % 36) + 36) % 36;
            var rr = Math.sqrt(dx * dx + dy * dy);
            if (rr > bins[bin]) bins[bin] = rr;
          }
          var bmax = Math.max.apply(null, bins) || 1;
          state.footprint = bins.map(function (v) {
            return clamp(v / bmax, 0.15, 1);
          });
          state.footprintKey = ph.dataUrl.length + ':' + ph.width;
        }
        drawProfile();
        if (done) done(true);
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
      // Smooth radii (median of neighbours) so yellow points sit clean.
      points = points.map(function (q, i) {
        var a = points[Math.max(0, i - 1)].r, b = q.r,
            c = points[Math.min(points.length - 1, i + 1)].r;
        return { h: q.h, r: [a, b, c].sort(function (x, y) { return x - y; })[1] };
      });
      var key = ph.dataUrl.length + ':' + ph.width;
      if (ANGLE_THETA[angle] !== undefined) {
        state.silhouettes = state.silhouettes || {};
        state.silhouettes[angle] = {
          points: points.map(function (q) { return { h: q.h, r: q.r }; }),
          photoKey: key, angled: angled
        };
      }
      if (angle === 'Front') {
        state.traced = { points: points, angled: angled, angle: angle, photoKey: key };
        if (!state.photoBox) state.photoBox = { x: allMinX / W, y: minY / H, w: (allMaxX - allMinX) / W, h: (maxY - minY) / H };
        if (!state.manualProfile) {
          state.profile = points.map(function (q) { return { h: q.h, r: q.r }; });
        }
      } else {
        // Side silhouette = depth profile (visual-hull fusion).
        state.profileDepth = points.map(function (q) { return { h: q.h, r: q.r }; });
        state.sideTraced = { angled: angled, photoKey: key };
      }
      drawProfile();
      if (done) done(true);
    });
  }
  // Yellow points are automatic: front silhouette -> profile,
  // side silhouette -> depth profile. Manual drag always wins after.
  function autoProfile() {
    var front = state.photos.Front;
    if (front && !state.manualProfile) {
      var key = front.dataUrl.length + ':' + front.width;
      if (!state.traced || state.traced.photoKey !== key) tracePhoto('Front');
    }
    var sideAngle = state.photos.Left ? 'Left' : (state.photos.Right ? 'Right' : null);
    if (sideAngle && !state.profileDepth) tracePhoto(sideAngle);
    // Trace every orbit photo not yet fused into the visual hull.
    if (state.photos.Top) {
      var tkey = state.photos.Top.dataUrl.length + ':' + state.photos.Top.width;
      if (!state.footprint || state.footprintKey !== tkey) tracePhoto('Top');
    }
    Object.keys(ANGLE_THETA).forEach(function (angle) {
      var ph = state.photos[angle];
      if (!ph) return;
      var key = ph.dataUrl.length + ':' + ph.width;
      var sil = state.silhouettes && state.silhouettes[angle];
      if (!sil || sil.photoKey !== key) tracePhoto(angle);
    });
  }
  $('btnTrace').addEventListener('click', function () {
    state.manualProfile = false; tracePhoto('Front');
  });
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
      'Ukuran detail dipakai ✓ (angka ketikan menang dari hasil foto). ' + $('profileStatus').textContent;
  });

  /* ---------- model renderer (canvas software, Lite-friendly) ---------- */
  var rotY = -0.6, rotX = 0.32;
  var skinCache = null;
  function currentMesh(segments) {
    syncFromForm();
    return G.buildMesh({
      shape: state.shape, widthMm: state.widthMm, depthMm: state.depthMm,
      heightMm: state.heightMm, profile: state.profile,
      profileDepth: state.profileDepth,
      silhouettes: Object.keys(state.silhouettes || {}).map(function (angle) {
        return { theta: ANGLE_THETA[angle],
                 points: state.silhouettes[angle].points };
      }),
      footprint: state.footprint, segments: segments
    });
  }
  function skinSampler(cb) {
    if (skinCache) { cb(skinCache); return; }
    // Colour from up to 4 sides: Front u=.5, Right u=.25, Back u=0, Left u=.75
    var views = [['Front', 0.5], ['Right', 0.25], ['Back', 0], ['Left', 0.75]]
      .filter(function (v) { return state.photos[v[0]]; });
    if (!views.length) { cb(null); return; }
    var out = {}, left = views.length;
    views.forEach(function (v) {
      loadPhotoImage(v[0], function (img) {
        if (img) {
          var sz = 96, c = document.createElement('canvas');
          c.width = sz; c.height = sz;
          var side = Math.min(img.naturalWidth, img.naturalHeight);
          c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2,
            (img.naturalHeight - side) / 2, side, side, 0, 0, sz, sz);
          try {
            out[v[0]] = { data: c.getContext('2d').getImageData(0, 0, sz, sz).data,
                          size: sz, u: v[1] };
          } catch (e) { /* skip view */ }
        }
        if (--left === 0) {
          skinCache = Object.keys(out).length ? out : null;
          cb(skinCache);
        }
      });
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
          // Pick the nearest photographed side, sample across its width.
          var best = null, bestD = 9;
          Object.keys(skin).forEach(function (k) {
            var d = Math.abs(u - skin[k].u);
            d = Math.min(d, 1 - d);
            if (d < bestD) { bestD = d; best = skin[k]; }
          });
          if (best) {
            var du = u - best.u;
            if (du > 0.5) du -= 1; if (du < -0.5) du += 1;
            var su = clamp(0.5 + du * 2, 0, 0.999);
            var sv = clamp(1 - v, 0, 0.999);
            var si = ((sv * best.size | 0) * best.size + (su * best.size | 0)) * 4;
            base = [best.data[si] / 255, best.data[si + 1] / 255, best.data[si + 2] / 255];
          }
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
        ctx.fillText('pembanding ' + refMm + ' mm', rp.x, rp.y - 8);
      }
    }
    $('modelDims').textContent = 'Ukuran akhir P ' + state.widthMm + ' × L ' +
      state.depthMm + ' × T ' + state.heightMm + ' mm · ' +
      (mesh.indices.length / 3) + ' segitiga' + (lite ? ' (mode ringan)' : '') + '.';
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
      el.textContent = 'Isi ukuran asli dan ukuran model dalam mm dulu ya.';
      return;
    }
    var err = Math.abs(model - real) / real * 100;
    var pass = err <= state.tolerance;
    state.check = {
      label: $('vLabel').value.trim(), realMm: real, modelMm: model,
      errorPct: Math.round(err * 100) / 100, pass: pass
    };
    el.innerHTML = (state.check.label ? esc(state.check.label) + ': ' : '') +
      'asli ' + real + ' mm vs model ' + model + ' mm — beda ' +
      err.toFixed(2) + '% (toleransi ' + state.tolerance + '%): ' +
      (pass ? '<span class="pass">LULUS ✓</span>' : '<span class="fail">BELUM LULUS — cek lagi ukurannya</span>');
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
    if (!state.name) state.name = 'Scan tanpa nama';
    var copy = JSON.parse(JSON.stringify(state));
    storagePut(copy, function (ok) {
      $('saveStatus').textContent = ok
        ? 'Tersimpan ✓ "' + state.name + '" di HP ini (' +
          Object.keys(state.photos).length + ' foto).'
        : 'Gagal menyimpan: penyimpanan penuh. Ekspor JSON sebagai cadangan ya.';
    });
  });
  function renderSaved() {
    var list = $('savedList');
    list.innerHTML = '<p class="hint">Memuat...</p>';
    storageAll(function (all) {
      if (!all.length) {
        list.innerHTML = '<p class="hint">Belum ada scan tersimpan. Selesaikan satu scan lalu tekan Simpan di langkah Hasil.</p>';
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
          '<div class="meta"><b>' + esc(scan.name || 'Tanpa nama') + '</b><br>' +
          esc(scan.shapeLabel || SHAPE_LABELS[scan.shape] || scan.shape) + ' · P ' + scan.widthMm + ' × ' + scan.depthMm + ' × T ' +
          scan.heightMm + ' mm · pembanding ' + scan.refMm + ' mm<br>' +
          Object.keys(scan.photos || {}).length + ' foto · ' +
          (scan.profile ? scan.profile.length : 0) + ' titik bentuk' +
          (scan.check && scan.check.pass !== null && scan.check.pass !== undefined
            ? ' · cek ' + (scan.check.pass ? 'LULUS ✓' : 'belum lulus') +
              ' (' + scan.check.errorPct + '%)' : '') +
          '<br>' + esc(String(scan.updatedAt || '').slice(0, 10)) + '</div>';
        var openBtn = document.createElement('button');
        openBtn.type = 'button'; openBtn.textContent = 'Buka';
        openBtn.addEventListener('click', function () {
          state = Object.assign(freshState(), JSON.parse(JSON.stringify(scan)));
          taps = []; skinCache = null; measureImg = null; profileImg = null;
          syncToForm();
          goto('profile');
        });
        var delBtn = document.createElement('button');
        delBtn.type = 'button'; delBtn.textContent = 'Hapus';
        delBtn.addEventListener('click', function () {
          if (!confirm('Hapus scan "' + (scan.name || 'Tanpa nama') + '"? Ini tidak bisa dibatalkan.')) return;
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
        $('exportStatus').textContent = 'Simpan langsung gagal, mencoba cara unduh...';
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
    $('exportStatus').textContent = 'Terunduh ✓ ' + filename + ' (' + bytes.length + ' bytes).';
  }
  function exportReport(mesh) {
    var bb = G.bbox(mesh);
    return {
      app: '3D Scanner', version: '0.4.1',
      method: 'profile-traced parametric reconstruction (not full photogrammetry)',
      name: state.name, shape: state.shape, shapeLabel: state.shapeLabel || SHAPE_LABELS[state.shape] || state.shape, color: state.color,
      reference: { type: state.refType, label: state.refLabel || null, agreedMm: state.refMm, widthMm: state.refWidthMm, tolerancePct: state.tolerance },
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
        $('exportStatus').textContent = 'Ekspor gagal: ' + (e && e.message ? e.message : e);
      }
    });
  });

  /* ---------- draft autosave: jangan sampai kerja hilang ---------- */
  var draftTimer = null;
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      try {
        syncFromForm();
        localStorage.setItem('scanner3d-draft', JSON.stringify(state));
      } catch (e) { /* foto besar bisa melebihi kuota; abaikan */ }
    }, 400);
  }
  document.addEventListener('input', saveDraft);
  $('btnNewScan').addEventListener('click', function () {
    if (!confirm('Mulai scan baru? Scan yang belum disimpan akan diganti.')) return;
    state = freshState(); taps = []; skinCache = null;
    measureImg = null; profileImg = null;
    try { localStorage.removeItem('scanner3d-draft'); } catch (e) {}
    syncToForm(); goto('agree');
  });

  /* ---------- Gemini AI (key milik pengguna, tersimpan lokal) ---------- */
  var geminiCb = {};
  window.__geminiResult = function (id, ok, text) {
    var cb = geminiCb[id]; delete geminiCb[id];
    if (cb) cb(ok, text);
  };
  function geminiKey() { try { return localStorage.getItem('scanner3d-gemini-key') || ''; } catch (e) { return ''; } }
  function geminiModel() { return 'gemini-3.5-flash-lite'; }
  function refreshGeminiUi() {
    var k = geminiKey();
    $('fGeminiKey').value = k ? '••••••••••••' : '';
    $('geminiKeyStatus').textContent = k
      ? 'Key tersimpan di HP ini ✓ AI siap dipakai di langkah Bentuk.'
      : 'Belum ada key. Scanner tetap jalan tanpa AI.';
  }
  $('btnGeminiSave').addEventListener('click', function () {
    var v = $('fGeminiKey').value.trim();
    if (v && v.indexOf('•') < 0) {
      try { localStorage.setItem('scanner3d-gemini-key', v); } catch (e) {}
    }
    refreshGeminiUi();
    $('geminiKeyStatus').textContent = geminiKey() ? 'Key tersimpan di HP ini ✓' : 'Isi key-nya dulu ya.';
  });
  $('btnGeminiClear').addEventListener('click', function () {
    try { localStorage.removeItem('scanner3d-gemini-key'); } catch (e) {}
    refreshGeminiUi();
  });
  function geminiCall(payload) {
    return new Promise(function (resolve, reject) {
      var key = geminiKey(), model = geminiModel();
      if (!key) { reject(new Error('API key Gemini belum diisi (langkah Siapkan).')); return; }
      if (window.ScannerNative && ScannerNative.geminiRequest) {
        var id = 'g' + Date.now() + Math.random().toString(36).slice(2);
        geminiCb[id] = function (ok, text) { if (ok) resolve(text); else reject(new Error(text)); };
        ScannerNative.geminiRequest(key, model, JSON.stringify(payload), id);
      } else {
        fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(payload)
        }).then(function (r) { return r.text().then(function (t) {
          if (!r.ok) throw new Error('HTTP ' + r.status + ': ' + t.slice(0, 400));
          resolve(t);
        }); }).catch(reject);
      }
    });
  }
  $('btnGeminiAnalyze').addEventListener('click', function () {
    var st = $('geminiStatus');
    var angles = ['Front','Right','Back','Left','Top'].filter(function (a) { return state.photos[a]; });
    if (!angles.length) { st.textContent = 'Foto bendanya dulu ya (langkah Foto), minimal foto Depan.'; return; }
    if (!geminiKey()) { st.textContent = 'Isi API key Gemini dulu di langkah Siapkan.'; return; }
    syncFromForm();
    st.textContent = '✨ AI lagi melihat ' + angles.length + ' foto…';
    $('btnGeminiAnalyze').disabled = true;
    var shapes = Object.keys(SHAPE_LABELS).join(', ');
    var prompt = 'Kamu mesin 3D scanner. Foto-foto ini (' + angles.join(', ') + ') adalah satu benda yang sama dari beberapa sudut. ' +
      'PENTING: benda utama saja — abaikan alas, kotak penyangga, meja, lantai, dan latar; jangan masukkan alas/kotak ke siluet maupun ukuran. ' +
      'Di benda ditempel stiker persegi panjang ' + state.refMm + ' x ' + (state.refWidthMm || '?') + ' mm sebagai referensi ukuran resmi. ' +
      'Jawab HANYA JSON valid tanpa markdown, format: ' +
      '{"name":"nama benda bahasa Indonesia","shape":"salah satu dari: ' + shapes + '","shapeLabel":"nama bentuk bebas bila shape freeform, selain itu kosong",' +
      '"color":"#rrggbb warna dominan benda","dimsMm":{"p":panjang,"l":lebar,"t":tinggi},' +
      '"bbox":{"x":0,"y":0,"w":0,"h":0},"profile":[{"h":0,"r":0.5}],"sticker":{"x1":0,"y1":0,"x2":0,"y2":0},"notes":"catatan singkat bahasa Indonesia"}. ' +
      'bbox = kotak batas benda utama saja di foto pertama (Depan), koordinat 0..1, tanpa alas/kotak/meja. ' +
      'profile = 12 titik siluet depan benda utama saja (bukan alasnya) dari bawah (h=0) ke atas (h=1); r = setengah lebar benda di ketinggian itu dibagi setengah lebar maksimum (0..1), ikuti lekuk aslinya. ' +
      'sticker = ujung kiri dan kanan sisi panjang stiker di foto pertama (Depan), koordinat 0..1 terhadap lebar/tinggi foto; bila stiker tidak terlihat isi null. ' +
      'dimsMm diperkirakan dari ukuran stiker. Angka saja, tanpa satuan.';
    var parts = [{ text: prompt }];
    angles.forEach(function (a) {
      var d = state.photos[a].dataUrl;
      parts.push({ inline_data: { mime_type: 'image/jpeg', data: d.slice(d.indexOf(',') + 1) } });
    });
    geminiCall({ contents: [{ parts: parts }], generationConfig: { temperature: 0.2, responseMimeType: 'application/json' } })
    .then(function (text) {
      var resp = JSON.parse(text);
      var out = resp.candidates[0].content.parts.map(function (x) { return x.text || ''; }).join('');
      var ai = JSON.parse(out.replace(/```json|```/g, '').trim());
      var applied = [];
      if (ai.name) { state.name = ai.name; applied.push('nama: ' + ai.name); }
      if (ai.shape && SHAPE_LABELS[ai.shape]) { state.shape = ai.shape; state.shapeLabel = ai.shapeLabel || ''; applied.push('bentuk: ' + (ai.shapeLabel || SHAPE_LABELS[ai.shape])); }
      if (/^#[0-9a-f]{6}$/i.test(ai.color || '')) state.color = ai.color;
      if (ai.dimsMm && ai.dimsMm.p > 0 && ai.dimsMm.t > 0) {
        state.widthMm = Math.round(ai.dimsMm.p * 10) / 10;
        state.depthMm = Math.round((ai.dimsMm.l || ai.dimsMm.p) * 10) / 10;
        state.heightMm = Math.round(ai.dimsMm.t * 10) / 10;
        applied.push('ukuran ≈ ' + state.widthMm + ' × ' + state.depthMm + ' × ' + state.heightMm + ' mm');
      }
      if (Array.isArray(ai.profile) && ai.profile.length >= 4) {
        state.profile = ai.profile.map(function (q) {
          return { h: Math.min(1, Math.max(0, +q.h || 0)), r: Math.min(1, Math.max(0.02, +q.r || 0.5)) };
        }).sort(function (a, b) { return a.h - b.h; });
        state.manualProfile = false;
        applied.push(state.profile.length + ' titik kuning dari AI');
      }
      if (ai.bbox && ai.bbox.w > 0.03 && ai.bbox.h > 0.03) {
        state.photoBox = { x: +ai.bbox.x || 0, y: +ai.bbox.y || 0, w: +ai.bbox.w, h: +ai.bbox.h };
        applied.push('kotak benda dari AI');
      }
      if (ai.sticker && isFinite(ai.sticker.x1)) applied.push('stiker ketemu AI');
      syncToForm(); drawProfile(); updateProfileStatus(); saveDraft();
      st.textContent = '✨ AI selesai — ' + applied.join(' · ') + (ai.notes ? '. ' + ai.notes : '') + ' Cek titik kuningnya, geser kalau kurang pas.';
    })
    .catch(function (e) { st.textContent = 'AI gagal: ' + e.message; })
    .then(function () { $('btnGeminiAnalyze').disabled = false; });
  });
  refreshGeminiUi();

  /* ---------- init ---------- */
  try {
    var draft = JSON.parse(localStorage.getItem('scanner3d-draft') || 'null');
    if (draft && (draft.name || Object.keys(draft.photos || {}).length)) {
      state = Object.assign(freshState(), draft);
    }
  } catch (e) { /* draft rusak: mulai bersih */ }
  syncToForm();
  $('progressBar').style.width = '20%';
  $('stepHint').textContent = STEP_HINTS.agree;
  checkPermission();
  $('diagLine').textContent = 'Siap · v0.4.1 · AI Gemini opsional';
})();
