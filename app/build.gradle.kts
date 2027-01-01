plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.mjolnirbb.scanner3d"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.mjolnirbb.scanner3d"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0-spike"
    }

    // Release signing comes ONLY from environment variables (CI secrets).
    // Keystore is held by Jasa; never commit it or any password. When the
    // env vars are absent, release builds are unsigned and debug builds
    // still work normally.
    val releaseKeystorePath = System.getenv("FLEXI_KEYSTORE_PATH")
    val releaseKeystorePassword = System.getenv("FLEXI_KEYSTORE_PASSWORD")
    val releaseKeyAlias = System.getenv("FLEXI_KEY_ALIAS")
    val releaseKeyPassword = System.getenv("FLEXI_KEY_PASSWORD")
    val hasReleaseSigning = !releaseKeystorePath.isNullOrBlank() &&
        !releaseKeystorePassword.isNullOrBlank() &&
        !releaseKeyAlias.isNullOrBlank() &&
        !releaseKeyPassword.isNullOrBlank()

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseKeystorePath!!)
                storePassword = releaseKeystorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }
    buildFeatures {
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.11.0")
}
