import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  appendPiSessionName,
  decodePiProjectDir,
  discoverPiSessionFiles,
  ingestPiFile,
  parsePiTranscript,
} from "@session-keeper/core";
import { describe, expect, it } from "vitest";

async function tempPiHome(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "csm-pi-"));
}

describe("decodePiProjectDir", () => {
  it("decodes an encoded cwd back to an absolute path", () => {
    expect(decodePiProjectDir("--home-ecarx-Code-sitjac-project--")).toBe(
      "/home/ecarx/Code/sitjac/project",
    );
  });

  it("handles the root directory", () => {
    expect(decodePiProjectDir("----")).toBe("/");
  });
});

describe("discoverPiSessionFiles", () => {
  it("finds session jsonl files and reads id and cwd from the header", async () => {
    const piHome = await tempPiHome();
    const projectDir = path.join(piHome, "sessions", "--home-ecarx-Work-foo--");
    await fs.mkdir(projectDir, { recursive: true });
    await fs.writeFile(
      path.join(projectDir, "2026-12-17T09-49-21-108Z_sess-123.jsonl"),
      `${JSON.stringify({
        type: "session",
        version: 3,
        id: "sess-123",
        timestamp: "2026-12-17T09:49:21.108Z",
        cwd: "/home/ecarx/Work/foo",
      })}\n`,
    );

    const files = await discoverPiSessionFiles(piHome);
    expect(files).toHaveLength(1);
    expect(files[0].sessionId).toBe("sess-123");
    expect(files[0].cwd).toBe("/home/ecarx/Work/foo");
  });

  it("falls back to the file name and encoded directory when header fields are absent", async () => {
    const piHome = await tempPiHome();
    const projectDir = path.join(piHome, "sessions", "--tmp-proj--");
    await fs.mkdir(projectDir, { recursive: true });
    await fs.writeFile(
      path.join(projectDir, "2026-12-17T09-49-21-108Z_fallback-id.jsonl"),
      `${JSON.stringify({ type: "session", version: 3 })}\n`,
    );

    const files = await discoverPiSessionFiles(piHome);
    expect(files).toHaveLength(1);
    expect(files[0].sessionId).toBe("fallback-id");
    expect(files[0].cwd).toBe("/tmp/proj");
  });
});

describe("ingestPiFile", () => {
  it("extracts session metadata from a Pi jsonl", async () => {
    const piHome = await tempPiHome();
    const projectDir = path.join(piHome, "sessions", "--tmp-proj--");
    await fs.mkdir(projectDir, { recursive: true });
    const filePath = path.join(projectDir, "2026-12-17T09-49-21-108Z_pi-sess-1.jsonl");
    await fs.writeFile(
      filePath,
      [
        JSON.stringify({
          type: "session",
          version: 3,
          id: "pi-sess-1",
          timestamp: "2026-12-17T09:49:21.108Z",
          cwd: "/tmp/proj",
        }),
        JSON.stringify({
          type: "model_change",
          id: "m1",
          parentId: null,
          timestamp: "2026-12-17T09:49:21.249Z",
          provider: "custom",
          modelId: "pi-model",
        }),
        JSON.stringify({
          type: "message",
          id: "u1",
          parentId: "m1",
          timestamp: "2026-12-17T09:49:37.865Z",
          message: {
            role: "user",
            content: [{ type: "text", text: "你好，帮我看看" }],
          },
        }),
        JSON.stringify({
          type: "session_info",
          id: "s1",
          parentId: "u1",
          timestamp: "2026-12-17T09:49:38.000Z",
          name: "看看项目",
        }),
        JSON.stringify({
          type: "message",
          id: "a1",
          parentId: "s1",
          timestamp: "2026-12-17T09:49:40.000Z",
          message: {
            role: "assistant",
            content: [{ type: "text", text: "好的，我来看看" }],
            provider: "custom",
            model: "pi-model",
            stopReason: "stop",
            usage: { totalTokens: 123 },
          },
        }),
      ].join("\n") + "\n",
    );

    const result = await ingestPiFile({ path: filePath });
    expect(result.session).toBeDefined();
    expect(result.session?.threadId).toBe("pi-sess-1");
    expect(result.session?.source).toBe("pi");
    expect(result.session?.createdAt).toBe("2026-12-17T09:49:21.108Z");
    expect(result.session?.conversationStartedAt).toBe("2026-12-17T09:49:37.865Z");
    expect(result.session?.cwd).toBe("/tmp/proj");
    expect(result.session?.projectName).toBe("proj");
    expect(result.session?.threadName).toBe("看看项目");
    expect(result.session?.model).toBe("pi-model");
    expect(result.session?.modelProvider).toBe("custom");
    expect(result.session?.firstUserMessage).toBe("你好，帮我看看");
    expect(result.session?.lastAgentMessage).toBe("好的，我来看看");
    expect(result.session?.tokenTotal).toBe(123);
    expect(result.session?.taskCompleteCount).toBe(1);
  });
});

describe("parsePiTranscript", () => {
  it("maps Pi messages, tool calls, and tool results to transcript entries", () => {
    const raw =
      [
        JSON.stringify({
          type: "session",
          version: 3,
          id: "pi-1",
          timestamp: "2026-12-17T09:49:21.108Z",
          cwd: "/tmp/proj",
        }),
        JSON.stringify({
          type: "message",
          id: "u1",
          parentId: null,
          timestamp: "2026-12-17T09:49:37.865Z",
          message: { role: "user", content: [{ type: "text", text: "第一问" }] },
        }),
        JSON.stringify({
          type: "message",
          id: "a1",
          parentId: "u1",
          timestamp: "2026-12-17T09:49:40.000Z",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "先想想" },
              { type: "toolCall", id: "call_1", name: "bash", arguments: { command: "ls" } },
              { type: "text", text: "执行完了" },
            ],
          },
        }),
        JSON.stringify({
          type: "message",
          id: "t1",
          parentId: "a1",
          timestamp: "2026-12-17T09:49:41.000Z",
          message: {
            role: "toolResult",
            toolCallId: "call_1",
            toolName: "bash",
            content: [{ type: "text", text: "README.md" }],
          },
        }),
      ].join("\n") + "\n";

    const transcript = parsePiTranscript(raw);
    expect(transcript.items.some((i) => i.role === "user" && i.content === "第一问")).toBe(true);
    expect(transcript.items.some((i) => i.role === "assistant" && i.content === "执行完了")).toBe(
      true,
    );
    expect(
      transcript.items.some(
        (i) => i.kind === "tool_call" && i.name === "bash" && i.content.includes("ls"),
      ),
    ).toBe(true);
    expect(
      transcript.items.some((i) => i.kind === "tool_output" && i.content.includes("README.md")),
    ).toBe(true);
    expect(
      transcript.items.some((i) => i.kind === "reasoning" && i.hidden && i.content === "先想想"),
    ).toBe(true);
  });

  it("converts Pi image blocks into data URLs", () => {
    const payload =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFioAAAAASUVORK5CYII=";
    const raw =
      [
        JSON.stringify({
          type: "message",
          id: "u1",
          parentId: null,
          timestamp: "2026-12-17T09:49:37.865Z",
          message: {
            role: "user",
            content: [
              { type: "text", text: "看这张图" },
              { type: "image", data: payload, mimeType: "image/png" },
            ],
          },
        }),
      ].join("\n") + "\n";

    const transcript = parsePiTranscript(raw);
    const userEntry = transcript.items.find((i) => i.role === "user");
    expect(userEntry?.attachments).toHaveLength(1);
    expect(userEntry?.attachments?.[0].imageUrl).toBe(`data:image/png;base64,${payload}`);
  });

  it("loads local image paths written into Pi user message text", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "csm-pi-image-"));
    const imagePath = path.join(dir, "pi-clipboard-sample.png");
    const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
      "base64",
    );
    await fs.writeFile(imagePath, Buffer.from(payload, "base64"));
    const raw =
      [
        JSON.stringify({
          type: "message",
          id: "u1",
          parentId: null,
          timestamp: "2026-12-17T09:49:37.865Z",
          message: {
            role: "user",
            content: [{ type: "text", text: `${imagePath} 还是不行，需要重启？` }],
          },
        }),
      ].join("\n") + "\n";

    const transcript = parsePiTranscript(raw);
    const userEntry = transcript.items.find((i) => i.role === "user");
    expect(userEntry?.content).toBe("还是不行，需要重启？");
    expect(userEntry?.attachments).toHaveLength(1);
    expect(userEntry?.attachments?.[0]).toMatchObject({
      kind: "image",
      name: "pi-clipboard-sample.png",
      path: imagePath,
      imageUrl: `data:image/png;base64,${payload}`,
    });
  });

  it("loads image paths embedded directly between Chinese text", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "csm-pi-inline-image-"));
    const imagePath = path.join(dir, "pi-clipboard-inline.png");
    const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
      "base64",
    );
    await fs.writeFile(imagePath, Buffer.from(payload, "base64"));
    const raw =
      [
        JSON.stringify({
          type: "message",
          id: "u1",
          parentId: null,
          timestamp: "2026-12-17T09:49:37.865Z",
          message: {
            role: "user",
            content: [{ type: "text", text: `现在${imagePath}这个图片中有几个问题` }],
          },
        }),
      ].join("\n") + "\n";

    const transcript = parsePiTranscript(raw);
    const userEntry = transcript.items.find((i) => i.role === "user");
    expect(userEntry?.content).toBe("现在这个图片中有几个问题");
    expect(userEntry?.attachments).toHaveLength(1);
    expect(userEntry?.attachments?.[0].imageUrl).toBe(`data:image/png;base64,${payload}`);
  });
});

describe("pi writeback", () => {
  it("appends a session_info entry that overrides the displayed name", async () => {
    const piHome = await tempPiHome();
    const projectDir = path.join(piHome, "sessions", "--tmp-proj--");
    await fs.mkdir(projectDir, { recursive: true });
    const filePath = path.join(projectDir, "2026-12-17T09-49-21-108Z_pi-2.jsonl");
    await fs.writeFile(
      filePath,
      `${JSON.stringify({
        type: "session",
        version: 3,
        id: "pi-2",
        timestamp: "2026-12-17T09:49:21.108Z",
        cwd: "/tmp/proj",
      })}\n`,
    );

    await appendPiSessionName({ filePath, name: "新名字\n第二行" });
    const raw = await fs.readFile(filePath, "utf8");
    const lines = raw
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const appended = lines.at(-1);
    expect(appended?.type).toBe("session_info");
    expect(appended?.name).toBe("新名字 第二行");
    expect(appended?.parentId).toBeNull();

    const result = await ingestPiFile({ path: filePath });
    expect(result.session?.threadName).toBe("新名字 第二行");
  });
});
