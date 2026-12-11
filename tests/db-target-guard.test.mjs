import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  resolveDbTarget,
  assertSafeWriteTarget,
  formatTargetLabel,
} from "../scripts/_lib/db-target-guard.mjs";

const PROD_URL = "postgres://user:supersecret@ep-delicate-base-b31rx7ol-pooler.host/dbname";
const DEV_URL = "postgres://user:supersecret@localhost:5432/mydb";
const PROD_DB = "dbname";

function setEnv(vars) {
  const saved = {};
  for (const key of Object.keys(vars)) {
    saved[key] = process.env[key];
    if (vars[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = vars[key];
    }
  }
  return () => {
    for (const key of Object.keys(vars)) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
  };
}

test("resolveDbTarget: production host URL is flagged as production and masked", () => {
  const restore = setEnv({ POSTGRES_URL: undefined, DATABASE_URL: PROD_URL, NODE_ENV: "test" });
  try {
    const target = resolveDbTarget(process.env.DATABASE_URL);
    assert.equal(target.isProduction, true);
    assert.equal(target.database, PROD_DB);
    assert.equal(target.host, "ep-delicate-base-b31rx7ol-pooler.host");
    assert.equal(target.label, "user@ep-delicate-base-b31rx7ol-pooler.host/dbname");
    assert.ok(!target.label.includes("supersecret"));
    assert.ok(!target.label.includes(":supersecret@"));
  } finally {
    restore();
  }
});

test("resolveDbTarget: dev/local URL is not production", () => {
  const restore = setEnv({ POSTGRES_URL: undefined, DATABASE_URL: DEV_URL, NODE_ENV: "test" });
  try {
    const target = resolveDbTarget(process.env.DATABASE_URL);
    assert.equal(target.isProduction, false);
    assert.equal(target.label, "user@localhost/mydb");
  } finally {
    restore();
  }
});

test("assertSafeWriteTarget: production URL → throw", () => {
  const restore = setEnv({ POSTGRES_URL: undefined, DATABASE_URL: PROD_URL, NODE_ENV: "test", ALLOW_PROD_WRITE: undefined });
  try {
    assert.throws(
      () => assertSafeWriteTarget({ confirm: PROD_DB }),
      (err) => {
        assert.match(err.message, /Refusing to access production database target/);
        assert.match(err.message, /ALLOW_PROD_WRITE=1/);
        assert.match(err.message, /CONFIRM_DB=<database>/);
        assert.ok(!err.message.includes("supersecret"));
        return true;
      },
    );
  } finally {
    restore();
  }
});

test("assertSafeWriteTarget uses explicit databaseUrl for pg.Client callers", () => {
  const restore = setEnv({
    POSTGRES_URL: DEV_URL,
    DATABASE_URL: DEV_URL,
    NODE_ENV: "test",
    ALLOW_PROD_WRITE: undefined,
  });
  try {
    assert.throws(
      () => assertSafeWriteTarget({ confirm: PROD_DB, databaseUrl: PROD_URL }),
      /Refusing to access production database target/,
    );
  } finally {
    restore();
  }
});

test("assertSafeWriteTarget checks POSTGRES_URL before DATABASE_URL", () => {
  const restore = setEnv({
    POSTGRES_URL: PROD_URL,
    DATABASE_URL: DEV_URL,
    NODE_ENV: "test",
    ALLOW_PROD_WRITE: undefined,
  });
  try {
    assert.throws(
      () => assertSafeWriteTarget({ confirm: PROD_DB }),
      /Refusing to access production database target/,
    );
  } finally {
    restore();
  }
});

test("assertSafeWriteTarget allows POSTGRES_URL dev target even when DATABASE_URL is production", () => {
  const restore = setEnv({
    POSTGRES_URL: DEV_URL,
    DATABASE_URL: PROD_URL,
    NODE_ENV: "test",
    ALLOW_PROD_WRITE: undefined,
  });
  try {
    const target = assertSafeWriteTarget({ confirm: "anything" });
    assert.equal(target.isProduction, false);
    assert.equal(target.label, "user@localhost/mydb");
  } finally {
    restore();
  }
});

test("assertSafeWriteTarget: production URL + ALLOW_PROD_WRITE=1 but wrong confirm → throw", () => {
  const restore = setEnv({ POSTGRES_URL: undefined, DATABASE_URL: PROD_URL, NODE_ENV: "test", ALLOW_PROD_WRITE: "1" });
  try {
    assert.throws(
      () => assertSafeWriteTarget({ confirm: "wrongdb" }),
      (err) => {
        assert.match(err.message, /confirm mismatch/);
        assert.match(err.message, /expected "dbname"/);
        assert.ok(!err.message.includes("supersecret"));
        return true;
      },
    );
  } finally {
    restore();
  }
});

test("assertSafeWriteTarget: production URL + ALLOW_PROD_WRITE=1 + correct confirm → pass", () => {
  const restore = setEnv({ POSTGRES_URL: undefined, DATABASE_URL: PROD_URL, NODE_ENV: "test", ALLOW_PROD_WRITE: "1" });
  try {
    const target = assertSafeWriteTarget({ confirm: PROD_DB });
    assert.equal(target.database, PROD_DB);
    assert.equal(target.isProduction, true);
    assert.equal(target.label, "user@ep-delicate-base-b31rx7ol-pooler.host/dbname");
  } finally {
    restore();
  }
});

test("assertSafeWriteTarget: dev/local URL → pass", () => {
  const restore = setEnv({ POSTGRES_URL: undefined, DATABASE_URL: DEV_URL, NODE_ENV: "test", ALLOW_PROD_WRITE: undefined });
  try {
    const target = assertSafeWriteTarget({ confirm: "anything" });
    assert.equal(target.isProduction, false);
    assert.equal(target.database, "mydb");
  } finally {
    restore();
  }
});

test("NODE_ENV=production forces production classification", () => {
  const restore = setEnv({ POSTGRES_URL: undefined, DATABASE_URL: DEV_URL, NODE_ENV: "production", ALLOW_PROD_WRITE: undefined });
  try {
    assert.throws(() => assertSafeWriteTarget({ confirm: "mydb" }), /Refusing to access production database target/);
  } finally {
    restore();
  }
});

test("log/label output never contains password", () => {
  const restore = setEnv({ POSTGRES_URL: undefined, DATABASE_URL: PROD_URL, NODE_ENV: "test", ALLOW_PROD_WRITE: "1" });
  try {
    const target = resolveDbTarget(PROD_URL);
    const label = formatTargetLabel(target);
    assert.ok(!label.includes("supersecret"));
    assert.ok(!label.includes(":supersecret@"));
    assert.equal(label, "TARGET: user@ep-delicate-base-b31rx7ol-pooler.host/dbname  (production)");

    // also check error message produced by guard
    let message = "";
    try {
      assertSafeWriteTarget({ confirm: "wrongdb" });
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    assert.ok(!message.includes("supersecret"));
    assert.ok(!message.includes("postgres://"));
  } finally {
    restore();
  }
});

test("pnpm db:target prints POSTGRES_URL target when DATABASE_URL also points at production", () => {
  const result = spawnSync(process.execPath, ["scripts/print-db-target.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      POSTGRES_URL: DEV_URL,
      DATABASE_URL: PROD_URL,
      NODE_ENV: "test",
    },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes("TARGET: user@localhost/mydb"));
  assert.ok(!result.stdout.includes("ep-delicate-base-b31rx7ol"));
  assert.ok(!result.stdout.includes("supersecret"));
});
