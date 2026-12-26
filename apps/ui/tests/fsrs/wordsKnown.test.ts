import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, test } from "vitest";
import { getDbUrl, runMigrations, withTransaction } from "./dbTestUtils";

const url = getDbUrl();

describe.skipIf(!url)("Library bulk knowledge", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(async () => runMigrations(pool), 120_000);
  afterAll(() => pool.end());

  test("preserves scope, newer decisions, scheduling and session membership", async () => {
    // Use the same assertions and fixtures as the standalone psql smoke.
    const sql = readFileSync(resolve("../../db/tests/words-known-dev.sql"), "utf8");
    const body = sql.match(/^BEGIN;([\s\S]+)^ROLLBACK;\s*$/m);
    if (!body) throw new Error("Missing SQL test transaction");
    await withTransaction(pool, async client => {
      await client.query(body[1]);
    });
  }, 60_000);
});
