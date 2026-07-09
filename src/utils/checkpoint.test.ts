import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CheckpointManager } from "./checkpoint.js";

const tempDirs: string[] = [];

function makeLogger() {
  const infos: string[] = [];
  return {
    infos,
    logger: {
      info: (msg: string) => {
        infos.push(msg);
      },
    },
  };
}

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tdai-checkpoint-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("CheckpointManager counter repair", () => {
  it("decrementCounters clamps L1-derived counters at zero", async () => {
    const dir = await makeTempDir();
    const { infos, logger } = makeLogger();
    const checkpoint = new CheckpointManager(dir, logger);

    await checkpoint.write({
      last_captured_timestamp: 0,
      total_processed: 0,
      last_persona_at: 0,
      last_persona_time: "",
      request_persona_update: false,
      persona_update_reason: "",
      memories_since_last_persona: 2,
      scenes_processed: 0,
      runner_states: {},
      pipeline_states: {},
      l0_conversations_count: 0,
      total_memories_extracted: 1,
    });

    await checkpoint.decrementCounters({ memoriesExtracted: 5 });
    const repaired = await checkpoint.read();

    expect(repaired.total_memories_extracted).toBe(0);
    expect(repaired.memories_since_last_persona).toBe(0);
    expect(infos.some((msg) => msg.includes("total_memories_extracted 1 -> 0"))).toBe(true);
    expect(infos.some((msg) => msg.includes("memories_since_last_persona 2 -> 0"))).toBe(true);
  });

  it("recalibrateCounters updates only the provided counters", async () => {
    const dir = await makeTempDir();
    const { infos, logger } = makeLogger();
    const checkpoint = new CheckpointManager(dir, logger);

    await checkpoint.write({
      last_captured_timestamp: 123,
      total_processed: 99,
      last_persona_at: 12,
      last_persona_time: "2026-07-01T00:00:00.000Z",
      request_persona_update: true,
      persona_update_reason: "manual",
      memories_since_last_persona: 9,
      scenes_processed: 7,
      runner_states: {
        sessionA: {
          last_captured_timestamp: 1,
          last_l1_cursor: 2,
          last_scene_name: "alpha",
        },
      },
      pipeline_states: {
        sessionA: {
          conversation_count: 3,
          last_extraction_time: "",
          last_extraction_updated_time: "",
          last_active_time: 4,
          l2_pending_l1_count: 5,
          warmup_threshold: 6,
          l2_last_extraction_time: "",
        },
      },
      l0_conversations_count: 11,
      total_memories_extracted: 15,
    });

    await checkpoint.recalibrateCounters({ totalMemoriesExtracted: 4 });
    const repaired = await checkpoint.read();

    expect(repaired.total_memories_extracted).toBe(4);
    expect(repaired.memories_since_last_persona).toBe(4);
    expect(repaired.l0_conversations_count).toBe(11);
    expect(repaired.runner_states.sessionA?.last_scene_name).toBe("alpha");
    expect(repaired.pipeline_states.sessionA?.conversation_count).toBe(3);
    expect(repaired.request_persona_update).toBe(true);
    expect(infos.some((msg) => msg.includes("total_memories_extracted 15 -> 4"))).toBe(true);
    expect(infos.some((msg) => msg.includes("memories_since_last_persona 9 -> 4"))).toBe(true);
    expect(infos.some((msg) => msg.includes("l0_conversations_count"))).toBe(false);
  });

  it("captureAtomically increments L0 conversations only for new conversations", async () => {
    const dir = await makeTempDir();
    const checkpoint = new CheckpointManager(dir);

    await checkpoint.captureAtomically(
      "session-a",
      undefined,
      async () => ({ maxTimestamp: 42, messageCount: 3, isNewConversation: true }),
    );

    await checkpoint.captureAtomically(
      "session-a",
      undefined,
      async () => ({ maxTimestamp: 84, messageCount: 2, isNewConversation: false }),
    );

    const repaired = await checkpoint.read();
    expect(repaired.l0_conversations_count).toBe(1);
    expect(repaired.total_processed).toBe(5);
  });

  it("captureAtomically does not re-increment when the session cursor already exists", async () => {
    const dir = await makeTempDir();
    const checkpoint = new CheckpointManager(dir);

    await checkpoint.captureAtomically(
      "session-a",
      undefined,
      async (afterTimestamp) => ({
        maxTimestamp: afterTimestamp === 0 ? 42 : 84,
        messageCount: 1,
        isNewConversation: afterTimestamp === 0,
      }),
    );

    await checkpoint.captureAtomically(
      "session-a",
      undefined,
      async (afterTimestamp) => ({
        maxTimestamp: afterTimestamp === 0 ? 42 : 84,
        messageCount: 1,
        isNewConversation: afterTimestamp === 0,
      }),
    );

    const repaired = await checkpoint.read();
    expect(repaired.l0_conversations_count).toBe(1);
    expect(repaired.runner_states["session-a"]?.last_captured_timestamp).toBe(84);
  });
});
