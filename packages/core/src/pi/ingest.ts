import fs from "node:fs/promises";
import path from "node:path";

import type { MaterializedSession } from "@session-keeper/shared";

import type { IngestCursorRecord } from "../rollout.js";
import { basenameSafe, excerpt, normalizeWhitespace, stripControl } from "../util.js";

interface PiContentBlock {
  type?: string;
  text?: string;
  thinking?: string;
}

interface PiMessage {
  role?: string;
  content?: unknown;
  provider?: string;
  model?: string;
  responseModel?: string;
  stopReason?: string;
  usage?: { totalTokens?: number };
  timestamp?: number;
}

interface PiEntry {
  type?: string;
  id?: string;
  timestamp?: string;
  version?: number;
  cwd?: string;
  name?: string;
  provider?: string;
  modelId?: string;
  message?: PiMessage;
  usage?: { totalTokens?: number };
}

export interface PiIngestResult {
  session?: MaterializedSession;
  cursor: IngestCursorRecord;
}

function contentToText(content: unknown): string | undefined {
  if (typeof content === "string") {
    return normalizeWhitespace(stripControl(content));
  }

  if (Array.isArray(content)) {
    const parts = content
      .filter((block): block is PiContentBlock => Boolean(block) && typeof block === "object")
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .filter((value): value is string => typeof value === "string");
    return normalizeWhitespace(stripControl(parts.join("\n")));
  }

  return undefined;
}

function entryTimestamp(entry: PiEntry): string | undefined {
  if (typeof entry.timestamp === "string" && entry.timestamp.trim().length > 0) {
    return entry.timestamp;
  }
  const messageTimestamp = entry.message?.timestamp;
  if (typeof messageTimestamp === "number" && Number.isFinite(messageTimestamp)) {
    return new Date(messageTimestamp).toISOString();
  }
  return undefined;
}

function mergeEntryIntoSession(session: MaterializedSession, entry: PiEntry): void {
  const timestamp = entryTimestamp(entry);
  if (timestamp) {
    session.updatedAt = timestamp;
    if (!session.createdAt) {
      session.createdAt = timestamp;
    }
  }

  switch (entry.type) {
    case "session": {
      if (typeof entry.id === "string" && entry.id.trim().length > 0) {
        session.threadId = entry.id.trim();
      }
      if (typeof entry.cwd === "string" && entry.cwd.trim().length > 0) {
        session.cwd = entry.cwd;
        session.projectName = basenameSafe(entry.cwd);
      }
      if (!session.createdAt && timestamp) {
        session.createdAt = timestamp;
      }
      if (!session.updatedAt && timestamp) {
        session.updatedAt = timestamp;
      }
      break;
    }
    case "session_info": {
      const name = normalizeWhitespace(stripControl(entry.name));
      if (name) {
        session.threadName = name;
        session.threadNameUpdatedAt = timestamp ?? session.threadNameUpdatedAt;
      } else {
        session.threadName = undefined;
        session.threadNameUpdatedAt = timestamp ?? session.threadNameUpdatedAt;
      }
      break;
    }
    case "model_change": {
      if (typeof entry.provider === "string" && entry.provider.trim().length > 0) {
        session.modelProvider = entry.provider;
      }
      if (typeof entry.modelId === "string" && entry.modelId.trim().length > 0) {
        session.model = entry.modelId;
      }
      break;
    }
    case "usage": {
      if (typeof entry.usage?.totalTokens === "number") {
        session.tokenTotal += entry.usage.totalTokens;
      }
      break;
    }
    case "message": {
      const message = entry.message ?? {};
      if (typeof message.provider === "string" && message.provider.trim().length > 0) {
        session.modelProvider = message.provider;
      }
      if (typeof message.model === "string" && message.model.trim().length > 0) {
        session.model = message.model;
      } else if (
        typeof message.responseModel === "string" &&
        message.responseModel.trim().length > 0
      ) {
        session.model = message.responseModel;
      }
      if (typeof message.usage?.totalTokens === "number") {
        session.tokenTotal += message.usage.totalTokens;
      }

      if (message.role === "user") {
        const text = contentToText(message.content);
        if (text) {
          if (!session.conversationStartedAt && timestamp) {
            session.conversationStartedAt = timestamp;
          }
          if (!session.createdAt && timestamp) {
            session.createdAt = timestamp;
          }
          if (!session.firstUserMessage) {
            session.firstUserMessage = excerpt(text, 200);
          }
          if (text !== session.lastUserMessage) {
            session.lastUserMessage = excerpt(text, 200);
          }
        }
      } else if (message.role === "assistant") {
        const text = contentToText(message.content);
        if (text && text !== session.lastAgentMessage) {
          session.lastAgentMessage = excerpt(text, 240);
        }
        if (message.stopReason === "stop") {
          session.taskCompleteCount += 1;
        }
      }
      break;
    }
    default:
      break;
  }
}

export async function ingestPiFile(params: {
  path: string;
  stat?: { size: number; mtime: Date };
  previousSession?: MaterializedSession;
  previousCursor?: IngestCursorRecord;
}): Promise<PiIngestResult> {
  const stat = params.stat ?? (await fs.stat(params.path));
  const previousCursor = params.previousCursor;
  const startOffset =
    previousCursor && previousCursor.lastOffset <= stat.size ? previousCursor.lastOffset : 0;
  const shouldReprocessWholeFile = params.previousSession !== undefined && startOffset === 0;

  const handle = await fs.open(params.path, "r");
  const buffer = Buffer.alloc(Math.max(0, stat.size - startOffset));
  try {
    if (buffer.length > 0) {
      await handle.read(buffer, 0, buffer.length, startOffset);
    }
  } finally {
    await handle.close();
  }

  const text = buffer.toString("utf8");
  const lastNewline = text.lastIndexOf("\n");
  const processable =
    lastNewline >= 0 ? text.slice(0, lastNewline + 1) : startOffset === 0 ? text : "";
  const nextOffset =
    lastNewline >= 0
      ? startOffset + Buffer.byteLength(processable, "utf8")
      : startOffset === 0
        ? stat.size
        : startOffset;

  const fallbackId = path.basename(params.path, path.extname(params.path)).split("_").pop() ?? "";
  const session: MaterializedSession = params.previousSession
    ? { ...params.previousSession }
    : {
        threadId: fallbackId,
        rolloutPath: params.path,
        source: "pi",
        taskCompleteCount: 0,
        tokenTotal: 0,
      };

  if (shouldReprocessWholeFile) {
    session.createdAt = undefined;
    session.conversationStartedAt = undefined;
    session.updatedAt = undefined;
    session.threadName = undefined;
    session.threadNameUpdatedAt = undefined;
    session.model = undefined;
    session.modelProvider = undefined;
    session.cwd = undefined;
    session.projectName = undefined;
    session.firstUserMessage = undefined;
    session.lastUserMessage = undefined;
    session.lastAgentMessage = undefined;
    session.taskCompleteCount = 0;
    session.tokenTotal = 0;
  }

  for (const line of processable.split(/\r?\n/)) {
    if (line.trim().length === 0) {
      continue;
    }
    try {
      const entry = JSON.parse(line) as PiEntry;
      mergeEntryIntoSession(session, entry);
    } catch {
      continue;
    }
  }

  session.rolloutPath = params.path;
  session.source = "pi";
  if (!session.projectName) {
    session.projectName = basenameSafe(session.cwd);
  }

  return {
    session: session.threadId ? session : undefined,
    cursor: {
      rolloutPath: params.path,
      lastOffset: nextOffset === 0 ? stat.size : nextOffset,
      lastSize: stat.size,
      lastMtime: stat.mtime.toISOString(),
      lastScanAt: new Date().toISOString(),
    },
  };
}
