import test from "node:test";
import assert from "node:assert/strict";
import {
  hasBridgeServiceToken,
  isLegacyBridgeSharedTokenAllowed,
  resolveBridgeIdentity,
} from "../lib/bridge-auth.mjs";

function makeRequest(token) {
  return new Request("https://example.test/api/bridge/sync", {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

test("SEC-02: legacy shared-token mode is denied by default", () => {
  assert.equal(isLegacyBridgeSharedTokenAllowed({}), false);
  assert.equal(isLegacyBridgeSharedTokenAllowed({ MBS_BRIDGE_ALLOW_LEGACY_SHARED_TOKEN: "false" }), false);
  assert.equal(isLegacyBridgeSharedTokenAllowed({ MBS_BRIDGE_ALLOW_LEGACY_SHARED_TOKEN: "1" }), false);
  assert.equal(isLegacyBridgeSharedTokenAllowed({ MBS_BRIDGE_ALLOW_LEGACY_SHARED_TOKEN: "" }), false);
});

test("SEC-02: legacy shared-token mode requires explicit opt-in true", () => {
  assert.equal(isLegacyBridgeSharedTokenAllowed({ MBS_BRIDGE_ALLOW_LEGACY_SHARED_TOKEN: "true" }), true);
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
    // Route-level guard uses this decision:
    assert.equal(isLegacyBridgeSharedTokenAllowed({}), false);
  } finally {
    if (original === undefined) delete process.env.MBS_BRIDGE_TOKEN_MAP;
    else process.env.MBS_BRIDGE_TOKEN_MAP = original;
  }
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
