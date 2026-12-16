import test from "node:test";
import assert from "node:assert/strict";
import { api, ApiError } from "./api.js";

test("retries temporary connection failures for read requests", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    if (attempts < 3) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ groups: [] }), {
      headers: { "content-type": "application/json" },
    });
  };

  const result = await api("/api/groups");
  assert.deepEqual(result, { groups: [] });
  assert.equal(attempts, 3);
});

test("does not retry mutations and reports connection failures clearly", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    throw new TypeError("Failed to fetch");
  };

  await assert.rejects(
    api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "test@example.test", password: "password" }),
    }),
    (error) =>
      error instanceof ApiError &&
      error.status === 0 &&
      error.message.includes("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้")
  );
  assert.equal(attempts, 1);
});

test("handles non-JSON server errors without leaking a parser error", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async () =>
    new Response("<!doctype html>", {
      status: 503,
      headers: { "content-type": "text/html" },
    });

  await assert.rejects(api("/api/groups"), (error) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 503);
    assert.match(error.message, /เซิร์ฟเวอร์ขัดข้อง/);
    return true;
  });
});
