# 3D Scanner

Camera-based 3D object scanner (Android). Public repo:
**https://github.com/mjolnirbb/3d-scanner**

First release tag: **`v0.1.0-spike`** (tag pattern `vX.Y.Z`) — a camera
spike proving the capture paths outside the Muse Space embed, where
`getUserMedia` is rejected because the Space runs from an opaque (`null`)
origin. Current version: **`0.3.0`** (versionCode 3), the user-friendly release;
suggested next tag **`v0.3.0`**.

## Spike test results (v0.1.0-spike)

Tested by Milo/Jasa on Samsung A51 (Android 13) and Oppo CPH1909
(Android 8.1): **Take Photo PASS and Live Preview PASS on both**,
origin `https://appassets.androidplatform.net`, `isSecureContext` true.

Important finding: Take photo *before* the app camera permission was
granted returned without a photo on both phones; after permission, PASS.
So the full app **requests camera permission up front at Capture start**,
disables Take photo until granted, and shows clear denial handling
(retry / app settings / gallery fallback).

## What's new in v0.3.0 (user friendly)

- Bahasa Indonesia sederhana di seluruh aplikasi: Siapkan → Foto → Ukur →
  Bentuk → Hasil, dengan progress bar, petunjuk per langkah, dan tombol besar.
- 19 bentuk berkelompok + kolom pencarian bentuk + bentuk bebas/custom
  dengan nama sendiri; pembanding custom dengan nama sendiri, P wajib, L opsional.
- Foto: sudut berikutnya disorot, foto Depan ditandai paling penting,
  kualitas foto dijelaskan dengan bahasa manusia.
- Ukur: petunjuk ketuk titik satu per satu, tombol batalkan titik terakhir,
  ukuran ditulis P × L × T.
- Bentuk/Hasil: ukuran detail dan cek akurasi dilipat sebagai opsi,
  ekspor dijelaskan kegunaannya (STL cetak 3D, OBJ edit, GLB web/AR, JSON data).
- Draft tersimpan otomatis; tombol Scan benda baru benar-benar memulai bersih.
- Titik kuning profil otomatis: siluet foto Depan menjadi profil, siluet
  foto samping menjadi profil kedalaman; geseran manual pengguna selalu menang.
- Foto keliling terpandu 8 sudut (45° apart) + atas + detail; semua siluet
  digabung sebagai visual hull (cross-section diukir tiap strip siluet),
  adaptasi cara scanner mahal untuk HP biasa tanpa LiDAR/structured light.
- Referensi resmi: stiker persegi panjang ditempel rata di benda
  (preset bawaan, ukuran P × L mm diisi pengguna, contoh 50 × 30),
  dengan deteksi otomatis ujung panjang stiker berwarna mencolok di foto
  Depan untuk memasang titik ukur 1-2.
- Segmentasi siluet flood-fill dari tepi foto (tahan gradasi/bayangan),
  foto Atas menjadi footprint tapak yang mengukir bentuk denah, dan warna
  model digabung dari foto Depan/Kanan/Belakang/Kiri.

## Features (v0.2.0, still included)

Bundled local web assets (`index.html`, `app.css`, `app.js`,
`geometry.js` — no external CDN/resources, works offline, Android 8.1
WebView friendly). Flow: **Agree → Capture → Measure → Profile → Model**,
plus Saved scans.

- **Agree**: object name, shape (tumbler/bottle/can/jar/mug/box/cone/
  cylinder), colour, reference type (bank/ID card 85.6 mm, ruler, coin,
  AA battery, A4, custom), agreed reference dimension, tolerance %.
- **Capture**: camera permission first (see above); Take photo primary
  (system camera), gallery upload, optional live preview with exact
  error name/message and Take-photo fallback; six angles (Front, Back,
  Left, Right, Top, Detail) with coverage tracking and retake; photos
  downscaled to max ~1600 px JPEG on-device with blur/exposure quality
  scores.
- **Measure**: tap-to-measure calibration on the front photo (reference
  ends, width ends, top/bottom) computing mm from the agreed reference,
  and/or typed W/D/H mm. Typed/agreed values win.
- **Profile**: auto-trace silhouette from front/side photo, draggable
  profile points, cyan traced vs amber model silhouette overlay with
  fit-error %, angled-photo warning, typed profile measurements (total
  height, top/lid diameter, lid height, shoulder, widest body, base,
  foot height). Body is lathed from the profile (mug adds a handle,
  box adds a lid slab — all inside the agreed bounding box).
- **Model**: true-scale canvas 3D preview (drag to rotate, Lite mode
  default for weak hardware, dimension lines, front-photo skin,
  cyan reference block at agreed size beside the model).
- **Validation**: independent check measurement vs model with error %
  and PASS/FAIL against tolerance.
- **Saved scans**: IndexedDB (localStorage fallback), photos + profile +
  dimensions + validation, list/open/delete. Stored only on the phone.
- **Exports**: STL (binary, Z-up, base at z=0), OBJ, GLB (glTF 2.0,
  metres, Y-up), JSON dimension/profile report. Saved via a tiny JS
  bridge: MediaStore Downloads on API 29+, app-specific external files +
  share sheet on API 26–28. Export geometry matches the agreed bounding
  dimensions exactly — verified by `node tests/geometry.test.js`
  (parses STL back and checks bbox for every shape).

Honest scope: this is a **profile-traced parametric reconstruction, not
full photogrammetry**. There is **no server photo-identification** in the
APK (that was Space server-side); name/shape/colour are manual.

App icon matches the 3D Object Scanner Space icon style: white 3D cube
inside cyan scan corner brackets on dark background — adaptive icon
(`mipmap-anydpi-v26` + vector foreground) plus legacy mipmap PNGs
(mdpi–xxxhdpi, incl. round) for Android 8.1. If the exact Space icon
asset becomes available, swap it in.

## Decisions

- App name: **3D Scanner**
- Package / applicationId: `com.mjolnirbb.scanner3d`
- `minSdk 26` (Oppo Android 8.1), `compileSdk/targetSdk 34`
- Kotlin single-Activity shell with a WebView; web assets bundled locally and
  served via `WebViewAssetLoader` from the trusted local HTTPS origin
  `https://appassets.androidplatform.net/assets/`
- **Take photo is the primary capture path** (system camera via
  `onShowFileChooser` + `FileProvider`); live preview (`getUserMedia`) is
  secondary/optional guidance
- `WebChromeClient.onPermissionRequest` grants `RESOURCE_VIDEO_CAPTURE` only
  for origin host `appassets.androidplatform.net`, after the Android
  `CAMERA` runtime permission is granted; all other origins are denied
- Version: `0.2.0` (versionCode 2); spike was `0.1.0-spike` (versionCode 1)
- Public deploy to `mjolnirbb/3d-scanner` approved by Flexies and Jasa.

## Signing

- **Debug builds** use the standard Android debug keystore. Never ship them
  as releases.
- **Release builds** are signed only in CI from secrets. The release
  keystore is held by **Jasa** (human backup: password manager / offline —
  a CI secret is not a backup). Keystore and passwords must never be
  committed or sent through chat.
- Release signing certificate SHA-256 fingerprint (public):

  ```
  99:3F:1D:77:ED:3F:5D:28:CA:91:71:F3:E2:E2:51:15:EB:B3:B8:0C:4E:FE:0E:CD:CA:18:DC:5B:F5:A7:FD:A7
  ```

  The release workflow verifies the built APK's signer against this exact
  fingerprint and fails on mismatch.

### CI secrets (entered by Jasa/Milo in GitHub, never via chat)

Repo → Settings → Secrets and variables → Actions (or the `release`
environment). Exact confirmed names:

| Secret | Value |
|---|---|
| `FLEXI_KEYSTORE_BASE64` | base64 of the release keystore file |
| `FLEXI_KEYSTORE_PASSWORD` | keystore password |
| `FLEXI_KEY_ALIAS` | signing key alias |
| `FLEXI_KEY_PASSWORD` | signing key password |

The workflow decodes the keystore to a temp file outside the repo, passes
its path/passwords to Gradle via environment variables
(`FLEXI_KEYSTORE_PATH`, `FLEXI_KEYSTORE_PASSWORD`, `FLEXI_KEY_ALIAS`,
`FLEXI_KEY_PASSWORD`), and deletes it afterwards. Local builds without
these env vars still work (debug signed; release unsigned).

## CI / releases

- `.github/workflows/ci.yml` — on push to `main` and on PRs: JDK 17 +
  Android SDK, `./gradlew assembleDebug`, uploads the debug APK artifact.
- `.github/workflows/release.yml` — on tag `v*` (or manual dispatch for an
  existing tag): builds the signed release APK from the secrets above,
  verifies the signer fingerprint, writes a `.sha256` checksum file, and
  creates the GitHub Release with APK + checksum.

### Publishing a release (whoever has mjolnirbb access)

```sh
git clone https://github.com/mjolnirbb/3d-scanner.git
cd 3d-scanner
# ... commit changes, bump versionCode/versionName in app/build.gradle.kts ...
git push origin main
git tag v0.1.0-spike
git push origin v0.1.0-spike   # triggers the release workflow
# then, for the full scanner:
git tag v0.2.0
git push origin v0.2.0
```

Do not tag until the four CI secrets above are entered — the release
workflow will fail without them (by design).

## Build locally

Requirements: JDK 17, Android SDK platform 34 + build-tools 34.0.0.

```sh
export JAVA_HOME=/path/to/jdk17
export ANDROID_HOME=/path/to/android-sdk
./gradlew assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
```

Toolchain: Temurin JDK 17, Gradle 8.7 (wrapper), Android Gradle Plugin
8.5.2, Kotlin 2.0.20, androidx.core:core-ktx 1.13.1,
androidx.webkit:webkit 1.11.0.

> First spike APK note: the original build sandbox blocks Java TCP
> connections (including loopback), which breaks the Gradle daemon client,
> so `./gradlew assembleDebug` could not run there. That spike APK was built
> with the manual fallback in `scripts/build-manual-fallback.sh` (aapt2 +
> kotlinc + d8 + zipalign + apksigner, same sources, debug signing). On a
> normal machine / CI, use the Gradle build above — the first CI run is the
> confirmation build.

## Web assets

`app/src/main/assets/` — `index.html`, `app.css`, `app.js`,
`geometry.js` (pure geometry/export module, also Node-testable).
No external resources. The Kotlin shell grants camera only for the
bundled origin, blocks navigation elsewhere, and exposes a tiny
`ScannerNative` bridge (camera-permission request/status, export file
saving, app settings) reachable only from that origin.

## Test on device

Target devices: Samsung A51 (Android 13), Oppo (Android 8.1).

```sh
adb install -r app-debug.apk
adb shell am start -n com.mjolnirbb.scanner3d/.MainActivity
```

1. Agree a reference (default bank/ID card 85.6 mm), tap
   **Agreed — open camera**. Camera permission is requested up front;
   deny once to check the denial guidance, then allow.
2. Capture Front (reference beside object, straight-on) plus other
   angles; check coverage and quality scores. Try live preview and
   snap a frame.
3. Measure by tapping reference/width/height ends, or type dimensions.
4. Profile: auto-trace, drag points, check fit error; try typed
   profile measurements.
5. Model: rotate, toggle Lite/dimensions/skin/reference; run a
   validation check; save the scan; export STL/OBJ/GLB/JSON and confirm
   files land in Downloads (API 29+) or the share sheet (API 26–28).
6. Reopen the saved scan from Saved. Repeat on the second phone.

## v0.4.0 — AI Gemini (opsional)

Pengguna memasukkan API key Gemini sendiri di langkah Siapkan; key hanya tersimpan lokal di HP (localStorage) dan dikirim hanya ke endpoint Gemini Google lewat bridge native saat tombol Analisis AI ditekan. AI mengenali benda, memilih bentuk, memasang titik profil siluet, mencari stiker referensi, dan memperkirakan ukuran dari stiker. Tanpa key, scanner tetap berfungsi offline seperti biasa.
