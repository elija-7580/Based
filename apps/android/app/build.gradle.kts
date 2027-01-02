// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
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

// The workspace lies in the app as `web/…`. A build without it would open an empty screen, so it stops.
// The check is a task of its own: with nothing to copy, Gradle would pass over the other one and its check with it.
val webIsBuilt by tasks.registering { doLast { check(dist.resolve("index.html").exists()) { "apps/web/dist is missing: BASED_AI_DEFAULT=on pnpm --filter @based/web build" } } }
// Sync, not Copy: files of an older build must not stay in the app.
val bundleWeb by tasks.registering(Sync::class) {
    dependsOn(webIsBuilt)
    from(dist) { exclude("**/*.map", "based-sw.js") }
    into(layout.buildDirectory.dir("web/web"))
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
