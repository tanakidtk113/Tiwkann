import test from "node:test";
import assert from "node:assert/strict";
import { toPostgresSql } from "./postgres.js";

test("converts SQLite query syntax and preserves camel-case aliases", () => {
  const sql = toPostgresSql(
    "SELECT users.id AS userId, users.created_at AS createdAt FROM users WHERE email = ? ORDER BY users.name COLLATE NOCASE"
  );

  assert.equal(
    sql,
    'SELECT users.id AS "userId", users.created_at AS "createdAt" FROM users WHERE email = $1 ORDER BY users.name'
  );
});
