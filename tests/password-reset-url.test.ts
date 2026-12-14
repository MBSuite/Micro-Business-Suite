import { test } from "node:test";
import assert from "node:assert/strict";
import { getPasswordResetBaseUrl } from "../lib/password-reset-url";

test("uses only the configured URL and preserves its base path", () => {
  assert.equal(
    getPasswordResetBaseUrl("https://app.example.test/suite/"),
    "https://app.example.test/suite"
  );
});

test("rejects missing or non-canonical URLs", () => {
  for (const value of [undefined, "", "/login", "javascript:alert(1)", "https://user:pass@app.example.test", "https://app.example.test/?next=evil", "https://app.example.test/#fragment"]) {
    assert.throws(() => getPasswordResetBaseUrl(value), /NEXTAUTH_URL/);
  }
});
