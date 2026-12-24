import { describe, expect, test } from "vitest";

import {
  buildUserPromptItems,
  cyclePromptId,
  filterUserPromptItems,
  resolveActivePromptId,
} from "../packages/web/src/features/transcript/prompt-minimap-utils.js";

describe("prompt minimap utils", () => {
  test("builds ordered user prompt cards and ignores non-user entries", () => {
    const items = buildUserPromptItems([
      {
        id: "000001-message",
        role: "assistant",
        kind: "message",
        content: "assistant reply",
      },
      {
        id: "000002-message",
        role: "user",
        kind: "message",
        content: "  解释 [Image #1] 这个图\n里的问题  ",
        timestamp: "2026-04-02T10:00:00.000Z",
        attachments: [
          {
            kind: "image",
            imageUrl: "data:image/png;base64,abc",
            name: "Image #1",
          },
        ],
      },
      {
        id: "000003-tool",
        role: "tool",
        kind: "tool_call",
        content: "rg --files",
      },
      {
        id: "000004-message",
        role: "user",
        kind: "message",
        content: "",
        attachments: [
          {
            kind: "image",
            imageUrl: "data:image/png;base64,def",
            path: "/tmp/codex-clipboard-shot.png",
          },
        ],
      },
    ]);

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      id: "000002-message",
      content: "解释 这个图 里的问题",
      previewText: "解释 这个图 里的问题",
      hasAttachments: true,
      attachmentNames: ["Image #1"],
    });
    expect(items[1]).toMatchObject({
      id: "000004-message",
      content: "",
      previewText: "codex-clipboard-shot.png",
      hasAttachments: true,
      attachmentNames: ["codex-clipboard-shot.png"],
    });
  });

  test("filters prompt cards by content and attachment names", () => {
    const items = buildUserPromptItems([
      {
        id: "1-message",
        role: "user",
        kind: "message",
        content: "Fix the GazeClusterAnalyzer bug",
      },
      {
        id: "2-message",
        role: "user",
        kind: "message",
        content: "",
        attachments: [
          {
            kind: "image",
            imageUrl: "data:image/png;base64,abc",
            name: "windshield.png",
          },
        ],
      },
    ]);

    expect(filterUserPromptItems(items, "gazecluster").map((item) => item.id)).toEqual([
      "1-message",
    ]);
    expect(filterUserPromptItems(items, "WINDSHIELD").map((item) => item.id)).toEqual([
      "2-message",
    ]);
    expect(filterUserPromptItems(items, "   ")).toHaveLength(2);
  });

  test("resolves the active prompt from viewport positions", () => {
    const positions = [
      { id: "first", top: -300 },
      { id: "second", top: 80 },
      { id: "third", top: 420 },
    ];

    expect(resolveActivePromptId(positions, 0)).toBe("second");
    expect(resolveActivePromptId(positions, 0, 20)).toBe("first");
    expect(resolveActivePromptId(positions, 400)).toBe("third");
    expect(resolveActivePromptId([], 0)).toBeUndefined();
  });

  test("cycles prompt ids for keyboard navigation", () => {
    expect(cyclePromptId(["a", "b", "c"], null, "next")).toBe("a");
    expect(cyclePromptId(["a", "b", "c"], null, "prev")).toBe("c");
    expect(cyclePromptId(["a", "b", "c"], "b", "next")).toBe("c");
    expect(cyclePromptId(["a", "b", "c"], "c", "next")).toBe("a");
    expect(cyclePromptId(["a", "b", "c"], "a", "prev")).toBe("c");
    expect(cyclePromptId([], "a", "next")).toBeUndefined();
  });
});
