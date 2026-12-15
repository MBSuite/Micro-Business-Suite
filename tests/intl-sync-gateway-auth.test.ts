import test from "node:test";
import assert from "node:assert/strict";
import { signGatewayRequest, verifyGatewayProof } from "@/lib/intl-sync/gateway-auth";

const secret = "unit-test".padEnd(40, "x");
const fingerprint = "a".repeat(64);

function signedHeaders(input: {
  timestamp: string;
  method: string;
  pathname: string;
  branchId: string;
  rawBody: string;
}) {
  const signature = signGatewayRequest({
    ...input,
    fingerprint,
    secret,
  });
  return new Headers({
    "x-intl-gateway-branch": input.branchId,
    "x-intl-gateway-fingerprint": fingerprint,
    "x-intl-gateway-timestamp": input.timestamp,
    "x-intl-gateway-signature": signature,
  });
}

test("gateway proof binds the branch, certificate, route, method, and body", () => {
  const input = {
    timestamp: "1700000000000",
    method: "POST",
    pathname: "/api/intl-sync/push",
    branchId: "fnb-branch-1",
    rawBody: "{\"events\":[]}",
  };
  const headers = signedHeaders(input);
  const valid = verifyGatewayProof({
    headers,
    method: input.method,
    pathname: input.pathname,
    rawBody: input.rawBody,
    secret,
    nowMs: Number(input.timestamp),
  });
  assert.deepEqual(valid, { ok: true, branchId: input.branchId, fingerprint });

  const changedBody = verifyGatewayProof({
    headers,
    method: input.method,
    pathname: input.pathname,
    rawBody: "{}",
    secret,
    nowMs: Number(input.timestamp),
  });
  assert.deepEqual(changedBody, { ok: false, reason: "signature_mismatch" });
});

test("gateway proof rejects stale timestamps and malformed certificate fingerprints", () => {
  const input = {
    timestamp: "1700000000000",
    method: "POST",
    pathname: "/api/intl-sync/poll-queue",
    branchId: "fnb-branch-1",
    rawBody: "{}",
  };
  const headers = signedHeaders(input);
  assert.deepEqual(
    verifyGatewayProof({
      headers,
      method: input.method,
      pathname: input.pathname,
      rawBody: input.rawBody,
      secret,
      nowMs: Number(input.timestamp) + 60_001,
    }),
    { ok: false, reason: "timestamp_out_of_window" }
  );

  headers.set("x-intl-gateway-fingerprint", "invalid");
  assert.deepEqual(
    verifyGatewayProof({
      headers,
      method: input.method,
      pathname: input.pathname,
      rawBody: input.rawBody,
      secret,
      nowMs: Number(input.timestamp),
    }),
    { ok: false, reason: "invalid_headers" }
  );
});
