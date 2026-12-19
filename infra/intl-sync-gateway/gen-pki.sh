#!/usr/bin/env bash
# Generate the INTL sync Branch CA + gateway server certificate + initial CRL.
#
# Key custody:
#   - CA private key + passphrase stay OUTSIDE the repository (default ~/.config/mbs-pki/intl-sync-ca, mode 0700).
#   - Only the gateway server cert/key, the CA certificate and the CRL are copied into ./pki (gitignored).
#
# Never commit pki/, the CA directory, passphrases or private keys.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
CA_DIR="${CA_DIR:-$HOME/.config/mbs-pki/intl-sync-ca}"
GATEWAY_PKI="${GATEWAY_PKI:-$HERE/pki}"
GATEWAY_CN="${GATEWAY_CN:-intl-sync-gateway}"
CA_DAYS="${CA_DAYS:-3650}"
SERVER_DAYS="${SERVER_DAYS:-825}"

umask 077
mkdir -p "$CA_DIR/newcerts" "$GATEWAY_PKI"
touch "$CA_DIR/index.txt"
[ -f "$CA_DIR/serial" ] || echo 1000 > "$CA_DIR/serial"
[ -f "$CA_DIR/crlnumber" ] || echo 1000 > "$CA_DIR/crlnumber"

cat > "$CA_DIR/ca.cnf" <<EOF
[ ca ]
default_ca = CA_default
[ CA_default ]
dir              = $CA_DIR
database         = \$dir/index.txt
new_certs_dir    = \$dir/newcerts
certificate      = \$dir/ca.crt
serial           = \$dir/serial
crlnumber        = \$dir/crlnumber
private_key      = \$dir/ca.key
default_md       = sha256
default_days     = $SERVER_DAYS
default_crl_days = 30
policy           = policy_any
unique_subject   = no
[ policy_any ]
commonName = supplied
[ server_ext ]
basicConstraints = critical,CA:FALSE
keyUsage         = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName   = DNS:localhost,IP:127.0.0.1
[ client_ext ]
basicConstraints = critical,CA:FALSE
keyUsage         = critical,digitalSignature
extendedKeyUsage = clientAuth
[ crl_ext ]
authorityKeyIdentifier = keyid:always
EOF
chmod 600 "$CA_DIR/ca.cnf"

if [ ! -f "$CA_DIR/ca.key" ]; then
  openssl rand -base64 24 > "$CA_DIR/ca.passphrase"
  chmod 600 "$CA_DIR/ca.passphrase"
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 \
    -aes-256-cbc -pass "file:$CA_DIR/ca.passphrase" -out "$CA_DIR/ca.key"
  openssl req -x509 -new -key "$CA_DIR/ca.key" -passin "file:$CA_DIR/ca.passphrase" \
    -sha256 -days "$CA_DAYS" -subj "/O=MBSuite/CN=MBSuite INTL Sync Branch CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "$CA_DIR/ca.crt"
  echo "created new CA at $CA_DIR"
else
  echo "reusing existing CA at $CA_DIR"
fi

# Gateway server certificate (renewable; signed by the CA).
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$GATEWAY_PKI/server.key"
openssl req -new -key "$GATEWAY_PKI/server.key" -subj "/O=MBSuite/CN=$GATEWAY_CN" -out "$CA_DIR/server.csr"
openssl ca -batch -config "$CA_DIR/ca.cnf" -passin "file:$CA_DIR/ca.passphrase" \
  -extensions server_ext -days "$SERVER_DAYS" -in "$CA_DIR/server.csr" -out "$GATEWAY_PKI/server.crt" -notext
rm -f "$CA_DIR/server.csr"

# Public material the gateway needs.
cp "$CA_DIR/ca.crt" "$GATEWAY_PKI/client-ca.crt"
openssl ca -gencrl -config "$CA_DIR/ca.cnf" -passin "file:$CA_DIR/ca.passphrase" -out "$GATEWAY_PKI/client-ca.crl"

chmod 600 "$GATEWAY_PKI/server.key"
chmod 644 "$GATEWAY_PKI/server.crt" "$GATEWAY_PKI/client-ca.crt" "$GATEWAY_PKI/client-ca.crl"

echo "gateway PKI ready in $GATEWAY_PKI"
echo "CA (offline, keep safe): $CA_DIR"
