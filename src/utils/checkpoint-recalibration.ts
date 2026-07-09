import fs from "node:fs/promises";
import path from "node:path";

import { CheckpointManager, type CheckpointLogger } from "./checkpoint.js";
import type { IMemoryStore } from "../core/store/types.js";
import { readAllMemoryRecords } from "../core/record/l1-reader.js";
import type { Logger } from "../core/types.js";

const TAG = "[memory-tdai][checkpoint-recalibration]";

async function countL0ConversationsFromJsonl(
  dataDir: string,
  logger?: CheckpointLogger,
): Promise<number> {
  const conversationsDir = path.join(dataDir, "conversations");
  try {
    const files = await fs.readdir(conversationsDir);
    const conversationKeys = new Set<string>();

    for (const file of files) {
      if (!file.endsWith(".jsonl")) continue;
      const filePath = path.join(conversationsDir, file);
      const raw = await fs.readFile(filePath, "utf-8");
      const lines = raw.split("\n").filter((line) => line.trim());
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line) as { sessionId?: string; sessionKey?: string };
          const key = parsed.sessionId?.trim() || parsed.sessionKey?.trim() || "";
          if (key) conversationKeys.add(key);
        } catch {
          logger?.warn?.(`${TAG} Skipping malformed L0 JSONL line in ${filePath}`);
        }
      }
    }

    return conversationKeys.size;
  } catch {
    return 0;
  }
}

async function countL1RecordsFromJsonl(
  dataDir: string,
  logger?: CheckpointLogger,
): Promise<number> {
  const readLogger: Logger | undefined = logger
    ? {
        info: logger.info,
        warn: logger.warn ?? (() => {}),
        error: () => {},
      }
    : undefined;
  const records = await readAllMemoryRecords(dataDir, readLogger);
  return records.length;
}

async function resolveL1Count(
  vectorStore: IMemoryStore,
  dataDir: string,
  logger?: CheckpointLogger,
): Promise<number> {
  const countFn = vectorStore.countL1Exact ?? vectorStore.countL1;
  try {
    return await Promise.resolve(countFn.call(vectorStore));
  } catch {
    return await countL1RecordsFromJsonl(dataDir, logger);
  }
}

async function resolveL0ConversationCount(
  vectorStore: IMemoryStore,
  dataDir: string,
  logger?: CheckpointLogger,
): Promise<number> {
  const countFn = vectorStore.countL0ConversationsExact ?? vectorStore.countL0Conversations;
  try {
    return await Promise.resolve(countFn.call(vectorStore));
  } catch {
    return await countL0ConversationsFromJsonl(dataDir, logger);
  }
}

export async function getActualCheckpointCounts(params: {
  dataDir: string;
  vectorStore?: IMemoryStore;
  logger?: CheckpointLogger;
}): Promise<{ totalMemoriesExtracted: number; l0ConversationsCount: number }> {
  const { dataDir, vectorStore, logger } = params;

  let totalMemoriesExtracted = 0;
  let l0ConversationsCount = 0;

  if (vectorStore && !vectorStore.isDegraded()) {
    try {
      totalMemoriesExtracted = await resolveL1Count(vectorStore, dataDir, logger);
    } catch {
      totalMemoriesExtracted = await countL1RecordsFromJsonl(dataDir, logger);
    }

    try {
      l0ConversationsCount = await resolveL0ConversationCount(vectorStore, dataDir, logger);
    } catch {
      l0ConversationsCount = await countL0ConversationsFromJsonl(dataDir, logger);
    }
  } else {
    totalMemoriesExtracted = await countL1RecordsFromJsonl(dataDir, logger);
    l0ConversationsCount = await countL0ConversationsFromJsonl(dataDir, logger);
  }

  return { totalMemoriesExtracted, l0ConversationsCount };
}

export async function recalibrateCheckpointFromData(params: {
  dataDir: string;
  vectorStore?: IMemoryStore;
  logger?: CheckpointLogger;
}): Promise<void> {
  const { dataDir, vectorStore, logger } = params;
  const checkpoint = new CheckpointManager(dataDir, logger);
  const actual = await getActualCheckpointCounts({ dataDir, vectorStore, logger });
  await checkpoint.recalibrateCounters(actual);
}
