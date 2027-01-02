// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import java.io.IOException
import java.net.URI
import java.security.MessageDigest

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

/** The bundled workspace: `BASED_AI_DEFAULT=on pnpm --filter @based/web build`. */
val dist = rootDir.resolve("../web/dist")

android {
    namespace = "com.friedrichulrich.based"
    compileSdk = 36
    defaultConfig {
        // iOS uses a hyphen in its id, Android allows none.
        applicationId = "com.friedrichulrich.based.next"
        minSdk = 28
        targetSdk = 36
        versionName = "0.1.0"
        versionCode = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    signingConfigs {
        // Test builds only. The key comes from CI secrets once there are any; without them the debug key of the machine
        // signs, and an update then needs the old build removed first. No key is ever committed.
        System.getenv("BASED_ANDROID_KEYSTORE")?.takeIf { it.isNotBlank() }?.let { path ->
            create("test") {
                storeFile = file(path)
                storePassword = System.getenv("BASED_ANDROID_PASSWORD")
                keyAlias = System.getenv("BASED_ANDROID_ALIAS") ?: "based"
                keyPassword = System.getenv("BASED_ANDROID_PASSWORD")
            }
        }
    }
    buildTypes {
        // UI tests: runs the example script (apps/mobile/ios/UITests/seed.js) and lets the test look inside.
        debug { applicationIdSuffix = ".debug" }
        release {
            applicationIdSuffix = ".test"
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("test") ?: signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true; buildConfig = true }
    // Names beginning with "_" or "." would be left out by default, and the web build may use them.
    androidResources {
        ignoreAssetsPattern = "!.svn:!.git:!.DS_Store:!*.map:!based-sw.js"
        // Based speaks English. Without this, a sheet was called "Close sheet" in the language of the phone.
        localeFilters += "en"
    }
    packaging { resources { excludes += "/META-INF/{AL2.0,LGPL2.1}" } }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
composeCompiler { stabilityConfigurationFiles.add(rootProject.layout.projectDirectory.file("compose-stable.conf")) }

/**
 * What reads the text of a scan on the phone (src/main/assets/web/ocr/worker.js): the engine and its small models for German and
 * English. None of it lies in this repository. Every file comes from the repository of its makers, at one commit, and only with this
 * SHA-256 does it get into the app. Licences of all that is in them: ocr-licenses.txt. A new version: check the licences again first.
 */
val readerParts = mapOf(
    "naptha/tesseract.js-core/acffef2b66eb44a31df297e11d905f4b39001068/tesseract-core-simd-lstm.js" to "e48e2f02ddae3716c8dd24bf41cd290d4efa96892d689cdc4013c2545d63f469",
    "naptha/tesseract.js-core/acffef2b66eb44a31df297e11d905f4b39001068/tesseract-core-simd-lstm.wasm" to "34e8d50cac216427d86bf397d610fdd9f49492539bbcdfbfccc4eda20c810bea",
    "tesseract-ocr/tessdata_fast/2b4f5879f4ebf820aeac5e3e03e2bddf26a0f15d/deu.traineddata" to "19d219bbb6672c869d20a9636c6816a81eb9a71796cb93ebe0cb1530e2cdb22d",
    "tesseract-ocr/tessdata_fast/2b4f5879f4ebf820aeac5e3e03e2bddf26a0f15d/eng.traineddata" to "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
)
val fetchReader by tasks.registering {
    val to = layout.buildDirectory.dir("reader")
    inputs.property("parts", readerParts)
    outputs.dir(to)
    doLast {
        val folder = to.get().asFile
        folder.deleteRecursively()
        folder.mkdirs()
        readerParts.forEach { (from, sum) -> folder.resolve(from.substringAfterLast('/')).writeBytes(checked("https://raw.githubusercontent.com/$from", sum)) }
    }
}

/** What lies at `address`, if it is exactly what belongs there. A server that is busy gets three more chances, another file none. */
fun checked(address: String, sum: String): ByteArray {
    var fault: IOException? = null
    for (wait in listOf(0L, 5L, 20L, 60L)) {
        Thread.sleep(wait * 1_000)
        val bytes = try {
            URI(address).toURL().openConnection().apply { connectTimeout = 30_000; readTimeout = 60_000 }.getInputStream().use { it.readBytes() }
        } catch (error: IOException) { fault = error; continue }
        val found = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        check(found == sum) { "$address is not the file that was checked: SHA-256 $found instead of $sum" }
        return bytes
    }
    throw GradleException("$address could not be fetched.", fault)
}

// The workspace lies in the app as `web/…`. A build without it would open an empty screen, so it stops.
// The check is a task of its own: with nothing to copy, Gradle would pass over the other one and its check with it.
val webIsBuilt by tasks.registering { doLast { check(dist.resolve("index.html").exists()) { "apps/web/dist is missing: BASED_AI_DEFAULT=on pnpm --filter @based/web build" } } }
// Sync, not Copy: files of an older build must not stay in the app.
val bundleWeb by tasks.registering(Sync::class) {
    dependsOn(webIsBuilt)
    from(dist) { exclude("**/*.map", "based-sw.js") }
    from(fetchReader) { into("ocr") }
    into(layout.buildDirectory.dir("web/web"))
    // Settings → About shows one list. What only this app contains stands at its end.
    val more = layout.projectDirectory.file("ocr-licenses.txt")
    inputs.file(more).withPropertyName("licences")
    doLast {
        val list = destinationDir.resolve("third-party-licenses.txt")
        check(list.exists()) { "apps/web/dist has no third-party-licenses.txt, and the app may not go without the licences" }
        list.appendText("\n${"=".repeat(72)}\n${more.asFile.readText()}")
    }
}
android.sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("web"))
tasks.matching { it.name.matches(Regex("(merge|package|generate).*(Assets|Lint.*)|lint.*")) }.configureEach { dependsOn(bundleWeb) }

// ScanTextTest leaves a PDF here for test/scan-text.test.mjs. As an output it also comes back when the test comes out of the cache.
tasks.withType<Test>().configureEach {
    val made = layout.buildDirectory.dir("scan/$name")
    outputs.dir(made).withPropertyName("scan")
    environment("BASED_SCAN_OUT", made.get().asFile.path)
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.emoji.picker)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.foundation)
    implementation(libs.compose.material3)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.uiautomator)
}
