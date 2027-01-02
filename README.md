# Scanner Part Mobil (Android)

Repo: https://github.com/mjolnirbb/3d-scanner · package `com.mjolnirbb.scanner3d`
Versi **0.5.0** (versionCode 7) — MVP sesuai brief Scanner Part Mobil
(bagian Android). Deploy/tag/release oleh Om, signkey sama seperti rilis
sebelumnya (secret CI, tidak ada di repo).

## Alur v0.5.0

1. Satu tombol **Scan Part** — tanpa pilih bentuk, tanpa stiker wajib.
2. Capture terpandu: kotak batas part yang bisa diatur, panduan
   cahaya/blur/kecepatan, **smart shutter** (foto otomatis saat posisi
   berubah dan gambar tajam, memakai orientasi HP bila tersedia),
   **peta cakupan** 3x3 sisi depan dan belakang, jeda/lanjut, draft
   tersimpan otomatis di IndexedDB (app tertutup != scan hilang).
3. Alur dua sisi: depan selesai -> balik part -> belakang -> model.
4. Rekonstruksi **di HP**: segmentasi siluet foto terbaik depan+belakang
   (lubang tengah, mis. cover foglamp, dipertahankan), shell melengkung
   berdinding dengan ketebalan yang bisa diatur, warna dari foto,
   cek watertight. Ini rekonstruksi siluet (visual-hull shell), **bukan**
   photogrammetry penuh — jujur di UI dan metadata.
5. Viewer: putar, zoom, wireframe, warna foto, clipping.
6. Ukuran P x L x T (mm) + **kalibrasi skala satu ukuran jangka sorong**
   (faktor koreksi dicatat). Skala awal belum terkalibrasi dan ditandai.
7. **Mirror** kiri-kanan.
8. Proyek tersimpan (nama, mobil/tahun, sisi, kode part, catatan klip,
   foto, ukuran, status) dan bisa dibuka lagi.
9. Ekspor **paket zip**: `model.stl`, `model.obj` (vertex colour),
   `model.glb` (COLOR_0), `foto/depan-*.jpg`, `foto/belakang-*.jpg`,
   `catatan-ukuran.md`, `metadata.json`.

## Lisensi komponen rekonstruksi

Tidak ada library rekonstruksi eksternal yang disalin/dibundel; kode
segmentasi, shell, mirror, dan ZIP ditulis sendiri di
`app/src/main/assets/partscan.js`. Pemeriksaan lisensi (Jan 2027):
OpenMVS = AGPL-3.0 (tidak dipakai), COLMAP = BSD-3-Clause (kandidat
server fase berikutnya, belum dipakai), MVE = BSD-3-Clause + bagian GPL
(tidak dipakai). Ketergantungan Android yang sudah ada: AndroidX
core-ktx dan webkit (Apache-2.0).

## Tes

```
node tests/partscan.test.js   # segmentasi lubang, dims, watertight, mirror, STL/OBJ/GLB/ZIP
node tests/geometry.test.js   # exporter lama
```

Belum teruji di HP fisik untuk v0.5.0: smart shutter, orientasi,
segmentasi part hitam nyata, akurasi P x L x T vs jangka sorong,
diameter lubang, posisi klip (gerbang bukti cover foglamp).

## Riwayat

v0.4.1 dan sebelumnya: scanner benda umum (pilih bentuk, foto 8 sudut,
stiker referensi, AI Gemini opsional) — alur itu diganti total di v0.5.0
sesuai brief; riwayatnya ada di git log.
