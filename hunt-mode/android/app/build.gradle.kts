plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }
android {
    namespace = "io.github.bradlans.huntmode"
    compileSdk = 35
    defaultConfig {
        applicationId = "io.github.bradlans.huntmode"; minSdk = 26; targetSdk = 34
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt(); versionName = "1.0.$versionCode"
    }
    buildFeatures { buildConfig = true }
    signingConfigs { create("release") {
        System.getenv("KEYSTORE_FILE")?.let { storeFile = file(it); storePassword = System.getenv("KEYSTORE_PASSWORD"); keyAlias = "huntmode"; keyPassword = System.getenv("KEYSTORE_PASSWORD") }
    } }
    buildTypes { release { isMinifyEnabled = false; if (System.getenv("KEYSTORE_FILE") != null) signingConfig = signingConfigs.getByName("release") } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    testOptions { unitTests.all { it.testLogging { events("passed", "failed", "standardOut"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL } } }
    androidResources { noCompress += "bin" }
}
dependencies {
    implementation("com.garmin.connectiq:ciq-companion-app-sdk:2.4.0@aar")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.12.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
