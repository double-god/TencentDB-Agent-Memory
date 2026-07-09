import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { IMemoryStore } from "../core/store/types.js";
import { getActualCheckpointCounts } from "./checkpoint-recalibration.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tdai-recalibration-test-"));
  tempDirs.push(dir);
  await fs.mkdir(path.join(dir, "conversations"), { recursive: true });
  await fs.mkdir(path.join(dir, "records"), { recursive: true });
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("checkpoint recalibration helpers", () => {
  it("counts distinct L0 conversations from JSONL fallback", async () => {
    const dir = await makeTempDir();
    await fs.writeFile(
      path.join(dir, "conversations", "2026-07-07.jsonl"),
      [
        JSON.stringify({ sessionKey: "agent/a", sessionId: "sid-1", role: "user", content: "hi" }),
        JSON.stringify({ sessionKey: "agent/a", sessionId: "sid-1", role: "assistant", content: "hello" }),
        JSON.stringify({ sessionKey: "agent/b", sessionId: "", role: "user", content: "x" }),
        JSON.stringify({ sessionKey: "agent/b", sessionId: "", role: "assistant", content: "y" }),
      ].join("\n") + "\n",
      "utf-8",
    );
    await fs.writeFile(
      path.join(dir, "records", "2026-07-07.jsonl"),
      [
        JSON.stringify({ id: "m1", sessionKey: "agent/a", sessionId: "sid-1", content: "foo", createdAt: "", updatedAt: "" }),
        JSON.stringify({ id: "m2", sessionKey: "agent/b", sessionId: "", content: "bar", createdAt: "", updatedAt: "" }),
      ].join("\n") + "\n",
      "utf-8",
    );

    const counts = await getActualCheckpointCounts({ dataDir: dir });
    expect(counts.totalMemoriesExtracted).toBe(2);
    expect(counts.l0ConversationsCount).toBe(2);
  });

  it("respects exact zero counts from the store", async () => {
    const dir = await makeTempDir();
    await fs.writeFile(
      path.join(dir, "conversations", "2026-07-07.jsonl"),
      [
        JSON.stringify({ sessionKey: "agent/a", sessionId: "sid-1", role: "user", content: "hi" }),
        JSON.stringify({ sessionKey: "agent/b", sessionId: "", role: "user", content: "x" }),
      ].join("\n") + "\n",
      "utf-8",
    );
    await fs.writeFile(
      path.join(dir, "records", "2026-07-07.jsonl"),
      [
        JSON.stringify({ id: "m1", sessionKey: "agent/a", sessionId: "sid-1", content: "foo", createdAt: "", updatedAt: "" }),
        JSON.stringify({ id: "m2", sessionKey: "agent/b", sessionId: "", content: "bar", createdAt: "", updatedAt: "" }),
      ].join("\n") + "\n",
      "utf-8",
    );
    const store = {
      isDegraded: () => false,
      countL1Exact: async () => 0,
      countL0ConversationsExact: async () => 0,
    } as unknown as IMemoryStore;

    const counts = await getActualCheckpointCounts({
      dataDir: dir,
      vectorStore: store,
    });

    expect(counts.totalMemoriesExtracted).toBe(0);
    expect(counts.l0ConversationsCount).toBe(0);
  });

  it("falls back to JSONL when exact store counts throw", async () => {
    const dir = await makeTempDir();
    await fs.writeFile(
      path.join(dir, "conversations", "2026-07-07.jsonl"),
      [
        JSON.stringify({ sessionKey: "agent/a", sessionId: "sid-1", role: "user", content: "hi" }),
        JSON.stringify({ sessionKey: "agent/b", sessionId: "", role: "user", content: "x" }),
      ].join("\n") + "\n",
      "utf-8",
    );
    await fs.writeFile(
      path.join(dir, "records", "2026-07-07.jsonl"),
      [
        JSON.stringify({ id: "m1", sessionKey: "agent/a", sessionId: "sid-1", content: "foo", createdAt: "", updatedAt: "" }),
        JSON.stringify({ id: "m2", sessionKey: "agent/b", sessionId: "", content: "bar", createdAt: "", updatedAt: "" }),
      ].join("\n") + "\n",
      "utf-8",
    );
    const store = {
      isDegraded: () => false,
      countL1Exact: async () => { throw new Error("boom"); },
      countL0ConversationsExact: async () => { throw new Error("boom"); },
    } as unknown as IMemoryStore;

    const counts = await getActualCheckpointCounts({
      dataDir: dir,
      vectorStore: store,
    });

    expect(counts.totalMemoriesExtracted).toBe(2);
    expect(counts.l0ConversationsCount).toBe(2);
  });

  it("prefers store-backed counts when a healthy store is available", async () => {
    const dir = await makeTempDir();
    const store = {
      isDegraded: () => false,
      countL1Exact: async () => 8,
      countL0ConversationsExact: async () => 3,
    } as unknown as IMemoryStore;

    const counts = await getActualCheckpointCounts({
      dataDir: dir,
      vectorStore: store,
    });

    expect(counts.totalMemoriesExtracted).toBe(8);
    expect(counts.l0ConversationsCount).toBe(3);
  });
});
