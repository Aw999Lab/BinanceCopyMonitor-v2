#!/usr/bin/env bash
set -euo pipefail

GRADLE_USER_HOME_DIR="${GRADLE_USER_HOME:-$HOME/.gradle}"
INIT_D_DIR="$GRADLE_USER_HOME_DIR/init.d"
PROPS_FILE="$GRADLE_USER_HOME_DIR/gradle.properties"
INIT_SCRIPT="$INIT_D_DIR/network-resilience.gradle"

mkdir -p "$INIT_D_DIR"

# Remove any prior managed block so repeated invocations stay idempotent.
if [ -f "$PROPS_FILE" ]; then
  TMP_PROPS=$(mktemp)
  awk '
    /^# BEGIN BCM GRADLE NETWORK RESILIENCE$/ { skip = 1; next }
    /^# END BCM GRADLE NETWORK RESILIENCE$/ { skip = 0; next }
    !skip { print }
  ' "$PROPS_FILE" > "$TMP_PROPS"
  mv "$TMP_PROPS" "$PROPS_FILE"
fi

cat <<'EOF' >> "$PROPS_FILE"
# BEGIN BCM GRADLE NETWORK RESILIENCE
systemProp.org.gradle.internal.http.connectionTimeout=60000
systemProp.org.gradle.internal.http.socketTimeout=180000
systemProp.org.gradle.internal.repository.max.retries=5
systemProp.org.gradle.internal.repository.initial.backoff=500
org.gradle.workers.max=4
# END BCM GRADLE NETWORK RESILIENCE
EOF

cat <<'EOF' > "$INIT_SCRIPT"
System.setProperty('org.gradle.internal.http.connectionTimeout', '60000')
System.setProperty('org.gradle.internal.http.socketTimeout', '180000')
System.setProperty('org.gradle.internal.repository.max.retries', '5')
System.setProperty('org.gradle.internal.repository.initial.backoff', '500')

def fallbackMavenUrl = 'https://maven-central.storage-download.googleapis.com/maven2/'

gradle.settingsEvaluated { settings ->
    settings.pluginManagement.repositories {
        gradlePluginPortal()
        google()
        mavenCentral()
        maven {
            name = 'GoogleMavenCentralMirror'
            url = uri(fallbackMavenUrl)
        }
    }
    def drm = settings.dependencyResolutionManagement
    if (drm.repositoriesMode.get().name() != 'PREFER_PROJECT' && !drm.repositories.isEmpty()) {
        drm.repositories {
            maven {
                name = 'GoogleMavenCentralMirror'
                url = uri(fallbackMavenUrl)
            }
        }
    }
}

gradle.allprojects { proj ->
    proj.buildscript.repositories {
        google()
        mavenCentral()
        maven {
            name = 'GoogleMavenCentralMirror'
            url = uri(fallbackMavenUrl)
        }
    }
    proj.afterEvaluate {
        try {
            if (!proj.repositories.isEmpty()) {
                proj.repositories {
                    maven {
                        name = 'GoogleMavenCentralMirror'
                        url = uri(fallbackMavenUrl)
                    }
                }
            }
        } catch (Exception ignored) {
            // Respect FAIL_ON_PROJECT_REPOS or PREFER_SETTINGS if project repositories are forbidden.
        }
    }
}
EOF

echo "Configured Gradle network resilience at $GRADLE_USER_HOME_DIR"
