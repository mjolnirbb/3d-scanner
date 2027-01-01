package com.mjolnirbb.scanner3d

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.JavascriptInterface
import android.webkit.WebViewClient
import android.util.Base64
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONObject

class MainActivity : Activity() {

    private lateinit var webView: WebView
    private var pendingPermissionRequest: PermissionRequest? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var cameraCaptureUri: Uri? = null
    private var cameraCaptureFile: File? = null
    private var pendingJsPermissionCallback = false

    companion object {
        private const val TRUSTED_HOST = "appassets.androidplatform.net"
        private const val START_URL = "https://appassets.androidplatform.net/assets/index.html"
        private const val REQ_CAMERA_PERMISSION = 1001
        private const val REQ_FILE_CHOOSER = 1002
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain(TRUSTED_HOST)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        // Tiny bridge, only reachable from the bundled asset origin because
        // navigation away from it is blocked below.
        webView.addJavascriptInterface(ScannerBridge(), "ScannerNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                // Only the bundled origin may load; everything else blocked.
                return request.url.host != TRUSTED_HOST
            }

            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                val host = request.origin?.host
                val wantsVideo = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                if (host != TRUSTED_HOST || !wantsVideo) {
                    request.deny()
                    return
                }
                if (ContextCompat.checkSelfPermission(
                        this@MainActivity, Manifest.permission.CAMERA
                    ) == PackageManager.PERMISSION_GRANTED
                ) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    pendingPermissionRequest?.deny()
                    pendingPermissionRequest = request
                    ActivityCompat.requestPermissions(
                        this@MainActivity,
                        arrayOf(Manifest.permission.CAMERA),
                        REQ_CAMERA_PERMISSION
                    )
                }
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (pendingPermissionRequest == request) pendingPermissionRequest = null
            }

            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                return try {
                    startActivityForResult(
                        buildFileChooserIntent(fileChooserParams),
                        REQ_FILE_CHOOSER
                    )
                    true
                } catch (e: Exception) {
                    this@MainActivity.filePathCallback = null
                    filePathCallback.onReceiveValue(null)
                    false
                }
            }
        }

        if (savedInstanceState == null) {
            webView.loadUrl(START_URL)
        } else {
            webView.restoreState(savedInstanceState)
        }
    }

    private fun buildFileChooserIntent(params: WebChromeClient.FileChooserParams): Intent {
        // Gallery / document picker
        val acceptTypes = params.acceptTypes.filter { it.isNotBlank() }
        val galleryIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (acceptTypes.size == 1) acceptTypes[0] else "image/*"
            if (acceptTypes.size > 1) {
                putExtra(Intent.EXTRA_MIME_TYPES, acceptTypes.toTypedArray())
            }
            if (params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
        }

        // System camera capture via FileProvider (Take photo path)
        val cameraIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
        val captureFile = try {
            val dir = File(cacheDir, "camera").apply { mkdirs() }
            File.createTempFile("capture_", ".jpg", dir)
        } catch (e: Exception) {
            null
        }
        if (captureFile != null &&
            cameraIntent.resolveActivity(packageManager) != null
        ) {
            cameraCaptureFile = captureFile
            val uri = FileProvider.getUriForFile(
                this, "$packageName.fileprovider", captureFile
            )
            cameraCaptureUri = uri
            cameraIntent.putExtra(MediaStore.EXTRA_OUTPUT, uri)
            cameraIntent.addFlags(
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
        } else {
            cameraCaptureFile = null
            cameraCaptureUri = null
        }

        val captureEnabled = params.isCaptureEnabled
        return if (captureEnabled && cameraCaptureUri != null) {
            // capture="environment": camera first, gallery as alternative
            Intent.createChooser(cameraIntent, "Take photo").apply {
                putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(galleryIntent))
            }
        } else if (cameraCaptureUri != null) {
            Intent.createChooser(galleryIntent, "Choose photo").apply {
                putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(cameraIntent))
            }
        } else {
            Intent.createChooser(galleryIntent, "Choose photo")
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_CAMERA_PERMISSION) return
        val granted = grantResults.isNotEmpty() &&
            grantResults[0] == PackageManager.PERMISSION_GRANTED
        val request = pendingPermissionRequest
        pendingPermissionRequest = null
        if (request != null) {
            if (granted && request.origin?.host == TRUSTED_HOST) {
                request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
            } else {
                request.deny()
            }
        }
        if (pendingJsPermissionCallback) {
            pendingJsPermissionCallback = false
            notifyJsCameraPermission(granted)
        }
    }

    private fun notifyJsCameraPermission(granted: Boolean) {
        runOnUiThread {
            webView.evaluateJavascript(
                "window.__cameraPermissionResult && window.__cameraPermissionResult($granted)",
                null
            )
        }
    }

    private fun hasCameraPermission(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED

    /** Minimal bridge for the bundled web app: camera permission up front,
     *  export file saving, app settings. No other surface. */
    inner class ScannerBridge {
        @JavascriptInterface
        fun hasCameraPermission(): Boolean = this@MainActivity.hasCameraPermission()

        @JavascriptInterface
        fun requestCameraPermission() {
            runOnUiThread {
                if (hasCameraPermission()) {
                    notifyJsCameraPermission(true)
                } else {
                    pendingJsPermissionCallback = true
                    ActivityCompat.requestPermissions(
                        this@MainActivity,
                        arrayOf(Manifest.permission.CAMERA),
                        REQ_CAMERA_PERMISSION
                    )
                }
            }
        }

        @JavascriptInterface
        fun openAppSettings() {
            runOnUiThread {
                try {
                    startActivity(
                        Intent(
                            android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:$packageName")
                        )
                    )
                } catch (e: Exception) {
                    // Settings unavailable; JS already shows retry guidance.
                }
            }
        }


        /** Gemini AI request, native so no CORS limit. API key comes from
         *  the user (typed in the app, stored only on this phone) and is
         *  sent only to Google's Gemini endpoint. Result returns through
         *  window.__geminiResult(callbackId, ok, text). */
        @JavascriptInterface
        fun geminiRequest(apiKey: String, model: String, payloadJson: String, callbackId: String) {
            Thread {
                var ok = false
                var text = ""
                try {
                    val safeModel = model.replace(Regex("[^A-Za-z0-9._-]"), "")
                    val url = URL("https://generativelanguage.googleapis.com/v1beta/models/" +
                        safeModel + ":generateContent")
                    val conn = url.openConnection() as HttpURLConnection
                    conn.requestMethod = "POST"
                    conn.connectTimeout = 30000
                    conn.readTimeout = 120000
                    conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json")
                    conn.setRequestProperty("x-goog-api-key", apiKey)
                    conn.outputStream.use { it.write(payloadJson.toByteArray(Charsets.UTF_8)) }
                    val code = conn.responseCode
                    val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                    text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                    ok = code in 200..299
                    if (!ok) text = "HTTP " + code + ": " + text.take(600)
                } catch (e: Exception) {
                    text = "Koneksi gagal: " + (e.message ?: e.javaClass.simpleName)
                }
                val js = "window.__geminiResult && window.__geminiResult(" +
                    JSONObject.quote(callbackId) + "," + ok + "," + JSONObject.quote(text) + ")"
                runOnUiThread { webView.evaluateJavascript(js, null) }
            }.start()
        }

        /** Save an export file. API 29+: MediaStore Downloads.
         *  API 26-28: app-specific external files + share sheet.
         *  Returns a human-readable status for the UI. */
        @JavascriptInterface
        fun saveFile(filename: String, mimeType: String, base64: String): String {
            val safeName = filename.replace(Regex("[^A-Za-z0-9._-]"), "-")
                .ifBlank { "scan-export" }
            val bytes = try {
                Base64.decode(base64, Base64.DEFAULT)
            } catch (e: Exception) {
                return "Export failed: bad data."
            }
            return try {
                if (Build.VERSION.SDK_INT >= 29) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                        put(MediaStore.Downloads.MIME_TYPE, mimeType)
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                        put(MediaStore.Downloads.IS_PENDING, 1)
                    }
                    val uri = contentResolver.insert(
                        MediaStore.Downloads.EXTERNAL_CONTENT_URI, values
                    ) ?: return "Export failed: Downloads unavailable."
                    contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                        ?: return "Export failed: could not write file."
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    contentResolver.update(uri, values, null, null)
                    "Saved $safeName to Downloads (${bytes.size} bytes)."
                } else {
                    val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                        ?: filesDir
                    dir.mkdirs()
                    val file = File(dir, safeName)
                    file.writeBytes(bytes)
                    val uri = FileProvider.getUriForFile(
                        this@MainActivity, "$packageName.fileprovider", file
                    )
                    val share = Intent(Intent.ACTION_SEND).apply {
                        type = mimeType
                        putExtra(Intent.EXTRA_STREAM, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    runOnUiThread {
                        startActivity(Intent.createChooser(share, "Save / share $safeName"))
                    }
                    "Saved $safeName (${bytes.size} bytes) — share sheet opened."
                }
            } catch (e: Exception) {
                "Export failed: ${e.message ?: e.javaClass.simpleName}"
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_FILE_CHOOSER) return
        val callback = filePathCallback ?: return
        filePathCallback = null

        var results: Array<Uri>? = null
        if (resultCode == RESULT_OK) {
            results = WebChromeClient.FileChooserParams.parseResult(resultCode, data)
            if (results.isNullOrEmpty()) {
                val file = cameraCaptureFile
                val uri = cameraCaptureUri
                if (file != null && uri != null && file.exists() && file.length() > 0) {
                    results = arrayOf(uri)
                }
            }
        }
        callback.onReceiveValue(results)
        cameraCaptureUri = null
        cameraCaptureFile = null
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        pendingPermissionRequest?.deny()
        pendingPermissionRequest = null
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        webView.destroy()
        super.onDestroy()
    }
}
