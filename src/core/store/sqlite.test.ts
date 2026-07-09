import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { VectorStore } from "./sqlite.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tdai-sqlite-store-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("VectorStore countL0Conversations", () => {
  it("counts distinct conversations by session_id and falls back to session_key when session_id is empty", async () => {
    const dir = await makeTempDir();
    const dbPath = path.join(dir, "memory.sqlite");
    const store = new VectorStore(dbPath, 0);

    try {
      const init = store.init({ provider: "test", model: "none" });
      expect(init.needsReindex).toBe(false);
      expect(store.isDegraded()).toBe(false);

      const recordedAt = "2026-07-09T00:00:00.000Z";
      expect(store.upsertL0({
        id: "l0-1",
        sessionKey: "agent/a",
        sessionId: "sid-1",
        role: "user",
        messageText: "hello",
        recordedAt,
        timestamp: 1,
      }, undefined)).toBe(true);
      expect(store.upsertL0({
        id: "l0-2",
        sessionKey: "agent/a",
        sessionId: "sid-1",
        role: "assistant",
        messageText: "world",
        recordedAt,
        timestamp: 2,
      }, undefined)).toBe(true);
      expect(store.upsertL0({
        id: "l0-3",
        sessionKey: "agent/b",
        sessionId: "",
        role: "user",
        messageText: "fallback",
        recordedAt,
        timestamp: 3,
      }, undefined)).toBe(true);
      expect(store.upsertL0({
        id: "l0-4",
        sessionKey: "agent/b",
        sessionId: "",
        role: "assistant",
        messageText: "same session key",
        recordedAt,
        timestamp: 4,
      }, undefined)).toBe(true);

      expect(store.countL0Conversations()).toBe(2);
      expect(store.countL0ConversationsExact()).toBe(2);
    } finally {
      store.close();
    }
  });
});
