import * as React from "react";

import { sessionListTitle } from "../../browser-utils.js";
import type { UiLanguage } from "../../i18n.js";
import { t } from "../../i18n.js";
import type { SessionSearchMatch, SessionSummary } from "../../types.js";
import { addAppTransitionType } from "../../view-transitions.js";
import type { SessionGroupingMode } from "./session-list-pane-utils.js";
import {
  collapseAllWorkspaceIds,
  formatDayGroupLabel,
  getWorkspaceBulkActionState,
  groupSessionsByDay,
  groupSessionsByWorkspace,
  pruneCollapsedWorkspaceIds,
  sessionDayKey,
} from "./session-list-pane-utils.js";

const SESSION_CONTEXT_MENU_WIDTH = 220;
const SESSION_CONTEXT_MENU_HEIGHT = 104;
const SESSION_CONTEXT_MENU_MARGIN = 12;
const GROUPING_MODE_STORAGE_KEY = "session-keeper.grouping-mode";

function renderSnippet(match: SessionSearchMatch): React.ReactNode {
  if (match.ranges.length === 0) {
    return match.snippet;
  }
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  match.ranges.forEach((range, index) => {
    if (range.start > cursor) {
      nodes.push(match.snippet.slice(cursor, range.start));
    }
    nodes.push(<mark key={`m-${index}`}>{match.snippet.slice(range.start, range.end)}</mark>);
    cursor = range.end;
  });
  if (cursor < match.snippet.length) {
    nodes.push(match.snippet.slice(cursor));
  }
  return nodes;
}

export function SessionListPane(props: {
  sessions: SessionSummary[];
  search: string;
  selectedId?: string;
  sessionPaneCollapsed: boolean;
  loadingSessions: boolean;
  error: string | null;
  uiLanguage: UiLanguage;
  onSearchChange: (value: string) => void;
  onRefresh: () => void;
  onToggleSessionPane: () => void;
  onSelectSession: (threadId: string, targetEntryId?: string) => void;
  onCopySessionId: (threadId: string) => void | Promise<void>;
  onDeleteSession: (threadId: string) => boolean | Promise<boolean>;
}) {
  const [contextMenu, setContextMenu] = React.useState<{
    threadId: string;
    x: number;
    y: number;
  } | null>(null);
  const [searchDraft, setSearchDraft] = React.useState(props.search);
  const [groupingMode, setGroupingMode] = React.useState<SessionGroupingMode>(() => {
    if (typeof window === "undefined") {
      return "workspace";
    }
    try {
      return window.localStorage.getItem(GROUPING_MODE_STORAGE_KEY) === "day" ? "day" : "workspace";
    } catch {
      return "workspace";
    }
  });
  const [groupingMenuOpen, setGroupingMenuOpen] = React.useState(false);
  const [collapsedGroupIdsByMode, setCollapsedGroupIdsByMode] = React.useState<
    Record<SessionGroupingMode, Set<string>>
  >(() => ({
    workspace: new Set(),
    day: new Set(),
  }));
  const contextMenuRef = React.useRef<HTMLDivElement | null>(null);
  const contextMenuActionRef = React.useRef<HTMLButtonElement | null>(null);
  const groupingMenuRef = React.useRef<HTMLDivElement | null>(null);
  const groupingMenuTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const searchCommitTimerRef = React.useRef<number | null>(null);
  const searchComposingRef = React.useRef(false);
  const tt = React.useCallback(
    (key: Parameters<typeof t>[1]) => t(props.uiLanguage, key),
    [props.uiLanguage],
  );
  const sessionGroups = React.useMemo(
    () =>
      groupingMode === "workspace"
        ? groupSessionsByWorkspace(props.sessions).map((workspace) => ({
            groupId: workspace.workspaceId,
            groupLabel: workspace.workspaceLabel,
            sessions: workspace.sessions,
          }))
        : groupSessionsByDay(props.sessions).map((day) => ({
            groupId: day.dayKey,
            groupLabel: formatDayGroupLabel(day.dayKey, props.uiLanguage),
            sessions: day.sessions,
          })),
    [groupingMode, props.sessions, props.uiLanguage],
  );
  const groupIds = React.useMemo(
    () => sessionGroups.map((group) => group.groupId),
    [sessionGroups],
  );
  const collapsedGroupIds = collapsedGroupIdsByMode[groupingMode];
  const bulkActionState = React.useMemo(
    () => getWorkspaceBulkActionState(groupIds, collapsedGroupIds),
    [collapsedGroupIds, groupIds],
  );
  const selectedGroupId = React.useMemo(() => {
    if (!props.selectedId) {
      return undefined;
    }
    const selectedSession = props.sessions.find((session) => session.threadId === props.selectedId);
    if (!selectedSession) {
      return undefined;
    }
    return groupingMode === "workspace"
      ? selectedSession.workspaceId
      : sessionDayKey(selectedSession.createdAt);
  }, [groupingMode, props.selectedId, props.sessions]);

  const setActiveCollapsedGroupIds = React.useCallback(
    (updater: (previous: Set<string>) => Set<string>) => {
      setCollapsedGroupIdsByMode((previous) => {
        const current = previous[groupingMode];
        const next = updater(current);
        if (next === current) {
          return previous;
        }
        return { ...previous, [groupingMode]: next };
      });
    },
    [groupingMode],
  );

  React.useEffect(() => {
    setSearchDraft(props.search);
  }, [props.search]);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(GROUPING_MODE_STORAGE_KEY, groupingMode);
    } catch {
      // Ignore storage failures (private mode, blocked storage, etc.).
    }
  }, [groupingMode]);

  React.useEffect(() => {
    setActiveCollapsedGroupIds((previous) => {
      const pruned = pruneCollapsedWorkspaceIds(groupIds, previous);
      if (pruned.size === previous.size && [...pruned].every((groupId) => previous.has(groupId))) {
        return previous;
      }
      return new Set(pruned);
    });
  }, [groupIds, setActiveCollapsedGroupIds]);

  React.useEffect(() => {
    if (!selectedGroupId) {
      return;
    }
    setActiveCollapsedGroupIds((previous) => {
      if (!previous.has(selectedGroupId)) {
        return previous;
      }
      const next = new Set(previous);
      next.delete(selectedGroupId);
      return next;
    });
  }, [selectedGroupId, setActiveCollapsedGroupIds]);

  React.useEffect(() => {
    return () => {
      if (searchCommitTimerRef.current !== null) {
        window.clearTimeout(searchCommitTimerRef.current);
      }
    };
  }, []);

  React.useEffect(() => {
    if (!groupingMenuOpen) {
      return;
    }

    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && groupingMenuRef.current?.contains(target)) {
        return;
      }
      setGroupingMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setGroupingMenuOpen(false);
        groupingMenuTriggerRef.current?.focus();
      }
    };

    window.addEventListener("pointerdown", closeOnPointerDown);
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("pointerdown", closeOnPointerDown);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [groupingMenuOpen]);

  React.useEffect(() => {
    if (!contextMenu) {
      return;
    }

    contextMenuActionRef.current?.focus();

    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && contextMenuRef.current?.contains(target)) {
        return;
      }
      setContextMenu(null);
    };
    const close = () => setContextMenu(null);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenu(null);
      }
    };

    window.addEventListener("pointerdown", closeOnPointerDown);
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);

    return () => {
      window.removeEventListener("pointerdown", closeOnPointerDown);
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
    };
  }, [contextMenu]);

  const commitSearch = React.useCallback(
    (nextValue: string) => {
      props.onSearchChange(nextValue.trim());
    },
    [props],
  );

  const scheduleSearchCommit = React.useCallback(
    (nextValue: string) => {
      if (searchCommitTimerRef.current !== null) {
        window.clearTimeout(searchCommitTimerRef.current);
      }
      searchCommitTimerRef.current = window.setTimeout(() => {
        searchCommitTimerRef.current = null;
        commitSearch(nextValue);
      }, 300);
    },
    [commitSearch],
  );

  const clearSearch = React.useCallback(() => {
    if (searchCommitTimerRef.current !== null) {
      window.clearTimeout(searchCommitTimerRef.current);
      searchCommitTimerRef.current = null;
    }
    setSearchDraft("");
    commitSearch("");
  }, [commitSearch]);

  const openSessionContextMenu = React.useCallback(
    (threadId: string, x: number, y: number) => {
      if (props.selectedId !== threadId) {
        props.onSelectSession(threadId);
      }
      setContextMenu({ threadId, x, y });
    },
    [props],
  );

  const handleSessionContextMenu = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>, threadId: string) => {
      event.preventDefault();
      openSessionContextMenu(threadId, event.clientX, event.clientY);
    },
    [openSessionContextMenu],
  );

  const handleSessionItemKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, threadId: string) => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) {
        return;
      }

      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      openSessionContextMenu(threadId, rect.left + Math.min(rect.width - 16, 120), rect.top + 12);
    },
    [openSessionContextMenu],
  );

  const handleDeleteSession = React.useCallback(
    async (threadId: string) => {
      setContextMenu(null);
      if (!window.confirm(tt("deleteSessionConfirm"))) {
        return;
      }
      await props.onDeleteSession(threadId);
    },
    [props, tt],
  );

  const toggleGroup = React.useCallback(
    (groupId: string) => {
      setActiveCollapsedGroupIds((previous) => {
        const next = new Set(previous);
        if (next.has(groupId)) {
          next.delete(groupId);
        } else {
          next.add(groupId);
        }
        return next;
      });
    },
    [setActiveCollapsedGroupIds],
  );

  const collapseAllGroups = React.useCallback(() => {
    setActiveCollapsedGroupIds(() => collapseAllWorkspaceIds(groupIds));
  }, [groupIds, setActiveCollapsedGroupIds]);

  const expandAllGroups = React.useCallback(() => {
    setActiveCollapsedGroupIds(() => new Set());
  }, [setActiveCollapsedGroupIds]);

  const selectGroupingMode = React.useCallback((mode: SessionGroupingMode) => {
    setGroupingMode(mode);
    setGroupingMenuOpen(false);
  }, []);

  const contextMenuPosition = React.useMemo(() => {
    if (!contextMenu) {
      return undefined;
    }

    const maxX =
      typeof window === "undefined"
        ? contextMenu.x
        : Math.max(
            SESSION_CONTEXT_MENU_MARGIN,
            window.innerWidth - SESSION_CONTEXT_MENU_WIDTH - SESSION_CONTEXT_MENU_MARGIN,
          );
    const maxY =
      typeof window === "undefined"
        ? contextMenu.y
        : Math.max(
            SESSION_CONTEXT_MENU_MARGIN,
            window.innerHeight - SESSION_CONTEXT_MENU_HEIGHT - SESSION_CONTEXT_MENU_MARGIN,
          );

    return {
      left: Math.max(SESSION_CONTEXT_MENU_MARGIN, Math.min(contextMenu.x, maxX)),
      top: Math.max(SESSION_CONTEXT_MENU_MARGIN, Math.min(contextMenu.y, maxY)),
    };
  }, [contextMenu]);

  return (
    <section
      className={props.sessionPaneCollapsed ? "session-list-view collapsed" : "session-list-view"}
      id="session-list-pane"
    >
      <header className="view-header session-list-header">
        <div className="session-list-heading">
          <h2>{tt("sessions")}</h2>
          <p className="session-list-summary">
            {sessionGroups.length} {tt(groupingMode === "workspace" ? "workspaces" : "days")} ·{" "}
            {props.sessions.length} {tt("sessionCountSuffix")}
          </p>
        </div>
        <div className="header-actions">
          <button
            aria-controls="session-list-pane"
            aria-expanded={!props.sessionPaneCollapsed}
            aria-label={tt("collapseSessionPane")}
            className="btn-icon session-pane-toggle"
            onClick={props.onToggleSessionPane}
            title={tt("collapseSessionPane")}
            type="button"
          >
            <svg aria-hidden="true" className="session-pane-toggle-icon" viewBox="0 0 20 20">
              <rect height="14" rx="2" width="16" x="2" y="3" />
              <path d="M8 3v14M5 8l-2 2 2 2" />
            </svg>
          </button>
          <button
            aria-label={
              bulkActionState.canCollapseAll
                ? tt("collapseAllWorkspaces")
                : tt("expandAllWorkspaces")
            }
            className="btn-icon"
            disabled={!bulkActionState.canCollapseAll && !bulkActionState.canExpandAll}
            onClick={bulkActionState.canCollapseAll ? collapseAllGroups : expandAllGroups}
            title={
              bulkActionState.canCollapseAll
                ? tt("collapseAllWorkspaces")
                : tt("expandAllWorkspaces")
            }
            type="button"
          >
            <svg aria-hidden="true" className="session-pane-toggle-icon" viewBox="0 0 20 20">
              {bulkActionState.canCollapseAll ? (
                <path d="M5 9l5-5 5 5M5 15l5-5 5 5" />
              ) : (
                <path d="M5 5l5 5 5-5M5 11l5 5 5-5" />
              )}
            </svg>
          </button>
          <button
            className="btn-refresh"
            onClick={props.onRefresh}
            title={tt("refresh")}
            type="button"
          >
            &#8635; {tt("refresh")}
          </button>
        </div>
      </header>

      <div className="session-list-toolbar">
        <label className="chat-search" htmlFor="session-list-search">
          <span className="sr-only">{tt("searchSessionsLabel")}</span>
          <input
            id="session-list-search"
            onChange={(event) => {
              const nextValue = event.target.value;
              setSearchDraft(nextValue);
              if (!searchComposingRef.current) {
                scheduleSearchCommit(nextValue);
              }
            }}
            onCompositionEnd={(event) => {
              searchComposingRef.current = false;
              scheduleSearchCommit(event.currentTarget.value);
            }}
            onCompositionStart={() => {
              searchComposingRef.current = true;
              if (searchCommitTimerRef.current !== null) {
                window.clearTimeout(searchCommitTimerRef.current);
                searchCommitTimerRef.current = null;
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (searchCommitTimerRef.current !== null) {
                  window.clearTimeout(searchCommitTimerRef.current);
                  searchCommitTimerRef.current = null;
                }
                commitSearch(searchDraft);
                return;
              }

              if (event.key === "Escape" && searchDraft) {
                event.preventDefault();
                clearSearch();
              }
            }}
            placeholder={tt("filterSessions")}
            type="search"
            value={searchDraft}
          />
        </label>
        {searchDraft ? (
          <button className="btn-sm" onClick={clearSearch} type="button">
            {props.uiLanguage === "zh-CN" ? "清空" : "Clear"}
          </button>
        ) : null}
        <div className="grouping-menu" ref={groupingMenuRef}>
          <button
            aria-expanded={groupingMenuOpen}
            aria-haspopup="menu"
            aria-label={tt("groupSessions")}
            className="btn-sm grouping-menu-trigger"
            onClick={() => setGroupingMenuOpen((open) => !open)}
            ref={groupingMenuTriggerRef}
            title={tt("groupSessions")}
            type="button"
          >
            {tt(groupingMode === "workspace" ? "groupByWorkspace" : "groupByDay")}
            <span aria-hidden="true" className="grouping-menu-caret">
              ▾
            </span>
          </button>
          {groupingMenuOpen ? (
            <div className="grouping-menu-panel" role="menu">
              {(
                [
                  ["workspace", "groupByWorkspace"],
                  ["day", "groupByDay"],
                ] as const
              ).map(([mode, labelKey]) => (
                <button
                  aria-checked={groupingMode === mode}
                  className="grouping-menu-item"
                  key={mode}
                  onClick={() => selectGroupingMode(mode)}
                  role="menuitemradio"
                  type="button"
                >
                  <span>{tt(labelKey)}</span>
                  {groupingMode === mode ? <span aria-hidden="true">✓</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="session-list">
        {props.loadingSessions ? (
          <div className="loading-state history-empty">{tt("loadingSessions")}</div>
        ) : null}
        {!props.loadingSessions && props.sessions.length === 0 ? (
          <div className="history-empty">{props.error ? tt("apiNotReady") : tt("noSessions")}</div>
        ) : null}
        {sessionGroups.map((group) => (
          <section className="workspace-session-group" key={group.groupId}>
            <button
              aria-expanded={!collapsedGroupIds.has(group.groupId)}
              className="workspace-toggle"
              onClick={() => toggleGroup(group.groupId)}
              type="button"
            >
              <span className="workspace-chevron" aria-hidden="true">
                {collapsedGroupIds.has(group.groupId) ? "›" : "⌄"}
              </span>
              <span className="workspace-group-title">{group.groupLabel}</span>
              <span className="workspace-group-count">{group.sessions.length}</span>
            </button>
            {!collapsedGroupIds.has(group.groupId) ? (
              <div className="workspace-session-list">
                {group.sessions.map((session) => (
                  <div
                    className={
                      props.selectedId === session.threadId ? "session-row active" : "session-row"
                    }
                    key={session.threadId}
                  >
                    <button
                      className="session-row-main"
                      onContextMenu={(event) => handleSessionContextMenu(event, session.threadId)}
                      onClick={() =>
                        React.startTransition(() => {
                          addAppTransitionType("nav-forward");
                          props.onSelectSession(session.threadId, session.searchMatch?.entryId);
                        })
                      }
                      onKeyDown={(event) => handleSessionItemKeyDown(event, session.threadId)}
                      title={sessionListTitle(session)}
                      type="button"
                    >
                      <span className="session-row-text">
                        <span className="session-row-title-line">
                          <span className="session-row-title">{sessionListTitle(session)}</span>
                          <span className="session-row-source">
                            {session.source === "claude"
                              ? tt("sourceClaude")
                              : session.source === "pi"
                                ? tt("sourcePi")
                                : tt("sourceCodex")}
                          </span>
                        </span>
                        {session.searchMatch ? (
                          <span className="session-row-snippet">
                            {renderSnippet(session.searchMatch)}
                          </span>
                        ) : null}
                      </span>
                    </button>
                    <button
                      aria-label={tt("sessionActions")}
                      className="session-row-menu"
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        openSessionContextMenu(
                          session.threadId,
                          rect.left + rect.width,
                          rect.top + rect.height,
                        );
                      }}
                      title={tt("sessionActions")}
                      type="button"
                    >
                      <span aria-hidden="true">⋯</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        ))}
      </div>

      {contextMenu && contextMenuPosition ? (
        <div
          className="session-context-menu"
          ref={contextMenuRef}
          role="menu"
          style={contextMenuPosition}
        >
          <button
            className="session-context-menu-item"
            onClick={() => {
              void props.onCopySessionId(contextMenu.threadId);
              setContextMenu(null);
            }}
            ref={contextMenuActionRef}
            role="menuitem"
            type="button"
          >
            {tt("copySessionId")}
          </button>
          <button
            className="session-context-menu-item danger"
            onClick={() => {
              void handleDeleteSession(contextMenu.threadId);
            }}
            role="menuitem"
            type="button"
          >
            {tt("deleteSession")}
          </button>
        </div>
      ) : null}
    </section>
  );
}
