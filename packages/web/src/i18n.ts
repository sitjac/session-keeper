import type { ConfigView } from "./types.js";

export type UiLanguage = "en-US" | "zh-CN";

const COPY = {
  "en-US": {
    sessions: "Sessions",
    workspaces: "Workspaces",
    collapseAllWorkspaces: "Collapse all",
    expandAllWorkspaces: "Expand all",
    refresh: "Refresh",
    copySessionId: "Copy session ID",
    copyMarkdownMessage: "Copy markdown",
    copyCodeBlock: "Copy code",
    copyBlock: "Copy block",
    imageAttachment: "Image",
    imageAttachmentPreview: "Image preview",
    closePreview: "Close preview",
    sessionActions: "Session actions",
    copiedSessionId: "Copied session ID.",
    copySessionIdFailed: "Failed to copy session ID.",
    copiedMessage: "Copied",
    copyMessageFailed: "Copy failed",
    deleteSession: "Delete session",
    deleteSessionConfirm: "Delete this session? This removes it from Codex resume history.",
    sessionCountSuffix: "sessions",
    showSessions: "Show Sessions",
    collapseSessionPane: "Collapse session list",
    expandSessionPane: "Expand session list",
    switchToLightMode: "Switch to light mode",
    switchToDarkMode: "Switch to dark mode",
    back: "Back",
    searchSessionsLabel: "Search sessions",
    filterSessions: "Search messages...",
    loadingSessions: "Loading sessions...",
    apiNotReady: "API not ready yet. The dashboard will retry automatically.",
    noSessions: "No sessions matched the current filter.",
    selectedSession: "Selected Session",
    renameSession: "Rename session",
    sessionNameInput: "Session title",
    saveRename: "Save",
    cancelRename: "Cancel",
    renaming: "Renaming...",
    loadingSessionDetail: "Loading session detail...",
    selectSessionHint: "Select a session to inspect its transcript.",
    loading: "Loading...",
    loadEarlierMessages: "Load earlier messages",
    noTranscript: "No transcript events matched the current filters.",
    resizeSessionList: "Resize session list",
    today: "Today",
    yesterday: "Yesterday",
    thisWeek: "This Week",
    thisMonth: "This Month",
    earlier: "Earlier",
    nA: "n/a",
    sourceCodex: "Codex",
    sourceClaude: "Claude",
    sourcePi: "Pi",
    minimapTitle: "Minimap",
    minimapFilterPlaceholder: "Filter...",
    minimapNoPrompts: "No user inputs yet.",
    minimapNoMatches: "No matching inputs.",
    minimapJumpToPrompt: "Jump to input",
    minimapKeyboardHint: "↑↓ Navigate · Enter to jump",
    minimapPromptCount: "user inputs",
    minimapHide: "Hide minimap",
    minimapShow: "Show minimap",
    minimapResize: "Resize minimap",
    minimapScrollToTop: "Scroll to top",
    thinkingTitle: "Thinking process",
    thinkingReasoning: "Model reasoning",
    thinkingAssistantNote: "Assistant note",
    thinkingTool: "Tool",
    thinkingToolCall: "Input",
    thinkingToolOutput: "Output",
    thinkingReasoningBadge: "Reasoning",
    thinkingToolBadge: "Tools",
    thinkingExpand: "Expand thinking process",
    thinkingCollapse: "Collapse thinking process",
    resizeTableColumn: "Resize column",
    groupSessions: "Group sessions",
    groupByWorkspace: "By project",
    groupByDay: "By creation date",
    days: "days",
    unknownDate: "Unknown date",
  },
  "zh-CN": {
    sessions: "会话",
    workspaces: "工作区",
    collapseAllWorkspaces: "全部折叠",
    expandAllWorkspaces: "全部展开",
    refresh: "刷新",
    copySessionId: "复制会话 ID",
    copyMarkdownMessage: "复制 Markdown",
    copyCodeBlock: "复制代码",
    copyBlock: "复制块",
    imageAttachment: "图片",
    imageAttachmentPreview: "图片预览",
    closePreview: "关闭预览",
    sessionActions: "会话操作",
    copiedSessionId: "已复制会话 ID。",
    copySessionIdFailed: "复制会话 ID 失败。",
    copiedMessage: "已复制",
    copyMessageFailed: "复制失败",
    deleteSession: "删除会话",
    deleteSessionConfirm: "删除这个会话？它会从 Codex resume 历史中移除。",
    sessionCountSuffix: "个会话",
    showSessions: "显示会话",
    collapseSessionPane: "折叠会话栏",
    expandSessionPane: "展开会话栏",
    switchToLightMode: "切换到白天模式",
    switchToDarkMode: "切换到黑暗模式",
    back: "返回",
    searchSessionsLabel: "搜索会话",
    filterSessions: "搜索消息...",
    loadingSessions: "正在加载会话...",
    apiNotReady: "API 还没有就绪，面板会自动重试。",
    noSessions: "当前筛选条件下没有匹配会话。",
    selectedSession: "当前会话",
    renameSession: "重命名会话",
    sessionNameInput: "会话标题",
    saveRename: "保存",
    cancelRename: "取消",
    renaming: "重命名中...",
    loadingSessionDetail: "正在加载会话详情...",
    selectSessionHint: "选择一个会话以查看 transcript。",
    loading: "加载中...",
    loadEarlierMessages: "加载更早消息",
    noTranscript: "当前筛选条件下没有匹配的 transcript 事件。",
    resizeSessionList: "调整会话列表宽度",
    today: "今天",
    yesterday: "昨天",
    thisWeek: "本周",
    thisMonth: "本月",
    earlier: "更早",
    nA: "无",
    sourceCodex: "Codex",
    sourceClaude: "Claude",
    sourcePi: "Pi",
    minimapTitle: "小地图",
    minimapFilterPlaceholder: "筛选...",
    minimapNoPrompts: "暂无用户输入。",
    minimapNoMatches: "没有匹配的输入。",
    minimapJumpToPrompt: "跳转到该输入",
    minimapKeyboardHint: "↑↓ 导航 · Enter 跳转",
    minimapPromptCount: "条用户输入",
    minimapHide: "隐藏小地图",
    minimapShow: "显示小地图",
    minimapResize: "调整小地图宽度",
    minimapScrollToTop: "回到顶部",
    thinkingTitle: "思考过程",
    thinkingReasoning: "模型思考",
    thinkingAssistantNote: "助手说明",
    thinkingTool: "工具",
    thinkingToolCall: "执行",
    thinkingToolOutput: "输出",
    thinkingReasoningBadge: "思考",
    thinkingToolBadge: "工具",
    thinkingExpand: "展开思考过程",
    thinkingCollapse: "折叠思考过程",
    resizeTableColumn: "调整列宽",
    groupSessions: "整理侧边栏",
    groupByWorkspace: "分项目显示",
    groupByDay: "按创建日期",
    days: "天",
    unknownDate: "未知日期",
  },
} as const;

export function normalizeUiLanguage(configView?: ConfigView | null): UiLanguage {
  const raw = (configView?.effectiveConfig as Record<string, unknown> | undefined)?.general as
    | Record<string, unknown>
    | undefined;
  return raw?.uiLanguage === "zh-CN" ? "zh-CN" : "en-US";
}

export function t(language: UiLanguage, key: keyof (typeof COPY)["en-US"]): string {
  return COPY[language][key];
}

export function formatUiWhen(value: string | undefined | null, language: UiLanguage): string {
  if (!value) {
    return t(language, "nA");
  }
  return new Date(value).toLocaleString(language, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function transcriptRoleLabel(role: string, language: UiLanguage): string {
  const map =
    language === "zh-CN"
      ? { all: "全部", user: "用户", assistant: "助手", tool: "工具", system: "系统" }
      : { all: "all", user: "user", assistant: "assistant", tool: "tool", system: "system" };
  return map[role as keyof typeof map] ?? role;
}

export function timeGroupLabel(label: string, language: UiLanguage): string {
  const map =
    language === "zh-CN"
      ? {
          Today: COPY["zh-CN"].today,
          Yesterday: COPY["zh-CN"].yesterday,
          "This Week": COPY["zh-CN"].thisWeek,
          "This Month": COPY["zh-CN"].thisMonth,
          Earlier: COPY["zh-CN"].earlier,
        }
      : {
          Today: COPY["en-US"].today,
          Yesterday: COPY["en-US"].yesterday,
          "This Week": COPY["en-US"].thisWeek,
          "This Month": COPY["en-US"].thisMonth,
          Earlier: COPY["en-US"].earlier,
        };
  return map[label as keyof typeof map] ?? label;
}
