# 3D Scanner

Camera-based 3D object scanner (Android). Public repo:
**https://github.com/mjolnirbb/3d-scanner**

First release tag: **`v0.1.0-spike`** (tag pattern `vX.Y.Z`) — a camera
spike proving the capture paths outside the Muse Space embed, where
`getUserMedia` is rejected because the Space runs from an opaque (`null`)
origin.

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
- Version: `0.1.0-spike` (versionCode 1)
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

## What the spike test page checks

`app/src/main/assets/index.html` (no external resources) shows:

- Diagnostics: `location.origin`, `isSecureContext`,
  `navigator.mediaDevices` / `getUserMedia` availability, camera permission
  status, device kinds, user agent — with a copy-diagnostics button
- **Take photo** plus gallery pick, preview, file name/type/size/dimensions
- **Start/Stop live preview** with exact error name + message on failure
- Clear PASS/FAIL status lines for screenshots

## Test on device

Target devices: Samsung A51 (Android 13), Oppo (Android 8.1).

```sh
adb install -r app-debug.apk
adb shell am start -n com.mjolnirbb.scanner3d/.MainActivity
```

1. Tap **Take photo** → system camera opens → expect `TAKE PHOTO: PASS`.
2. Tap **Start live preview** → allow camera permission → expect
   `LIVE PREVIEW: PASS`, or FAIL with exact error name/message.
3. Tap **Copy diagnostics** and paste the text back with screenshots.
4. Repeat on the second phone.

If live preview passes on both phones, port the full scanner features into
this shell. If it fails, evaluate CameraX next; Take photo stays primary
either way.
