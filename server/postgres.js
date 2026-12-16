import { AsyncLocalStorage } from "node:async_hooks";
import { Pool } from "@neondatabase/serverless";

export function toPostgresSql(sql) {
  let parameterIndex = 0;
  return sql
    .replace(/\s+COLLATE NOCASE\b/gi, "")
    .replace(/\bAS\s+([A-Za-z_][A-Za-z0-9_]*)/g, (match, alias) =>
      /[A-Z]/.test(alias) ? `AS "${alias}"` : match
    )
    .replace(/\?/g, () => `$${++parameterIndex}`);
}

export function createPostgresDatabase(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    throw new Error("DATABASE_URL is required for PostgreSQL");
  }

  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
  });
  const transactionContext = new AsyncLocalStorage();
  const adapter = {
    async get(sql, ...params) {
      const client = transactionContext.getStore() || pool;
      const result = await client.query(toPostgresSql(sql), params);
      return result.rows[0];
    },
    async all(sql, ...params) {
      const client = transactionContext.getStore() || pool;
      const result = await client.query(toPostgresSql(sql), params);
      return result.rows;
    },
    async run(sql, ...params) {
      const client = transactionContext.getStore() || pool;
      return client.query(toPostgresSql(sql), params);
    },
    async transaction(operation) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await transactionContext.run(client, () =>
          operation(adapter)
        );
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    close() {
      return pool.end();
    },
  };

  return adapter;
}
