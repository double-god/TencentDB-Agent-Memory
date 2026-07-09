import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CheckpointManager } from "./checkpoint.js";
import { LocalMemoryCleaner } from "./memory-cleaner.js";
import type { IMemoryStore } from "../core/store/types.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tdai-cleaner-test-"));
  tempDirs.push(dir);
  await fs.mkdir(path.join(dir, ".metadata"), { recursive: true });
  await fs.mkdir(path.join(dir, "conversations"), { recursive: true });
  await fs.mkdir(path.join(dir, "records"), { recursive: true });
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("LocalMemoryCleaner checkpoint repair", () => {
  it("decrements L1 exactly and recalibrates L0 from distinct conversations", async () => {
    const dir = await makeTempDir();
    const checkpoint = new CheckpointManager(dir);
    await checkpoint.write({
      last_captured_timestamp: 0,
      total_processed: 0,
      last_persona_at: 0,
      last_persona_time: "",
      request_persona_update: false,
      persona_update_reason: "",
      memories_since_last_persona: 6,
      scenes_processed: 0,
      runner_states: {},
      pipeline_states: {},
      l0_conversations_count: 9,
      total_memories_extracted: 12,
    });

    const store = {
      isDegraded: () => false,
      countL0: async () => 60,
      countL1: async () => 30,
      deleteL0Expired: async () => 5,
      deleteL1Expired: async () => 3,
      countL0Conversations: async () => 4,
    } as unknown as IMemoryStore;

    const cleaner = new LocalMemoryCleaner({
      baseDir: dir,
      retentionDays: 2,
      cleanTime: "03:00",
      vectorStore: store,
    });

    await cleaner.runOnce(Date.UTC(2026, 6, 7, 12, 0, 0));

    const repaired = await checkpoint.read();
    expect(repaired.total_memories_extracted).toBe(9);
    expect(repaired.memories_since_last_persona).toBe(3);
    expect(repaired.l0_conversations_count).toBe(4);
  });
});
