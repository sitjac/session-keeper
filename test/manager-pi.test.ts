import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SessionKeeper } from "@session-keeper/core";
import { describe, expect, it } from "vitest";

import { createTempWorkspace, writePiSessionFixture } from "./helpers.js";

describe("pi session management", () => {
  it("scans, lists, renames, and deletes Pi sessions alongside Codex and Claude", async () => {
    const workspace = await createTempWorkspace();
    const piHome = await fs.mkdtemp(path.join(os.tmpdir(), "csm-pi-home-"));

    const piFile = await writePiSessionFixture({
      piHome,
      cwd: "/home/ecarx/Work/demo",
      sessionId: "pi-sess-1",
      userMessage: "帮我看看这个项目",
      assistantMessage: "好的，这就看",
      sessionName: "看看项目",
      model: "pi-model",
    });

    const manager = await SessionKeeper.create({
      cwd: workspace.root,
      overrides: {
        general: {
          codexHome: workspace.codexHome,
          claudeHome: path.join(workspace.root, ".claude-test"),
          piHome,
          stateDir: workspace.stateDir,
        },
      },
      operator: "test",
    });

    const sessions = await manager.listSessions();
    const piSession = sessions.find((s) => s.threadId === "pi-sess-1");
    expect(piSession).toBeDefined();
    expect(piSession?.source).toBe("pi");
    expect(piSession?.officialName).toBe("看看项目");
    expect(piSession?.workspaceLabel).toBe("demo");
    expect(piSession?.model).toBe("pi-model");
    expect(piSession?.createdAt).toBe("2026-12-17T09:49:37.865Z");

    const detail = await manager.getSessionDetail("pi-sess-1", {
      includeTranscript: true,
    });
    expect(detail?.source).toBe("pi");
    expect(detail?.transcript?.items.some((i) => i.role === "user")).toBe(true);

    const rename = await manager.rename("pi-sess-1", "重命名后的会话");
    expect(rename.written).toBe(true);

    const renamed = await manager.getSessionDetail("pi-sess-1");
    expect(renamed?.officialName).toBe("重命名后的会话");
    expect(renamed?.createdAt).toBe("2026-12-17T09:49:37.865Z");

    const raw = await fs.readFile(piFile, "utf8");
    expect(raw).toContain('"name":"重命名后的会话"');

    const del = await manager.deleteSession("pi-sess-1");
    expect(del.deleted).toBe(true);
    await expect(fs.access(piFile)).rejects.toThrow();

    await manager.close();
  });

  it("filters sessions by source", async () => {
    const workspace = await createTempWorkspace();
    const piHome = await fs.mkdtemp(path.join(os.tmpdir(), "csm-pi-home-"));

    await writePiSessionFixture({
      piHome,
      cwd: "/home/ecarx/Work/demo",
      sessionId: "pi-sess-2",
      userMessage: "hi",
      assistantMessage: "hello",
    });

    const manager = await SessionKeeper.create({
      cwd: workspace.root,
      overrides: {
        general: {
          codexHome: workspace.codexHome,
          claudeHome: path.join(workspace.root, ".claude-test"),
          piHome,
          stateDir: workspace.stateDir,
        },
      },
      operator: "test",
    });

    const piOnly = await manager.listSessions({ source: "pi" });
    expect(piOnly.every((s) => s.source === "pi")).toBe(true);
    expect(piOnly.some((s) => s.threadId === "pi-sess-2")).toBe(true);

    await manager.close();
  });
});
