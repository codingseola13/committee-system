#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
sdk=${ANDROID_HOME:?Set ANDROID_HOME to your Android SDK}
bt="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir "$out/classes"
if [ -n "${ECJ_JAR:-}" ]; then
  java -jar "$ECJ_JAR" -source 1.8 -target 1.8 -bootclasspath "$platform" -d "$out/classes" src/edu/plv/committee/Main.java
else
  javac -source 8 -target 8 -bootclasspath "$platform" -d "$out/classes" src/edu/plv/committee/Main.java
fi
"$bt/d8" --min-api 26 --lib "$platform" --output "$out" "$out"/classes/edu/plv/committee/*.class
"$bt/aapt2" compile --dir res -o "$out/res.zip"
"$bt/aapt2" link -o "$out/app.apk" --manifest AndroidManifest.xml -I "$platform" "$out/res.zip"
(cd "$out" && zip -q app.apk classes.dex)
"$bt/zipalign" -f 4 "$out/app.apk" "$out/aligned.apk"
keytool -genkeypair -keystore "$out/demo.jks" -storepass android -keypass android -alias committee -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Committee Build"
"$bt/apksigner" sign --ks "$out/demo.jks" --ks-pass pass:android --out Committee.apk "$out/aligned.apk"
"$bt/apksigner" verify --verbose Committee.apk
