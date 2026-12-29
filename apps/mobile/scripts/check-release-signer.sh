#!/bin/sh
# check-release-signer.sh FILE: fail unless the .apk or .aab has a valid signature
# made with a key other than the debug key. Prints the signer's SHA-256 fingerprint.
# Used by publish (copied from ser/score, 2026-12-27).
set -eu

# android/app/debug.keystore, React Native's standard one. The key is public.
DEBUG_SHA256=fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c

fail() { echo "ERROR: $*" >&2; exit 1; }

FILE=${1:?usage: check-release-signer.sh FILE}
[ -f "$FILE" ] || fail "no such file: $FILE"

case $FILE in
  *.apk)
    SDK=${ANDROID_HOME:-$HOME/Library/Android/sdk}
    APKSIGNER=$(ls "$SDK"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -1)
    [ -n "$APKSIGNER" ] || fail "apksigner not found under $SDK/build-tools. Set ANDROID_HOME."
    CERTS=$("$APKSIGNER" verify --print-certs "$FILE") || fail "$FILE is unsigned or its signature is not valid."
    SHA256=$(echo "$CERTS" | sed -n 's/.*certificate SHA-256 digest: *//p')
    ;;
  *.aab)
    # apksigner does not read bundles; they are signed like a jar.
    CERTS=$(keytool -printcert -jarfile "$FILE") || fail "could not read the signature of $FILE"
    SHA256=$(echo "$CERTS" | sed -n 's/.*SHA256: *//p' | tr -d ':' | tr 'A-F' 'a-f')
    ;;
  *) fail "expected an .apk or .aab: $FILE" ;;
esac

SHA256=$(echo "$SHA256" | sort -u)
echo "$SHA256" | grep -Eqx '[0-9a-f]{64}' || fail "no signer found in $FILE"
[ "$(echo "$SHA256" | wc -l | tr -d ' ')" = 1 ] || fail "$FILE has more than one signer."

if [ "$SHA256" = "$DEBUG_SHA256" ] || echo "$CERTS" | grep -q 'CN=Android Debug'; then
  fail "$FILE is signed with the DEBUG key. Build it with: yarn build:android:apk"
fi
echo "$SHA256"
