rootProject.name = "aarogyam-mobile"

pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

// sakalya-mobile, pinned in sakalya-mobile.version and checked out by scripts/mobile-deps.sh.
// Gradle substitutes com.sakalya.mobile:<module> with the included build's projects.
val sakalyaMobile = file(".deps/sakalya-mobile")
require(sakalyaMobile.resolve("settings.gradle.kts").isFile) {
    "sakalya-mobile is missing: run ../scripts/mobile-deps.sh first"
}
val pinnedCommit =
    file("sakalya-mobile.version")
        .readLines()
        .map { it.trim() }
        .firstOrNull { it.startsWith("commit=") }
        ?.substringAfter("commit=")
        ?.trim()
require(!pinnedCommit.isNullOrEmpty()) {
    "sakalya-mobile.version has no commit= pin"
}
val depsHead =
    sakalyaMobile
        .resolve(".git/HEAD")
        .takeIf { it.isFile }
        ?.readText()
        ?.trim()
        ?.let { head ->
            if (head.startsWith("ref: ")) {
                sakalyaMobile
                    .resolve(".git/${head.removePrefix("ref: ").trim()}")
                    .takeIf { it.isFile }
                    ?.readText()
                    ?.trim()
            } else {
                head
            }
        }
require(depsHead == pinnedCommit) {
    "sakalya-mobile at .deps/sakalya-mobile is on ${depsHead ?: "unknown"}, " +
        "expected $pinnedCommit (from sakalya-mobile.version): run ../scripts/mobile-deps.sh"
}
includeBuild(sakalyaMobile)

include(":shared")
include(":androidApp")
include(":patientShared")
include(":patientApp")
