import type { UiLanguage } from "../../i18n.js";
import { t } from "../../i18n.js";
import type { SessionSummary } from "../../types.js";

export type SessionGroupingMode = "workspace" | "day";

export type DaySessionGroup = {
  dayKey: string;
  sessions: SessionSummary[];
};

export const UNKNOWN_DAY_KEY = "unknown";

function padTwoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${padTwoDigits(date.getMonth() + 1)}-${padTwoDigits(date.getDate())}`;
}

export function sessionDayKey(createdAt: string | undefined): string {
  if (!createdAt) {
    return UNKNOWN_DAY_KEY;
  }
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? UNKNOWN_DAY_KEY : localDayKey(date);
}

function sessionTimestamp(session: SessionSummary): number {
  if (!session.createdAt) {
    return Number.NEGATIVE_INFINITY;
  }
  const timestamp = Date.parse(session.createdAt);
  return Number.isNaN(timestamp) ? Number.NEGATIVE_INFINITY : timestamp;
}

export type WorkspaceSessionGroup = {
  workspaceId: string;
  workspaceLabel: string;
  sessions: SessionSummary[];
};

export function groupSessionsByWorkspace(sessions: SessionSummary[]): WorkspaceSessionGroup[] {
  const groups = new Map<string, WorkspaceSessionGroup>();
  for (const session of sessions) {
    const existing = groups.get(session.workspaceId);
    if (existing) {
      existing.sessions.push(session);
      continue;
    }
    groups.set(session.workspaceId, {
      workspaceId: session.workspaceId,
      workspaceLabel: session.workspaceLabel,
      sessions: [session],
    });
  }

  return [...groups.values()].sort((left, right) => {
    const leftLatest = left.sessions[0]?.updatedAt ?? "";
    const rightLatest = right.sessions[0]?.updatedAt ?? "";
    return rightLatest.localeCompare(leftLatest);
  });
}

export function collapseAllWorkspaceIds(workspaceIds: readonly string[]): Set<string> {
  return new Set(workspaceIds);
}

export function pruneCollapsedWorkspaceIds(
  workspaceIds: readonly string[],
  collapsedWorkspaceIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const validWorkspaceIds = new Set(workspaceIds);
  for (const workspaceId of collapsedWorkspaceIds) {
    if (!validWorkspaceIds.has(workspaceId)) {
      return new Set(
        [...collapsedWorkspaceIds].filter((candidateWorkspaceId) =>
          validWorkspaceIds.has(candidateWorkspaceId),
        ),
      );
    }
  }
  return collapsedWorkspaceIds;
}

export function getWorkspaceBulkActionState(
  workspaceIds: readonly string[],
  collapsedWorkspaceIds: ReadonlySet<string>,
): {
  canCollapseAll: boolean;
  canExpandAll: boolean;
} {
  const collapsedCount = workspaceIds.filter((workspaceId) =>
    collapsedWorkspaceIds.has(workspaceId),
  ).length;
  return {
    canCollapseAll: workspaceIds.length > 0 && collapsedCount < workspaceIds.length,
    canExpandAll: collapsedCount > 0,
  };
}

export function groupSessionsByDay(sessions: SessionSummary[]): DaySessionGroup[] {
  const groups = new Map<string, SessionSummary[]>();
  for (const session of sessions) {
    const dayKey = sessionDayKey(session.createdAt);
    const existing = groups.get(dayKey);
    if (existing) {
      existing.push(session);
      continue;
    }
    groups.set(dayKey, [session]);
  }

  return [...groups.entries()]
    .map(([dayKey, daySessions]) => ({
      dayKey,
      sessions: [...daySessions].sort(
        (left, right) => sessionTimestamp(right) - sessionTimestamp(left),
      ),
    }))
    .sort((left, right) => {
      if (left.dayKey === UNKNOWN_DAY_KEY) {
        return 1;
      }
      if (right.dayKey === UNKNOWN_DAY_KEY) {
        return -1;
      }
      return right.dayKey.localeCompare(left.dayKey);
    });
}

export function formatDayGroupLabel(
  dayKey: string,
  language: UiLanguage,
  now: Date = new Date(),
): string {
  if (dayKey === UNKNOWN_DAY_KEY) {
    return t(language, "unknownDate");
  }

  const todayKey = localDayKey(now);
  if (dayKey === todayKey) {
    return t(language, "today");
  }

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey === localDayKey(yesterday)) {
    return t(language, "yesterday");
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) {
    return dayKey;
  }
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) {
    return dayKey;
  }
  return date.toLocaleDateString(language, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}
