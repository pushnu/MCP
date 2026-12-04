import assert from "node:assert/strict";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { backendRequest, stopBackend } from "../src/main/localBackend.ts";

const folder = await mkdtemp(join(tmpdir(), "roby-a01-"));
process.env.ROBY_BACKEND_ENTRY = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
process.env.ROBY_DB_PATH = join(folder, "roby.db");

try {
  const initial = await backendRequest("/api/system/status");
  assert.equal(initial.backend.status, "READY");
  assert.equal(initial.db.status, "READY");
  assert.equal(initial.db.encrypted, true);
  assert.equal(initial.vault.status, "UNINITIALIZED");

  // A second call confirms the backend stays alive after receiving the session token.
  const repeated = await backendRequest("/api/system/status");
  assert.equal(repeated.appVersion, initial.appVersion);
  assert.equal(repeated.db.schemaVersion, initial.db.schemaVersion);
  console.log("A-01 passed against the local NestJS app.");
} finally {
  await stopBackend();
  for (const suffix of ["", "-shm", "-wal", "-journal"]) {
    await rm(join(folder, "roby.db" + suffix), { force: true });
  }
  await rmdir(folder);
}
