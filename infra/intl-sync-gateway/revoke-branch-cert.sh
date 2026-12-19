#!/usr/bin/env bash
# Revoke a branch client certificate and regenerate the gateway CRL.
# Usage: ./revoke-branch-cert.sh <branch_id> [gateway_pki_dir]
# The gateway must reload/restart to pick up the new CRL.
set -euo pipefail

BRANCH_ID="${1:?usage: revoke-branch-cert.sh <branch_id> [gateway_pki_dir]}"
HERE="$(cd "$(dirname "$0")" && pwd)"
GATEWAY_PKI="${2:-$HERE/pki}"
CA_DIR="${CA_DIR:-$HOME/.config/mbs-pki/intl-sync-ca}"
BRANCH_DIR="${BRANCH_DIR:-$HOME/.config/mbs-pki/intl-sync-branches/$BRANCH_ID}"

if [ ! -f "$BRANCH_DIR/branch.crt" ]; then
  echo "branch cert not found: $BRANCH_DIR/branch.crt" >&2
  exit 1
fi

openssl ca -batch -config "$CA_DIR/ca.cnf" -passin "file:$CA_DIR/ca.passphrase" \
  -revoke "$BRANCH_DIR/branch.crt"
openssl ca -gencrl -config "$CA_DIR/ca.cnf" -passin "file:$CA_DIR/ca.passphrase" -out "$GATEWAY_PKI/client-ca.crl"

echo "revoked $BRANCH_ID and regenerated $GATEWAY_PKI/client-ca.crl"
echo "restart/reload the gateway for the new CRL to take effect"
