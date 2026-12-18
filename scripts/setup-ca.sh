#!/bin/sh
# Only needed on a Mac whose network inspects TLS (symptom: `npm install` hangs or Node reports
# SELF_SIGNED_CERT_IN_CHAIN while curl works). Exports the certificates macOS already trusts to a
# file that the npm scripts hand to Node through NODE_EXTRA_CA_CERTS.
set -e
out="$HOME/.config/worththewait/system-ca.pem"
mkdir -p "$(dirname "$out")"
security find-certificate -a -p /Library/Keychains/System.keychain \
  /System/Library/Keychains/SystemRootCertificates.keychain > "$out"
echo "Wrote $(grep -c BEGIN "$out") certificates to $out"
echo "For a first install run: NODE_EXTRA_CA_CERTS=$out npm install"
