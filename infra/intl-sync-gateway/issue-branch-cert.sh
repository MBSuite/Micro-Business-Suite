#!/usr/bin/env bash
# Issue a client certificate for one branch: CN=<branch_id>.
# Usage: ./issue-branch-cert.sh <branch_id> [out_dir]
# The CA key stays offline in CA_DIR; only the issued cert/key are written out.
set -euo pipefail

BRANCH_ID="${1:?usage: issue-branch-cert.sh <branch_id> [out_dir]}"
OUT_DIR="${2:-$HOME/.config/mbs-pki/intl-sync-branches/$BRANCH_ID}"
CA_DIR="${CA_DIR:-$HOME/.config/mbs-pki/intl-sync-ca}"

if [ ! -f "$CA_DIR/ca.cnf" ]; then
  echo "CA not found at $CA_DIR (run gen-pki.sh first)" >&2
  exit 1
fi
if ! printf '%s' "$BRANCH_ID" | grep -Eq '^[a-zA-Z0-9._-]{1,64}$'; then
  echo "branch_id must match ^[a-zA-Z0-9._-]{1,64}$" >&2
  exit 1
fi

umask 077
mkdir -p "$OUT_DIR"
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$OUT_DIR/branch.key"
openssl req -new -key "$OUT_DIR/branch.key" -subj "/O=MBSuite/CN=$BRANCH_ID" -out "$CA_DIR/$BRANCH_ID.csr"
openssl ca -batch -config "$CA_DIR/ca.cnf" -passin "file:$CA_DIR/ca.passphrase" \
  -extensions client_ext -in "$CA_DIR/$BRANCH_ID.csr" -out "$OUT_DIR/branch.crt" -notext
rm -f "$CA_DIR/$BRANCH_ID.csr"

# The fingerprint must be registered in intl_sync_branches.certificate_fingerprint (SHA-256 hex, no colons).
FPR=$(openssl x509 -in "$OUT_DIR/branch.crt" -noout -fingerprint -sha256 | sed 's/^.*=//; s/://g' | tr 'A-Z' 'a-z')
printf '%s\n' "$FPR" > "$OUT_DIR/branch.fingerprint"

echo "issued branch certificate for $BRANCH_ID"
echo "  cert:       $OUT_DIR/branch.crt"
echo "  key:        $OUT_DIR/branch.key (mode 0600)"
echo "  fingerprint:$FPR"
