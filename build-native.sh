#!/usr/bin/env bash
# Kagura Studio 无 Gradle 原生 APK 七步构建（aapt2 + javac + d8 + apksig）
set -e
ROOT="$(cygpath -m "$(cd "$(dirname "$0")" && pwd)" 2>/dev/null || echo "C:/Users/YULAO/Desktop/text 01/kagura-studio")"
APP="$ROOT"
TC="$ROOT/toolchain"
BUILD="$ROOT/build-native"
OUT="$ROOT/output"
ALIAS="kagurastudio"
PASS="kagurastudio"
VERSION_CODE=9
VERSION_NAME="3.1"

AAPT2="$TC/aapt2.exe"
ANDROID_JAR="$TC/android-all.jar"
R8="$TC/r8-8.13.25.jar"
APKSIG="$TC/apksig-8.7.3.jar"

rm -rf "$BUILD/pkg" "$BUILD/flat" "$BUILD/gen" "$BUILD/classes" "$BUILD/dex" "$BUILD/apk"
mkdir -p "$BUILD/pkg/flat" "$BUILD/pkg/gen" "$BUILD/pkg/classes" "$BUILD/pkg/dex" "$BUILD/pkg/apk" "$OUT"

echo "[1/7] prepare aapt2"
if [ ! -f "$AAPT2" ]; then
  python -c "import zipfile;z=zipfile.ZipFile(r'$TC/aapt2-8.13.2-14304508-windows.jar');open(r'$TC/aapt2.exe','wb').write(z.read('aapt2.exe'))"
fi
chmod +x "$AAPT2" 2>/dev/null || true

echo "[2/7] compile resources"
if [ ! -f "$APP/app/src/main/res/mipmap-hdpi/ic_launcher.png" ]; then
  python scripts/gen_icons.py
fi
cp -r "$APP/app/src/main/res/." "$BUILD/pkg/res/"
"$AAPT2" compile --dir "$BUILD/pkg/res" -o "$BUILD/pkg/flat/resources.zip"

echo "[3/7] aapt2 link (versionCode=$VERSION_CODE, versionName=$VERSION_NAME)"
"$AAPT2" link \
  -I "$ANDROID_JAR" \
  --manifest "$APP/app/src/main/AndroidManifest.xml" \
  --java "$BUILD/pkg/gen" \
  --min-sdk-version 21 \
  --target-sdk-version 34 \
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME" \
  -o "$BUILD/pkg/apk/base.apk" \
  "$BUILD/pkg/flat/resources.zip"

echo "[4/7] javac"
javac -encoding UTF-8 -source 8 -target 8 -cp "$ANDROID_JAR" -d "$BUILD/pkg/classes" \
  "$BUILD/pkg/gen/com/kagura/studio/R.java" \
  "$APP/app/src/main/java/com/kagura/studio/MainActivity.java"

echo "[5/7] d8 dex"
mapfile -t CLASSES < <(find "$BUILD/pkg/classes" -name "*.class")
echo "  class files: ${#CLASSES[@]}"
java -cp "$R8" com.android.tools.r8.D8 --lib "$ANDROID_JAR" --min-api 21 \
  --output "$BUILD/pkg/dex" "${CLASSES[@]}"

echo "[6/7] package dex + assets"
cp "$BUILD/pkg/apk/base.apk" "$BUILD/pkg/final.apk"
python -c "
import zipfile, os
z=zipfile.ZipFile(r'$BUILD/pkg/final.apk','a',zipfile.ZIP_DEFLATED)
z.write(r'$BUILD/pkg/dex/classes.dex','classes.dex')
assets=r'$APP/app/src/main/assets'
for root,dirs,files in os.walk(assets):
    for f in files:
        full=os.path.join(root,f)
        rel=os.path.relpath(full,assets).replace(os.sep,'/')
        z.write(full,'assets/'+rel)
z.close()
print('  packaged')
"

echo "[7/7] sign"
if [ ! -f "$APP/signing/release.jks" ]; then
  mkdir -p "$APP/signing"
  keytool -genkeypair -keystore "$APP/signing/release.jks" \
    -alias "$ALIAS" -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$PASS" -keypass "$PASS" \
    -dname "CN=Kagura Studio, OU=Music, O=Kagura Studio, L=CN, S=CN, C=CN" 2>/dev/null
fi
if [ ! -f "$APP/signing/temp.p12" ]; then
  keytool -importkeystore -srckeystore "$APP/signing/release.jks" \
    -srcstorepass "$PASS" -destkeystore "$APP/signing/temp.p12" -deststoretype PKCS12 \
    -deststorepass "$PASS" -noprompt 2>/dev/null
fi
cat > "$BUILD/pkg/SignApk.java" <<'JAVAEOF'
import com.android.apksig.ApkSigner;
import java.io.File;
import java.io.FileInputStream;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.Collections;
public class SignApk {
  public static void main(String[] args) throws Exception {
    KeyStore ks = KeyStore.getInstance("PKCS12");
    try (FileInputStream in = new FileInputStream(args[3])) { ks.load(in, args[4].toCharArray()); }
    String alias = ks.aliases().nextElement();
    PrivateKey key = (PrivateKey) ks.getKey(alias, args[4].toCharArray());
    X509Certificate cert = (X509Certificate) ks.getCertificate(alias);
    ApkSigner.SignerConfig cfg = new ApkSigner.SignerConfig.Builder(args[2], key, Collections.singletonList(cert)).build();
    new ApkSigner.Builder(Collections.singletonList(cfg))
        .setInputApk(new File(args[0])).setOutputApk(new File(args[1]))
        .setMinSdkVersion(21).build().sign();
    System.out.println("  signed");
  }
}
JAVAEOF
javac -cp "$APKSIG" -d "$BUILD/pkg" "$BUILD/pkg/SignApk.java"
java -cp "$BUILD/pkg;$APKSIG" SignApk "$BUILD/pkg/final.apk" "$BUILD/pkg/final-signed.apk" "$ALIAS" "$APP/signing/temp.p12" "$PASS"

APK="$OUT/KaguraStudio-v$VERSION_NAME.apk"
cp "$BUILD/pkg/final-signed.apk" "$APK"
echo "=== done ==="
ls -lh "$APK"
"$AAPT2" dump badging "$APK" 2>&1 | grep -E "package:|application-label:|launchable-activity:|sdkVersion:"
