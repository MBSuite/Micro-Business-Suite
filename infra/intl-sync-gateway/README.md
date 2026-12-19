# INTL Sync mTLS Gateway

This is the Track B transport boundary. It terminates TLS with mandatory client-certificate verification, checks the CA revocation list, binds the certificate CN to a branch ID, and forwards only the allow-listed sync endpoints to a private Core origin. It signs the forwarded request with a separate gateway secret; Core rejects requests without that proof.

## Trust boundary

- Do not expose the Core upstream directly to branch networks. Only the gateway should reach it.
- The gateway must strip/overwrite all `x-intl-gateway-*` headers; `server.mjs` constructs a fresh header set and only forwards the branch token.
- Use a private HTTPS Core upstream in deployment. `INTL_SYNC_ALLOW_INSECURE_UPSTREAM=true` is only for local disposable tests.
- Issue a unique client certificate per branch with `CN=<branch_id>`. Keep the CA private key offline. Mount only the gateway server certificate/key, client CA certificate, and current CRL. Regenerate the CRL and restart/reload the gateway after revoking a certificate.
- Keep `pki/` and `.env` outside version control. File permissions for private keys and the gateway secret must be restricted to the service account.
- This gateway is not enabled by default and does not change current Vercel/TH-Main traffic.

## Configuration

Provide `TLS_CERT_FILE`, `TLS_KEY_FILE`, `CLIENT_CA_FILE`, `CLIENT_CRL_FILE`, `CORE_UPSTREAM_URL`, and a unique `INTL_SYNC_GATEWAY_SECRET` of at least 32 characters. The compose file mounts certificate material read-only. Never put real keys or secrets in this repository.

Core additionally requires `INTL_SYNC_HUB_ENABLED=true`, `INTL_SYNC_MTLS_GATEWAY_ENABLED=true`, and the same gateway secret, plus the Track B control-plane SQL from `Micro-Business-FNB/infra/intl-poc/003_intl_sync_control_plane_draft.sql`. That draft has only been applied to the disposable local `mbs_test` database for schema validation; it has not been applied to staging or production.

## PKI quickstart (scripts in this directory)

- `./gen-pki.sh` — creates the Branch CA **once** under `~/.config/mbs-pki/intl-sync-ca` (CA private key + passphrase, mode 0600, never in the repo) and writes the gateway material into `./pki` (gitignored): `server.crt`, `server.key`, `client-ca.crt`, `client-ca.crl`.
- `./issue-branch-cert.sh <branch_id>` — issues a client certificate with `CN=<branch_id>` into `~/.config/mbs-pki/intl-sync-branches/<branch_id>/` and prints the SHA-256 fingerprint to register in `intl_sync_branches.certificate_fingerprint`.
- `./revoke-branch-cert.sh <branch_id>` — revokes the certificate and regenerates the CRL; restart/reload the gateway afterwards.
- Custody: keep the CA key offline (move `~/.config/mbs-pki/intl-sync-ca` to offline media/custody when not issuing). Copy only the server material, `client-ca.crt` and `client-ca.crl` to the gateway host. Never commit keys, passphrases or the CA directory.

## Branch credentials

Register each branch out-of-band in `intl_sync_branches` with:

- the branch's exact `branch_id` and FNB shop `company_id`;
- the SHA-256 fingerprint reported by the issued client certificate;
- `token_current_hash = encode(digest(<random-branch-token>, 'sha256'), 'hex')`;
- status `active`.

Never store a plaintext branch token in the central database. Deliver it once through the branch's approved secret store. The runtime exposes mTLS-gated `token/rotate`, `token/confirm`, and `token/revoke` endpoints. Rotation returns the next token once; the branch agent must store it with mode `0600` and confirm using the new token before the grace period expires. Revocation is immediate. Certificate revocation is separate and takes effect when the gateway's CRL is reloaded.

## Start (after provisioning a Track B-only deployment)

```sh
docker compose --env-file .env up -d
```

Do not use the example stack with production/TH-Main credentials, databases, or secrets. No production migration, deployment, or PKI material was created by this change.
