import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type {
  SessionTranscript,
  SessionTranscriptAttachment,
  SessionTranscriptEntry,
  SessionTranscriptRole,
} from "@session-keeper/shared";

interface PiContentBlock {
  type?: string;
  text?: string;
  thinking?: string;
  data?: string;
  mimeType?: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
}

interface PiMessage {
  role?: string;
  content?: unknown;
  toolCallId?: string;
  toolName?: string;
  timestamp?: number;
}

interface PiEntry {
  type?: string;
  timestamp?: string;
  message?: PiMessage;
  summary?: string;
  name?: string;
}

function normalizeTranscriptText(input: unknown): string | undefined {
  if (typeof input !== "string") {
    return undefined;
  }
  const normalized = input
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u0000/g, "")
    .trim();
  return normalized.length > 0 ? normalized : undefined;
}

function contentText(content: unknown): string {
  if (typeof content === "string") {
    return normalizeTranscriptText(content) ?? "";
  }
  if (Array.isArray(content)) {
    return (
      normalizeTranscriptText(
        content
          .filter((block): block is PiContentBlock => Boolean(block) && typeof block === "object")
          .filter((block) => block.type === "text")
          .map((block) => block.text ?? "")
          .filter((value): value is string => typeof value === "string")
          .join("\n"),
      ) ?? ""
    );
  }
  return "";
}

function imageAttachments(content: unknown): SessionTranscriptAttachment[] {
  if (!Array.isArray(content)) {
    return [];
  }
  return content
    .filter((block): block is PiContentBlock => Boolean(block) && typeof block === "object")
    .filter((block) => block.type === "image" && typeof block.data === "string")
    .map((block) => {
      const data = block.data ?? "";
      if (!data) {
        return undefined;
      }
      const imageUrl = data.startsWith("data:")
        ? data
        : `data:${block.mimeType && block.mimeType.length > 0 ? block.mimeType : "image/png"};base64,${data}`;
      return {
        kind: "image" as const,
        imageUrl,
      };
    })
    .filter((attachment): attachment is SessionTranscriptAttachment => Boolean(attachment));
}

const LOCAL_IMAGE_PATH_PATTERN =
  /(?<![A-Za-z0-9._~:/-])((?:~\/|\/)[^\s"'`<>()[\]{}，。！？；：、]+?\.(?:png|jpe?g|gif|webp|bmp|svg))(?![A-Za-z0-9])/gi;

const MAX_LOCAL_IMAGE_BYTES = 20 * 1024 * 1024;

function mimeTypeForImagePath(filePath: string): string {
  const extension = path.extname(filePath).slice(1).toLowerCase();
  if (extension === "jpg" || extension === "jpeg") {
    return "image/jpeg";
  }
  if (extension === "svg") {
    return "image/svg+xml";
  }
  return `image/${extension || "png"}`;
}

function extractLocalImagePathAttachments(text: string): {
  text: string;
  attachments: SessionTranscriptAttachment[];
} {
  const attachments: SessionTranscriptAttachment[] = [];
  const pathsToRemove: string[] = [];

  for (const match of text.matchAll(LOCAL_IMAGE_PATH_PATTERN)) {
    const rawPath = match[1];
    if (!rawPath) {
      continue;
    }

    const resolvedPath = rawPath.startsWith("~/")
      ? path.join(os.homedir(), rawPath.slice(2))
      : rawPath;

    try {
      const stat = fs.statSync(resolvedPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_LOCAL_IMAGE_BYTES) {
        continue;
      }
      const data = fs.readFileSync(resolvedPath).toString("base64");
      attachments.push({
        kind: "image",
        imageUrl: `data:${mimeTypeForImagePath(resolvedPath)};base64,${data}`,
        name: path.basename(resolvedPath),
        path: resolvedPath,
      });
      pathsToRemove.push(rawPath);
    } catch {
      // The referenced file may have been cleaned up; keep the path as plain text.
    }
  }

  let cleaned = text;
  for (const rawPath of pathsToRemove) {
    cleaned = cleaned.split(rawPath).join("");
  }

  return {
    text: (normalizeTranscriptText(cleaned) ?? "").replace(/[ \t]{2,}/g, " "),
    attachments,
  };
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

function entryId(index: number, fallback: string): string {
  return `${String(index).padStart(6, "0")}-${fallback}`;
}

export function parsePiTranscript(raw: string): SessionTranscript {
  const items: SessionTranscriptEntry[] = [];

  const push = (entry: Omit<SessionTranscriptEntry, "id">): void => {
    items.push({
      id: entryId(items.length + 1, entry.callId ?? entry.kind),
      ...entry,
    });
  };

  for (const line of raw.split(/\r?\n/)) {
    if (line.trim().length === 0) {
      continue;
    }

    let entry: PiEntry;
    try {
      entry = JSON.parse(line) as PiEntry;
    } catch {
      continue;
    }

    if (entry.type !== "message" || !entry.message) {
      continue;
    }

    const timestamp = entryTimestamp(entry);
    const message = entry.message;

    if (message.role === "user") {
      const extracted = extractLocalImagePathAttachments(contentText(message.content));
      const text = extracted.text;
      const attachments = [...imageAttachments(message.content), ...extracted.attachments];
      if (text || attachments.length > 0) {
        push({
          timestamp,
          role: "user",
          kind: "message",
          content: text,
          ...(attachments.length > 0 ? { attachments } : {}),
        });
      }
      continue;
    }

    if (message.role === "toolResult") {
      const text = contentText(message.content);
      if (text) {
        push({
          timestamp,
          role: "tool",
          kind: "tool_output",
          callId: message.toolCallId,
          name: message.toolName,
          content: text,
        });
      }
      continue;
    }

    if (message.role === "assistant") {
      const blocks = Array.isArray(message.content)
        ? message.content.filter(
            (block): block is PiContentBlock => Boolean(block) && typeof block === "object",
          )
        : [];

      if (typeof message.content === "string") {
        const text = normalizeTranscriptText(message.content);
        if (text) {
          push({
            timestamp,
            role: "assistant",
            kind: "message",
            content: text,
          });
        }
        continue;
      }

      for (const block of blocks) {
        if (block.type === "thinking") {
          const thinking = normalizeTranscriptText(block.thinking);
          if (thinking) {
            push({
              timestamp,
              role: "assistant",
              kind: "reasoning",
              content: thinking,
              hidden: true,
              hiddenReason: "reasoning",
            });
          }
          continue;
        }

        if (block.type === "toolCall") {
          const input =
            normalizeTranscriptText(JSON.stringify(block.arguments ?? {}, null, 2)) ?? "";
          push({
            timestamp,
            role: "tool",
            kind: "tool_call",
            name: block.name ?? "tool",
            callId: block.id ?? "",
            content: input,
          });
          continue;
        }

        if (block.type === "text") {
          const text = normalizeTranscriptText(block.text);
          if (text) {
            push({
              timestamp,
              role: "assistant",
              kind: "message",
              content: text,
            });
          }
        }
      }
    }
  }

  const roleCount = (role: SessionTranscriptRole) => items.filter((i) => i.role === role).length;
  return {
    items,
    counts: {
      total: items.length,
      visible: items.filter((item) => !item.hidden).length,
      hidden: items.filter((item) => item.hidden).length,
      tools: roleCount("tool"),
    },
  };
}
