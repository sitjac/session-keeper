import type { SessionTranscriptEntry } from "../../types.js";

export interface UserPromptItem {
  id: string;
  content: string;
  attachmentNames: string[];
  hasAttachments: boolean;
  previewText: string;
  timestamp?: string;
}

function basenameFromPath(value?: string): string | undefined {
  if (!value) {
    return undefined;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  return trimmed.split(/[\\/]/).filter(Boolean).pop();
}

export function cleanPromptPreview(content: string): string {
  return content
    .replace(/\[Image #\d+\]/g, " ")
    .replace(/\[Image: source: [^\]]+\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildUserPromptItems(entries: SessionTranscriptEntry[]): UserPromptItem[] {
  const items: UserPromptItem[] = [];
  const seenIds = new Set<string>();

  for (const entry of entries) {
    if (entry.role !== "user" || entry.kind !== "message" || seenIds.has(entry.id)) {
      continue;
    }

    seenIds.add(entry.id);
    const content = cleanPromptPreview(entry.content);
    const attachmentNames = (entry.attachments ?? [])
      .map((attachment) => {
        const name = attachment.name?.trim();
        if (name) {
          return name;
        }
        return basenameFromPath(attachment.path) ?? "";
      })
      .filter((name): name is string => Boolean(name));

    items.push({
      id: entry.id,
      content,
      attachmentNames,
      hasAttachments: Boolean(entry.attachments?.length),
      previewText: content || attachmentNames.join(", "),
      timestamp: entry.timestamp,
    });
  }

  return items;
}

export function filterUserPromptItems(items: UserPromptItem[], query: string): UserPromptItem[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return items;
  }

  return items.filter((item) => {
    if (item.content.toLowerCase().includes(normalizedQuery)) {
      return true;
    }
    return item.attachmentNames.some((name) => name.toLowerCase().includes(normalizedQuery));
  });
}

export function resolveActivePromptId(
  positions: Array<{ id: string; top: number }>,
  viewportTop: number,
  thresholdOffset = 96,
): string | undefined {
  const first = positions[0];
  if (!first) {
    return undefined;
  }

  let activeId = first.id;
  const threshold = viewportTop + thresholdOffset;

  for (const position of positions) {
    if (position.top <= threshold) {
      activeId = position.id;
    } else {
      break;
    }
  }

  return activeId;
}

export function cyclePromptId(
  ids: string[],
  activeId: string | null | undefined,
  direction: "next" | "prev",
): string | undefined {
  if (ids.length === 0) {
    return undefined;
  }

  const currentIndex = activeId ? ids.indexOf(activeId) : -1;
  if (currentIndex === -1) {
    return direction === "next" ? ids[0] : ids[ids.length - 1];
  }

  const delta = direction === "next" ? 1 : -1;
  const nextIndex = (currentIndex + delta + ids.length) % ids.length;
  return ids[nextIndex];
}
