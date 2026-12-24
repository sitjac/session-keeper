import { describe, expect, test } from "vitest";

import {
  collapseAllWorkspaceIds,
  formatDayGroupLabel,
  getWorkspaceBulkActionState,
  groupSessionsByDay,
  groupSessionsByWorkspace,
  pruneCollapsedWorkspaceIds,
  UNKNOWN_DAY_KEY,
} from "../packages/web/src/features/sessions/session-list-pane-utils.js";

describe("session-list-pane-utils", () => {
  test("groups sessions by workspace and keeps newest workspace first", () => {
    const groups = groupSessionsByWorkspace([
      {
        threadId: "thread-b-1",
        workspaceId: "workspace-b",
        workspaceLabel: "Workspace B",
        updatedAt: "2026-06-08T10:00:00.000Z",
        dirty: false,
        taskCompleteCount: 0,
      },
      {
        threadId: "thread-a-1",
        workspaceId: "workspace-a",
        workspaceLabel: "Workspace A",
        updatedAt: "2026-06-08T11:00:00.000Z",
        dirty: false,
        taskCompleteCount: 0,
      },
      {
        threadId: "thread-a-2",
        workspaceId: "workspace-a",
        workspaceLabel: "Workspace A",
        updatedAt: "2026-06-08T09:00:00.000Z",
        dirty: false,
        taskCompleteCount: 0,
      },
    ]);

    expect(groups.map((group) => group.workspaceId)).toEqual(["workspace-a", "workspace-b"]);
    expect(groups[0]?.sessions.map((session) => session.threadId)).toEqual([
      "thread-a-1",
      "thread-a-2",
    ]);
  });

  test("prunes collapsed workspace ids that are no longer present", () => {
    const collapsedWorkspaceIds = new Set(["workspace-a", "workspace-z"]);
    const next = pruneCollapsedWorkspaceIds(["workspace-a", "workspace-b"], collapsedWorkspaceIds);

    expect([...next]).toEqual(["workspace-a"]);
  });

  test("returns the same collapsed set when all ids are still visible", () => {
    const collapsedWorkspaceIds = new Set(["workspace-a"]);
    const next = pruneCollapsedWorkspaceIds(["workspace-a", "workspace-b"], collapsedWorkspaceIds);

    expect(next).toBe(collapsedWorkspaceIds);
  });

  test("computes bulk collapse and expand availability", () => {
    const workspaceIds = ["workspace-a", "workspace-b"];

    expect(getWorkspaceBulkActionState(workspaceIds, new Set())).toEqual({
      canCollapseAll: true,
      canExpandAll: false,
    });
    expect(
      getWorkspaceBulkActionState(workspaceIds, collapseAllWorkspaceIds(workspaceIds)),
    ).toEqual({
      canCollapseAll: false,
      canExpandAll: true,
    });
  });

  test("groups sessions by local day with newest day and session first", () => {
    const groups = groupSessionsByDay([
      {
        threadId: "day-1-early",
        workspaceId: "workspace-a",
        workspaceLabel: "Workspace A",
        createdAt: new Date(2026, 5, 7, 9, 0).toISOString(),
        dirty: false,
        taskCompleteCount: 0,
      },
      {
        threadId: "day-2-late",
        workspaceId: "workspace-b",
        workspaceLabel: "Workspace B",
        createdAt: new Date(2026, 5, 8, 18, 0).toISOString(),
        dirty: false,
        taskCompleteCount: 0,
      },
      {
        threadId: "day-1-late",
        workspaceId: "workspace-a",
        workspaceLabel: "Workspace A",
        createdAt: new Date(2026, 5, 7, 20, 0).toISOString(),
        dirty: false,
        taskCompleteCount: 0,
      },
      {
        threadId: "day-2-early",
        workspaceId: "workspace-a",
        workspaceLabel: "Workspace A",
        createdAt: new Date(2026, 5, 8, 8, 0).toISOString(),
        dirty: false,
        taskCompleteCount: 0,
      },
    ]);

    expect(groups.map((group) => group.dayKey)).toEqual(["2026-06-08", "2026-06-07"]);
    expect(groups[0]?.sessions.map((session) => session.threadId)).toEqual([
      "day-2-late",
      "day-2-early",
    ]);
    expect(groups[1]?.sessions.map((session) => session.threadId)).toEqual([
      "day-1-late",
      "day-1-early",
    ]);
  });

  test("puts sessions with missing or invalid timestamps into an unknown day group last", () => {
    const groups = groupSessionsByDay([
      {
        threadId: "missing",
        workspaceId: "workspace-a",
        workspaceLabel: "Workspace A",
        dirty: false,
        taskCompleteCount: 0,
      },
      {
        threadId: "invalid",
        workspaceId: "workspace-a",
        workspaceLabel: "Workspace A",
        createdAt: "not-a-date",
        dirty: false,
        taskCompleteCount: 0,
      },
      {
        threadId: "known",
        workspaceId: "workspace-a",
        workspaceLabel: "Workspace A",
        createdAt: new Date(2026, 5, 8, 10, 0).toISOString(),
        dirty: false,
        taskCompleteCount: 0,
      },
    ]);

    expect(groups.map((group) => group.dayKey)).toEqual(["2026-06-08", UNKNOWN_DAY_KEY]);
    expect(groups[1]?.sessions.map((session) => session.threadId)).toEqual(["missing", "invalid"]);
  });

  test("uses creation time instead of updated time for day grouping", () => {
    const groups = groupSessionsByDay([
      {
        threadId: "created-yesterday-updated-today",
        workspaceId: "workspace-a",
        workspaceLabel: "Workspace A",
        createdAt: new Date(2026, 5, 7, 22, 0).toISOString(),
        updatedAt: new Date(2026, 5, 8, 9, 0).toISOString(),
        dirty: false,
        taskCompleteCount: 0,
      },
      {
        threadId: "created-today",
        workspaceId: "workspace-a",
        workspaceLabel: "Workspace A",
        createdAt: new Date(2026, 5, 8, 8, 0).toISOString(),
        updatedAt: new Date(2026, 5, 8, 9, 0).toISOString(),
        dirty: false,
        taskCompleteCount: 0,
      },
    ]);

    expect(groups.map((group) => group.dayKey)).toEqual(["2026-06-08", "2026-06-07"]);
    expect(groups[1]?.sessions.map((session) => session.threadId)).toEqual([
      "created-yesterday-updated-today",
    ]);
  });

  test("formats day labels as today, yesterday, and localized date", () => {
    const now = new Date(2026, 5, 8, 12, 0);

    expect(formatDayGroupLabel("2026-06-08", "en-US", now)).toBe("Today");
    expect(formatDayGroupLabel("2026-06-08", "zh-CN", now)).toBe("今天");
    expect(formatDayGroupLabel("2026-06-07", "en-US", now)).toBe("Yesterday");
    expect(formatDayGroupLabel("2026-06-07", "zh-CN", now)).toBe("昨天");
    expect(formatDayGroupLabel(UNKNOWN_DAY_KEY, "zh-CN", now)).toBe("未知日期");
    expect(formatDayGroupLabel("2026-05-30", "zh-CN", now)).toContain("2026");
  });
});
