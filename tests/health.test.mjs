import assert from "node:assert/strict";
import { test } from "node:test";

// Placeholder only: all database calls in these tests are injected, never live.
process.env.DATABASE_URL = "postgresql://localhost:1/health_test";
process.env.FRONTEND_URL = "http://localhost:5173";
const { createApp } = await import("../dist/app.js");

async function withServer(dependencies, run) {
  const server = createApp(dependencies).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}
const healthy = {
  checkDatabase: async () => [{ result: 1 }],
  checkAI: async () => ({ status: "success", message: "AI health fixture" }),
};

test("health responds with its real contract and security headers", async () => {
  await withServer(healthy, async (base) => {
    const response = await fetch(`${base}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: "success",
      message: "SiamHub WMS Backend is running",
    });
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  });
});
test("database and AI success contracts", async () => {
  await withServer(healthy, async (base) => {
    assert.deepEqual(await (await fetch(`${base}/api/db-health`)).json(), {
      status: "success",
      message: "PostgreSQL connected through Prisma",
    });
    assert.deepEqual(await (await fetch(`${base}/api/ai-health`)).json(), {
      status: "success",
      service: "AI",
      data: { status: "success", message: "AI health fixture" },
    });
  });
});
test("dependency failures return 503 without exposing internal details", async () => {
  const fail = async () => {
    throw new Error("internal dependency failure");
  };
  await withServer({ checkDatabase: fail, checkAI: fail }, async (base) => {
    for (const [path, message] of [
      ["db-health", "Database connection failed"],
      ["ai-health", "AI service unavailable"],
    ]) {
      const response = await fetch(`${base}/api/${path}`);
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { status: "error", message });
    }
  });
});
test("CORS allows only the configured browser origin", async () => {
  await withServer(healthy, async (base) => {
    for (const origin of [
      "http://localhost:5173",
      "https://untrusted.example",
    ]) {
      const response = await fetch(`${base}/api/health`, {
        headers: { Origin: origin },
      });
      assert.equal(
        response.headers.get("access-control-allow-origin"),
        origin === "http://localhost:5173" ? origin : null,
      );
      assert.equal(
        response.headers.get("access-control-allow-credentials"),
        origin === "http://localhost:5173" ? "true" : null,
      );
    }
    const preflight = await fetch(`${base}/api/health`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:5173",
        "Access-Control-Request-Method": "GET",
      },
    });
    assert.equal(preflight.status, 204);
  });
});
test("unimplemented business endpoints do not report success", async () => {
  await withServer(healthy, async (base) => {
    for (const path of ["receiving", "putaway"])
      assert.equal(
        (
          await fetch(`${base}/api/${path}`, {
            method: path === "auth/login" ? "POST" : "GET",
          })
        ).status,
        404,
      );
  });
});
test("inventory lists require a session", async () => {
  await withServer(healthy, async base => {
    for (const path of ["inventory", "inventory/movements"])
      assert.equal((await fetch(base + "/api/" + path)).status, 401);
  });
});
