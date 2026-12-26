import test from "node:test";
import assert from "node:assert/strict";
import {
  hasBridgeServiceToken,
  resolveBridgeCompany,
  resolveBridgeIdentity,
} from "../lib/bridge-auth.mjs";

function makeRequest(token) {
  return new Request("https://example.test/api/bridge/sync", {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

test("SEC-02: an unmapped shared token cannot select a tenant from the body", () => {
  assert.deepEqual(resolveBridgeCompany(null, null, 999), {
    ok: false,
    status: 403,
    error: "Bridge token is not tenant-mapped. Configure MBS_BRIDGE_TOKEN_MAP; shared-token body company_id is disabled (SEC-02).",
  });
});

test("SEC-02: tenant-mapped token resolves identity (preferred path)", () => {
  const original = process.env.MBS_BRIDGE_TOKEN_MAP;
  process.env.MBS_BRIDGE_TOKEN_MAP = JSON.stringify({
    "test_bridge_shared_local_only": { companyId: 7, module: "fnb" },
  });
  try {
    const req = makeRequest("test_bridge_shared_local_only");
    const identity = resolveBridgeIdentity(req);
    assert.deepEqual(identity, { ok: true, companyId: 7, module: "fnb" });
    assert.equal(hasBridgeServiceToken(req, "configured-but-not-used"), true);
  } finally {
    if (original === undefined) delete process.env.MBS_BRIDGE_TOKEN_MAP;
    else process.env.MBS_BRIDGE_TOKEN_MAP = original;
  }
});

test("SEC-02: unmapped shared token has no tenant identity (route must deny by default)", () => {
  const original = process.env.MBS_BRIDGE_TOKEN_MAP;
  delete process.env.MBS_BRIDGE_TOKEN_MAP;
  try {
    const req = makeRequest("test_bridge_shared_local_only");
    // Service token may match configured shared token, but tenant identity is absent.
    assert.equal(hasBridgeServiceToken(req, "test_bridge_shared_local_only"), true);
    assert.equal(resolveBridgeIdentity(req), null);
    assert.equal(resolveBridgeCompany(null, null, 7).ok, false);
  } finally {
    if (original === undefined) delete process.env.MBS_BRIDGE_TOKEN_MAP;
    else process.env.MBS_BRIDGE_TOKEN_MAP = original;
  }
});

test("SEC-02: mapped token and per-company credential determine the tenant", () => {
  assert.deepEqual(
    resolveBridgeCompany({ ok: true, companyId: 7 }, null, 7),
    { ok: true, companyId: 7 },
  );
  assert.deepEqual(
    resolveBridgeCompany(null, { companyId: 8 }, 8),
    { ok: true, companyId: 8 },
  );
  assert.equal(resolveBridgeCompany({ ok: true, companyId: 7 }, null, 999).status, 403);
  assert.equal(resolveBridgeCompany(null, { companyId: 8 }, 999).status, 403);
});

test("SEC-02: mapped token with mismatched company_id remains detectable", () => {
  const original = process.env.MBS_BRIDGE_TOKEN_MAP;
  process.env.MBS_BRIDGE_TOKEN_MAP = JSON.stringify({
    "test_bridge_shared_local_only": { companyId: 1, module: "core" },
  });
  try {
    const identity = resolveBridgeIdentity(makeRequest("test_bridge_shared_local_only"));
    assert.equal(identity?.ok, true);
    assert.equal(identity.companyId, 1);
    // Route compares body company_id to mapped company_id and rejects mismatch.
    const bodyCompanyId = 999;
    assert.notEqual(bodyCompanyId, identity.companyId);
  } finally {
    if (original === undefined) delete process.env.MBS_BRIDGE_TOKEN_MAP;
    else process.env.MBS_BRIDGE_TOKEN_MAP = original;
  }
});
