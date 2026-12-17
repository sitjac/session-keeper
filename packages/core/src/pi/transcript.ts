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
      const text = contentText(message.content);
      const attachments = imageAttachments(message.content);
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
