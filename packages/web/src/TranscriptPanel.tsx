import type { ReactNode, PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { fetchAllUserPrompts, fetchSessionTranscript } from "./api.js";
import { copyTextToClipboard } from "./clipboard.js";
import { highlightCode } from "./code-highlight.js";
import {
  buildUserPromptItems,
  resolveActivePromptId,
} from "./features/transcript/prompt-minimap-utils.js";
import { splitSearchHighlights } from "./features/transcript/search-highlight.js";
import { UserPromptMinimap } from "./features/transcript/UserPromptMinimap.js";
import {
  PROMPT_MINIMAP_MAX_WIDTH,
  PROMPT_MINIMAP_MIN_WIDTH,
  usePromptMinimapLayout,
} from "./features/transcript/usePromptMinimapLayout.js";
import type { UiLanguage } from "./i18n.js";
import { t } from "./i18n.js";
import type {
  SessionDetail,
  SessionTranscriptAttachment,
  SessionTranscriptEntry,
  SessionTranscriptPage,
} from "./types.js";

const TRANSCRIPT_PAGE_SIZE = 30;
const COPY_FEEDBACK_MS = 1_600;
const PROMPT_JUMP_FLASH_MS = 1_400;
const PROMPT_SPY_THRESHOLD_PX = 96;
const PROMPT_SPY_SUPPRESS_MS = 700;

function isVisibleTranscriptEntry(item: SessionTranscriptEntry): boolean {
  return (
    (item.kind === "message" ||
      item.kind === "reasoning" ||
      item.kind === "tool_call" ||
      item.kind === "tool_output") &&
    item.role !== "system"
  );
}

function findEntryElement(container: HTMLElement, entryId: string): HTMLElement | null {
  const nodes = container.querySelectorAll<HTMLElement>("[data-entry-id]");
  for (const node of nodes) {
    if (node.dataset.entryId === entryId) {
      return node;
    }
  }
  return null;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

type CopyState = "copied" | "failed" | "idle";

type MessageGroup = {
  type: "thinking" | "response";
  messages: SessionTranscriptEntry[];
  id: string;
};

type MarkdownBlock =
  | { type: "blockquote"; lines: string[] }
  | { type: "code"; content: string; language?: string }
  | { type: "heading"; content: string; level: 1 | 2 | 3 }
  | { type: "list"; items: string[]; ordered: boolean }
  | { type: "paragraph"; lines: string[] }
  | { type: "table"; header: string[]; rows: string[][] };

function readableError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(error.message) as { message?: unknown };
    return typeof parsed.message === "string" ? parsed.message : error.message;
  } catch {
    return error.message;
  }
}

function isFence(line: string): RegExpMatchArray | null {
  return line.match(/^\s*```([\w-]*)\s*$/);
}

function parseListItem(line: string): { ordered: boolean; text: string } | null {
  const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
  if (unordered) {
    return { ordered: false, text: unordered[1] ?? "" };
  }

  const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
  if (ordered) {
    return { ordered: true, text: ordered[1] ?? "" };
  }

  return null;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isTableDivider(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 1 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isTableStart(lines: string[], index: number): boolean {
  const row = lines[index];
  const divider = lines[index + 1];
  return Boolean(row?.includes("|") && divider && isTableDivider(divider));
}

function startsNewBlock(line: string): boolean {
  return Boolean(
    isFence(line) || line.match(/^#{1,3}\s+\S/) || line.match(/^>\s?/) || parseListItem(line),
  );
}

function parseMarkdownBlocks(content: string): MarkdownBlock[] {
  const lines = content.replace(/\r\n?/g, "\n").trimEnd().split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) {
      break;
    }
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    const fence = isFence(line);
    if (fence) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length) {
        const codeLine = lines[index];
        if (codeLine === undefined || isFence(codeLine)) {
          break;
        }
        codeLines.push(codeLine);
        index += 1;
      }
      if (index < lines.length) {
        index += 1;
      }
      blocks.push({
        type: "code",
        language: fence[1] || undefined,
        content: codeLines.join("\n"),
      });
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      blocks.push({
        type: "heading",
        level: (heading[1]?.length ?? 1) as 1 | 2 | 3,
        content: heading[2] ?? "",
      });
      index += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length) {
        const quoteLine = lines[index];
        if (quoteLine === undefined || !/^>\s?/.test(quoteLine)) {
          break;
        }
        quoteLines.push(quoteLine.replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push({ type: "blockquote", lines: quoteLines });
      continue;
    }

    const listItem = parseListItem(line);
    if (listItem) {
      const items: string[] = [];
      const ordered = listItem.ordered;
      while (index < lines.length) {
        const itemLine = lines[index];
        const nextItem = itemLine === undefined ? null : parseListItem(itemLine);
        if (!nextItem || nextItem.ordered !== ordered) {
          break;
        }
        items.push(nextItem.text);
        index += 1;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    if (isTableStart(lines, index)) {
      const header = splitTableRow(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length) {
        const tableLine = lines[index];
        if (tableLine === undefined || !tableLine.trim() || !tableLine.includes("|")) {
          break;
        }
        rows.push(splitTableRow(tableLine));
        index += 1;
      }
      blocks.push({ type: "table", header, rows });
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length) {
      const paragraphLine = lines[index];
      if (paragraphLine === undefined || !paragraphLine.trim() || startsNewBlock(paragraphLine)) {
        break;
      }
      paragraphLines.push(paragraphLine);
      index += 1;
    }
    blocks.push({ type: "paragraph", lines: paragraphLines });
  }

  return blocks;
}

function safeHref(rawHref: string): string | undefined {
  const href = rawHref.trim();
  if (/^(https?:\/\/|mailto:|\/|#)/i.test(href)) {
    return href;
  }
  return undefined;
}

function renderHighlightedText(
  text: string,
  keyPrefix: string,
  highlightQuery?: string,
): ReactNode[] {
  if (!highlightQuery) {
    return [text];
  }

  return splitSearchHighlights(text, highlightQuery).map((segment, index) =>
    segment.highlighted ? (
      <mark className="search-highlight" key={`${keyPrefix}-mark-${index}`}>
        {segment.text}
      </mark>
    ) : (
      segment.text
    ),
  );
}

function appendPlainText(
  nodes: ReactNode[],
  text: string,
  keyPrefix: string,
  highlightQuery?: string,
): void {
  text.split("\n").forEach((part, index) => {
    if (index > 0) {
      nodes.push(<br key={`${keyPrefix}-br-${index}`} />);
    }
    if (part) {
      nodes.push(...renderHighlightedText(part, `${keyPrefix}-line-${index}`, highlightQuery));
    }
  });
}

function renderInline(text: string, keyPrefix: string, highlightQuery?: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenPattern = /(`[^`\n]+`|\*\*[^*\n]+?\*\*|\*[^*\n]+?\*|\[[^\]\n]+\]\([^) \n]+\))/g;
  let cursor = 0;
  let match = tokenPattern.exec(text);

  while (match !== null) {
    if (match.index > cursor) {
      appendPlainText(
        nodes,
        text.slice(cursor, match.index),
        `${keyPrefix}-text-${cursor}`,
        highlightQuery,
      );
    }

    const token = match[0] ?? "";
    const nodeKey = `${keyPrefix}-token-${match.index}`;

    if (token.startsWith("`")) {
      nodes.push(
        <code key={nodeKey}>
          {renderHighlightedText(token.slice(1, -1), `${nodeKey}-code`, highlightQuery)}
        </code>,
      );
    } else if (token.startsWith("**")) {
      nodes.push(
        <strong key={nodeKey}>{renderInline(token.slice(2, -2), nodeKey, highlightQuery)}</strong>,
      );
    } else if (token.startsWith("*")) {
      nodes.push(
        <em key={nodeKey}>{renderInline(token.slice(1, -1), nodeKey, highlightQuery)}</em>,
      );
    } else {
      const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      const href = link?.[2] ? safeHref(link[2]) : undefined;
      nodes.push(
        href ? (
          <a href={href} key={nodeKey} rel="noreferrer" target="_blank">
            {renderInline(link?.[1] ?? href, nodeKey, highlightQuery)}
          </a>
        ) : (
          renderHighlightedText(token, nodeKey, highlightQuery)
        ),
      );
    }

    cursor = match.index + token.length;
    match = tokenPattern.exec(text);
  }

  if (cursor < text.length) {
    appendPlainText(nodes, text.slice(cursor), `${keyPrefix}-text-${cursor}`, highlightQuery);
  }

  return nodes;
}

function renderBlock(
  block: MarkdownBlock,
  index: number,
  uiLanguage: UiLanguage,
  highlightQuery?: string,
): ReactNode {
  switch (block.type) {
    case "blockquote":
      return (
        <CopyableMarkdownBlock
          idleLabel={t(uiLanguage, "copyBlock")}
          key={index}
          text={formatBlockquoteCopyText(block)}
          uiLanguage={uiLanguage}
        >
          <blockquote>
            {renderInline(block.lines.join("\n"), `quote-${index}`, highlightQuery)}
          </blockquote>
        </CopyableMarkdownBlock>
      );
    case "code":
      return (
        <MarkdownCodeBlock
          block={block}
          highlightQuery={highlightQuery}
          key={index}
          uiLanguage={uiLanguage}
        />
      );
    case "heading":
      if (block.level === 1) {
        return (
          <h3 key={index}>{renderInline(block.content, `heading-${index}`, highlightQuery)}</h3>
        );
      }
      if (block.level === 2) {
        return (
          <h4 key={index}>{renderInline(block.content, `heading-${index}`, highlightQuery)}</h4>
        );
      }
      return <h5 key={index}>{renderInline(block.content, `heading-${index}`, highlightQuery)}</h5>;
    case "list": {
      const ListTag = block.ordered ? "ol" : "ul";
      return (
        <ListTag key={index}>
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>
              {renderInline(item, `list-${index}-${itemIndex}`, highlightQuery)}
            </li>
          ))}
        </ListTag>
      );
    }
    case "paragraph":
      return (
        <p key={index}>
          {renderInline(block.lines.join("\n"), `paragraph-${index}`, highlightQuery)}
        </p>
      );
    case "table":
      return (
        <CopyableMarkdownBlock
          idleLabel={t(uiLanguage, "copyBlock")}
          key={index}
          text={formatTableCopyText(block)}
          uiLanguage={uiLanguage}
        >
          <MarkdownTable block={block} highlightQuery={highlightQuery} uiLanguage={uiLanguage} />
        </CopyableMarkdownBlock>
      );
    default:
      return null;
  }
}

const TABLE_COLUMN_MIN_WIDTH = 88;
const TABLE_COLUMN_MAX_WIDTH = 420;
const TABLE_COLUMN_RESIZE_STEP = 24;

function stripTableMarkup(text: string): string {
  return text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*?([^*]+)\*\*?/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

function tableCellDisplayUnits(text: string): number {
  let units = 0;
  for (const char of stripTableMarkup(text)) {
    units += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(char) ? 2 : 1;
  }
  return units;
}

function estimateTableColumnWidths(block: Extract<MarkdownBlock, { type: "table" }>): number[] {
  return block.header.map((header, columnIndex) => {
    const cells = [header, ...block.rows.map((row) => row[columnIndex] ?? "")];
    const maxUnits = Math.max(1, ...cells.map((cell) => tableCellDisplayUnits(cell)));
    const estimated = Math.round(maxUnits * 7.2 + 26);
    return Math.min(TABLE_COLUMN_MAX_WIDTH, Math.max(TABLE_COLUMN_MIN_WIDTH, estimated));
  });
}

function MarkdownTable(props: {
  block: Extract<MarkdownBlock, { type: "table" }>;
  highlightQuery?: string;
  uiLanguage: UiLanguage;
}) {
  const tt = (key: Parameters<typeof t>[1]) => t(props.uiLanguage, key);
  const initialWidths = useMemo(() => estimateTableColumnWidths(props.block), [props.block]);
  const [columnWidths, setColumnWidths] = useState<number[]>(initialWidths);
  const [resizingColumn, setResizingColumn] = useState<number | null>(null);
  const resizeStateRef = useRef<{
    columnIndex: number;
    startWidth: number;
    startX: number;
  } | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);

  useEffect(() => {
    setColumnWidths(initialWidths);
  }, [initialWidths]);

  useEffect(() => {
    if (resizingColumn === null) {
      return undefined;
    }

    document.body.classList.add("is-resizing-table-column");
    const handlePointerMove = (event: PointerEvent) => {
      const resizeState = resizeStateRef.current;
      if (!resizeState) {
        return;
      }
      const nextWidth = Math.min(
        TABLE_COLUMN_MAX_WIDTH,
        Math.max(
          TABLE_COLUMN_MIN_WIDTH,
          resizeState.startWidth + event.clientX - resizeState.startX,
        ),
      );
      setColumnWidths((previous) =>
        previous.map((width, index) => (index === resizeState.columnIndex ? nextWidth : width)),
      );
    };
    const handlePointerUp = () => {
      resizeStateRef.current = null;
      setResizingColumn(null);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      document.body.classList.remove("is-resizing-table-column");
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [resizingColumn]);

  const startResize = (columnIndex: number, event: ReactPointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const headerCell = event.currentTarget.parentElement;
    const measuredWidth = headerCell?.getBoundingClientRect().width ?? columnWidths[columnIndex];
    const startWidth = columnWidths[columnIndex] ?? measuredWidth ?? TABLE_COLUMN_MIN_WIDTH;
    resizeStateRef.current = {
      columnIndex,
      startWidth,
      startX: event.clientX,
    };
    setResizingColumn(columnIndex);
  };

  const adjustColumnWidth = (columnIndex: number, delta: number) => {
    setColumnWidths((previous) =>
      previous.map((width, index) =>
        index === columnIndex
          ? Math.min(TABLE_COLUMN_MAX_WIDTH, Math.max(TABLE_COLUMN_MIN_WIDTH, width + delta))
          : width,
      ),
    );
  };

  const totalWidth = columnWidths.reduce((sum, width) => sum + width, 0);

  return (
    <div className="markdown-table-scroller">
      <table
        className={resizingColumn !== null ? "is-resizing" : undefined}
        ref={tableRef}
        style={{ tableLayout: "fixed", width: `max(100%, ${totalWidth}px)` }}
      >
        <colgroup>
          {columnWidths.map((width, columnIndex) => (
            <col key={columnIndex} style={{ width: `${width}px` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {props.block.header.map((cell, cellIndex) => (
              <th key={cellIndex}>
                {renderInline(cell, `table-${cellIndex}-head-${cellIndex}`, props.highlightQuery)}
                <span
                  aria-label={tt("resizeTableColumn")}
                  aria-orientation="vertical"
                  aria-valuemax={TABLE_COLUMN_MAX_WIDTH}
                  aria-valuemin={TABLE_COLUMN_MIN_WIDTH}
                  aria-valuenow={Math.round(columnWidths[cellIndex] ?? TABLE_COLUMN_MIN_WIDTH)}
                  className="markdown-table-resize-handle"
                  onKeyDown={(event) => {
                    if (event.key === "ArrowLeft") {
                      event.preventDefault();
                      adjustColumnWidth(cellIndex, -TABLE_COLUMN_RESIZE_STEP);
                    } else if (event.key === "ArrowRight") {
                      event.preventDefault();
                      adjustColumnWidth(cellIndex, TABLE_COLUMN_RESIZE_STEP);
                    } else if (event.key === "Home") {
                      event.preventDefault();
                      adjustColumnWidth(
                        cellIndex,
                        TABLE_COLUMN_MIN_WIDTH -
                          (columnWidths[cellIndex] ?? TABLE_COLUMN_MIN_WIDTH),
                      );
                    } else if (event.key === "End") {
                      event.preventDefault();
                      adjustColumnWidth(
                        cellIndex,
                        TABLE_COLUMN_MAX_WIDTH -
                          (columnWidths[cellIndex] ?? TABLE_COLUMN_MIN_WIDTH),
                      );
                    }
                  }}
                  onPointerDown={(event) => startResize(cellIndex, event)}
                  role="separator"
                  tabIndex={0}
                  title={tt("resizeTableColumn")}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.block.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex}>
                  {renderInline(
                    cell,
                    `table-${cellIndex}-${rowIndex}-${cellIndex}`,
                    props.highlightQuery,
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function formatBlockquoteCopyText(block: Extract<MarkdownBlock, { type: "blockquote" }>): string {
  return block.lines.map((line) => `> ${line}`).join("\n");
}

function formatTableCopyText(block: Extract<MarkdownBlock, { type: "table" }>): string {
  const rowText = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const divider = block.header.map(() => "---");
  return [block.header, divider, ...block.rows].map(rowText).join("\n");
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

function attachmentLabel(attachment: SessionTranscriptAttachment, uiLanguage: UiLanguage): string {
  return (
    attachment.name?.trim() || basenameFromPath(attachment.path) || t(uiLanguage, "imageAttachment")
  );
}

function CopyIcon() {
  return (
    <svg aria-hidden="true" className="turn-copy-icon" focusable="false" viewBox="0 0 24 24">
      <rect height="13" rx="2" ry="2" width="13" x="9" y="9" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" className="turn-check-icon" focusable="false" viewBox="0 0 20 20">
      <path d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0z" />
    </svg>
  );
}

function useClipboardFeedback() {
  const [copyState, setCopyState] = useState<CopyState>("idle");

  useEffect(() => {
    if (copyState === "idle") {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      setCopyState("idle");
    }, COPY_FEEDBACK_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [copyState]);

  const copyText = async (text: string) => {
    try {
      await copyTextToClipboard(text);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  return { copyState, copyText };
}

function MarkdownCodeBlock(props: {
  block: Extract<MarkdownBlock, { type: "code" }>;
  highlightQuery?: string;
  uiLanguage: UiLanguage;
}) {
  const language = props.block.language?.trim();
  const highlighted = useMemo(
    () => highlightCode(props.block.content, language),
    [props.block.content, language],
  );

  return (
    <div className="markdown-code-block-shell">
      {language ? (
        <div className="markdown-code-block-toolbar">
          <span className="markdown-code-language">{language}</span>
        </div>
      ) : null}
      <pre className="markdown-code-block">
        <code className="hljs" data-language={language}>
          {highlighted.tokens.map((token, index) => {
            const content = renderHighlightedText(
              token.text,
              `code-${index}-${token.className ?? "plain"}`,
              props.highlightQuery,
            );
            return token.className ? (
              <span className={token.className} key={`${index}-${token.className}`}>
                {content}
              </span>
            ) : (
              content
            );
          })}
        </code>
      </pre>
      <div className="markdown-code-block-copy">
        <BlockCopyButton
          idleLabel={t(props.uiLanguage, "copyCodeBlock")}
          text={props.block.content}
          uiLanguage={props.uiLanguage}
        />
      </div>
    </div>
  );
}

function BlockCopyButton(props: { idleLabel: string; text: string; uiLanguage: UiLanguage }) {
  const { copyState, copyText } = useClipboardFeedback();
  const label =
    copyState === "copied"
      ? t(props.uiLanguage, "copiedMessage")
      : copyState === "failed"
        ? t(props.uiLanguage, "copyMessageFailed")
        : props.idleLabel;

  return (
    <button
      aria-label={label}
      className="markdown-block-copy-button"
      disabled={!props.text}
      onClick={() => void copyText(props.text)}
      title={label}
      type="button"
    >
      {copyState === "copied" ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
}

function CopyableMarkdownBlock(props: {
  children: ReactNode;
  idleLabel: string;
  text: string;
  uiLanguage: UiLanguage;
}) {
  return (
    <div className="markdown-copyable-block">
      <div className="markdown-copyable-block-actions">
        <BlockCopyButton
          idleLabel={props.idleLabel}
          text={props.text}
          uiLanguage={props.uiLanguage}
        />
      </div>
      {props.children}
    </div>
  );
}

function cleanImageMarkers(content: string): string {
  // Remove [Image #N] markers
  let cleaned = content.replace(/\[Image #\d+\]/g, "");
  // Remove [Image: source: ...] markers
  cleaned = cleaned.replace(/\[Image: source: [^\]]+\]/g, "");
  return cleaned.trim();
}

function MarkdownMessage(props: {
  attachments?: SessionTranscriptAttachment[];
  content: string;
  highlightQuery?: string;
  onPreviewAttachment: (attachment: SessionTranscriptAttachment) => void;
  uiLanguage: UiLanguage;
}) {
  const cleanedContent = useMemo(() => cleanImageMarkers(props.content), [props.content]);
  const blocks = useMemo(() => parseMarkdownBlocks(cleanedContent), [cleanedContent]);

  // Don't render if no content and no attachments
  if (!cleanedContent && !props.attachments?.length) {
    return null;
  }

  return (
    <div className="message-markdown">
      <div className="turn-body">
        {cleanedContent && (
          <div className="message-markdown-content">
            {blocks.map((block, index) =>
              renderBlock(block, index, props.uiLanguage, props.highlightQuery),
            )}
          </div>
        )}
        {props.attachments?.length ? (
          <div className="message-attachments">
            {props.attachments.map((attachment, index) => (
              <AttachmentPreview
                attachment={attachment}
                key={`${attachment.name ?? attachment.path ?? "attachment"}-${index}`}
                onPreview={props.onPreviewAttachment}
                uiLanguage={props.uiLanguage}
              />
            ))}
          </div>
        ) : null}
      </div>
      {cleanedContent && (
        <div className="turn-footer">
          <MessageCopyButton markdownContent={cleanedContent} uiLanguage={props.uiLanguage} />
        </div>
      )}
    </div>
  );
}

function AttachmentPreview(props: {
  attachment: SessionTranscriptAttachment;
  onPreview: (attachment: SessionTranscriptAttachment) => void;
  uiLanguage: UiLanguage;
}) {
  const label = attachmentLabel(props.attachment, props.uiLanguage);

  return (
    <button
      aria-label={`${label} ${t(props.uiLanguage, "imageAttachmentPreview")}`}
      className="message-attachment"
      onClick={() => props.onPreview(props.attachment)}
      title={label}
      type="button"
    >
      <img
        alt={label}
        className="message-attachment-thumb"
        loading="lazy"
        src={props.attachment.imageUrl}
      />
      <div className="message-attachment-text">
        <span className="message-attachment-name">{label}</span>
      </div>
    </button>
  );
}

function ImageLightbox(props: {
  attachment: SessionTranscriptAttachment;
  uiLanguage: UiLanguage;
  onClose: () => void;
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        props.onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [props.onClose]);

  const label = attachmentLabel(props.attachment, props.uiLanguage);

  return (
    <div aria-label={label} aria-modal="true" className="attachment-lightbox" role="dialog">
      <button
        aria-label={t(props.uiLanguage, "closePreview")}
        className="attachment-lightbox-backdrop"
        onClick={props.onClose}
        type="button"
      />
      <div className="attachment-lightbox-panel">
        <button
          aria-label={t(props.uiLanguage, "closePreview")}
          className="attachment-lightbox-close"
          onClick={props.onClose}
          type="button"
        >
          ×
        </button>
        <img alt={label} className="attachment-lightbox-image" src={props.attachment.imageUrl} />
        <div className="attachment-lightbox-caption">{label}</div>
      </div>
    </div>
  );
}

function MessageCopyButton(props: { markdownContent: string; uiLanguage: UiLanguage }) {
  const { copyState, copyText } = useClipboardFeedback();

  const label =
    copyState === "copied"
      ? t(props.uiLanguage, "copiedMessage")
      : copyState === "failed"
        ? t(props.uiLanguage, "copyMessageFailed")
        : t(props.uiLanguage, "copyMarkdownMessage");

  const handleCopy = async () => {
    await copyText(props.markdownContent);
  };

  return (
    <button
      aria-label={label}
      className="turn-copy-button"
      disabled={!props.markdownContent}
      onClick={() => void handleCopy()}
      title={label}
      type="button"
    >
      {copyState === "copied" ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
}

function groupMessages(items: SessionTranscriptEntry[]): MessageGroup[] {
  const groups: MessageGroup[] = [];
  let groupIndex = 0;
  let i = 0;

  while (i < items.length) {
    const item = items[i];
    if (!item) {
      i++;
      continue;
    }

    // User messages are always shown as response
    if (item.role === "user") {
      groups.push({
        type: "response",
        messages: [item],
        id: `group-${groupIndex++}`,
      });
      i++;
      continue;
    }

    // Collect consecutive assistant messages and tool calls
    if (item.role === "assistant" || item.role === "tool") {
      const turnMessages: SessionTranscriptEntry[] = [];
      while (i < items.length && (items[i]?.role === "assistant" || items[i]?.role === "tool")) {
        const msg = items[i];
        if (msg) turnMessages.push(msg);
        i++;
      }

      // Find the last assistant message (not tool call/output)
      let lastAssistantIndex = -1;
      for (let j = turnMessages.length - 1; j >= 0; j--) {
        const msg = turnMessages[j];
        if (msg?.role === "assistant" && msg.kind === "message") {
          lastAssistantIndex = j;
          break;
        }
      }

      // If only one message total and it's an assistant message, show it directly
      if (turnMessages.length === 1 && lastAssistantIndex === 0) {
        groups.push({
          type: "response",
          messages: turnMessages,
          id: `group-${groupIndex++}`,
        });
      } else if (lastAssistantIndex >= 0) {
        // Multiple messages: fold everything except the last assistant message
        const lastAssistantMessage = turnMessages[lastAssistantIndex];
        const thinkingMessages = turnMessages.slice(0, lastAssistantIndex);
        const trailingMessages = turnMessages.slice(lastAssistantIndex + 1);

        if (thinkingMessages.length > 0) {
          groups.push({
            type: "thinking",
            messages: thinkingMessages,
            id: `group-${groupIndex++}`,
          });
        }

        if (lastAssistantMessage) {
          groups.push({
            type: "response",
            messages: [lastAssistantMessage],
            id: `group-${groupIndex++}`,
          });
        }

        if (trailingMessages.length > 0) {
          groups.push({
            type: "thinking",
            messages: trailingMessages,
            id: `group-${groupIndex++}`,
          });
        }
      } else if (turnMessages.length > 0) {
        // No assistant message, only tools - show all as thinking
        groups.push({
          type: "thinking",
          messages: turnMessages,
          id: `group-${groupIndex++}`,
        });
      }
      continue;
    }

    i++;
  }

  return groups;
}

function formatToolContent(content: string): string {
  const trimmed = content.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return content;
    }
  }
  return content;
}

function parseToolInputObject(content: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(content) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Plain text tool arguments are rendered as-is.
  }
  return null;
}

interface FormattedToolInput {
  code: string;
  meta: string[];
  language?: string;
  prompt?: string;
}

function toolLanguageForName(name?: string): string | undefined {
  const normalized = name?.trim().toLowerCase() ?? "";
  if (!normalized) {
    return undefined;
  }
  if (["bash", "shell", "sh", "zsh", "exec", "command"].includes(normalized)) {
    return "bash";
  }
  if (normalized.includes("python")) {
    return "python";
  }
  if (normalized.includes("javascript") || normalized === "node") {
    return "javascript";
  }
  return undefined;
}

function looksLikeDiff(content: string): boolean {
  const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) {
    return false;
  }
  if (
    lines.some(
      (line) =>
        line.startsWith("diff --git ") ||
        line.startsWith("@@ ") ||
        line.startsWith("+++ ") ||
        line.startsWith("--- "),
    )
  ) {
    return true;
  }
  const changeLines = lines.filter(
    (line) => /^[+-](?![+-])/.test(line) && !/^[-+][rwx-]{9}/.test(line),
  );
  return changeLines.length >= 2 && changeLines.length / lines.length >= 0.5;
}

function detectToolOutputLanguage(content: string): string | undefined {
  const trimmed = content.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {
      // Not valid JSON.
    }
  }
  if (looksLikeDiff(trimmed)) {
    return "diff";
  }
  return undefined;
}

function formatToolInput(content: string, toolName?: string): FormattedToolInput {
  const parsed = parseToolInputObject(content);
  if (!parsed) {
    return { code: content, meta: [], language: toolLanguageForName(toolName) };
  }

  const entries = Object.entries(parsed);
  const commandKeys = ["command", "cmd", "script"];
  const commandEntry = entries.find(
    ([key, value]) =>
      commandKeys.includes(key) && typeof value === "string" && value.trim().length > 0,
  );

  if (commandEntry && typeof commandEntry[1] === "string") {
    const meta = entries
      .filter(([key]) => key !== commandEntry[0])
      .map(([key, value]) => {
        if (value === null || value === undefined || value === "") {
          return undefined;
        }
        return `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`;
      })
      .filter((value): value is string => Boolean(value));
    return { code: commandEntry[1].trim(), meta, language: "bash", prompt: "$" };
  }

  const scalarOnly = entries.every(
    ([, value]) => value === null || ["string", "number", "boolean"].includes(typeof value),
  );
  if (scalarOnly && entries.length > 0) {
    return {
      code: entries
        .map(
          ([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
        )
        .join("\n"),
      meta: [],
    };
  }

  return { code: formatToolContent(content), meta: [], language: "json" };
}

type ThinkingStep =
  | { type: "reasoning"; item: SessionTranscriptEntry; key: string }
  | { type: "assistant"; item: SessionTranscriptEntry; key: string }
  | {
      type: "tool";
      call?: SessionTranscriptEntry;
      output?: SessionTranscriptEntry;
      key: string;
    };

function buildThinkingSteps(messages: SessionTranscriptEntry[]): ThinkingStep[] {
  const steps: ThinkingStep[] = [];
  const consumedOutputs = new Set<number>();

  for (let index = 0; index < messages.length; index += 1) {
    const item = messages[index];
    if (!item) {
      continue;
    }

    if (item.kind === "reasoning") {
      steps.push({ type: "reasoning", item, key: item.id });
      continue;
    }

    if (item.kind === "tool_call") {
      let outputIndex = -1;
      for (let nextIndex = index + 1; nextIndex < messages.length; nextIndex += 1) {
        const candidate = messages[nextIndex];
        if (!candidate || consumedOutputs.has(nextIndex) || candidate.kind !== "tool_output") {
          continue;
        }
        if (item.callId && candidate.callId) {
          if (candidate.callId === item.callId) {
            outputIndex = nextIndex;
            break;
          }
          continue;
        }
        if (!item.callId || !candidate.callId) {
          outputIndex = nextIndex;
          break;
        }
      }
      const output = outputIndex >= 0 ? messages[outputIndex] : undefined;
      if (outputIndex >= 0) {
        consumedOutputs.add(outputIndex);
      }
      steps.push({ type: "tool", call: item, output, key: `tool-call-${item.id}` });
      continue;
    }

    if (item.kind === "tool_output") {
      if (!consumedOutputs.has(index)) {
        steps.push({ type: "tool", output: item, key: `tool-output-${item.id}` });
      }
      continue;
    }

    steps.push({ type: "assistant", item, key: item.id });
  }

  return steps;
}

function buildThinkingPreview(messages: SessionTranscriptEntry[]): string {
  const source =
    messages.find((item) => item.kind === "reasoning") ??
    messages.find((item) => item.kind === "message" && item.role === "assistant") ??
    messages.find((item) => item.kind === "tool_call");

  if (!source) {
    return "";
  }

  const raw =
    source.kind === "tool_call" && source.name
      ? `${source.name} ${source.content}`
      : source.content;
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function ThinkingMarkdown(props: {
  content: string;
  highlightQuery?: string;
  uiLanguage: UiLanguage;
}) {
  const cleanedContent = useMemo(() => cleanImageMarkers(props.content), [props.content]);
  const blocks = useMemo(() => parseMarkdownBlocks(cleanedContent), [cleanedContent]);
  if (!cleanedContent) {
    return null;
  }
  return (
    <div className="message-markdown">
      <div className="message-markdown-content">
        {blocks.map((block, index) =>
          renderBlock(block, index, props.uiLanguage, props.highlightQuery),
        )}
      </div>
    </div>
  );
}

function ReasoningIcon() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20">
      <path d="M10 2.5 11.7 7l4.5 1.7-4.5 1.7L10 15l-1.7-4.6L3.8 8.7 8.3 7 10 2.5Z" />
    </svg>
  );
}

function NoteIcon() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20">
      <path d="M4 4.5h12v8H8.5L5 15.5v-3H4z" />
    </svg>
  );
}

function ToolIcon() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20">
      <path d="m4 6 3.5 3.5L4 13M9 13h6" />
    </svg>
  );
}

function ToolCodeBlock(props: {
  code: string;
  language?: string;
  prompt?: string;
  uiLanguage: UiLanguage;
  variant: "input" | "output";
}) {
  const highlighted = useMemo(
    () => highlightCode(props.code, props.language),
    [props.code, props.language],
  );
  const language = highlighted.language ?? props.language;

  return (
    <div className={`thinking-tool-code-shell is-${props.variant}`}>
      <pre className={`thinking-tool-code is-${props.variant}`}>
        <code className="hljs" data-language={language}>
          {props.prompt ? <span className="thinking-tool-prompt">{props.prompt} </span> : null}
          {language === "diff"
            ? props.code.split(/\r?\n/).map((line, index) => {
                const kind = line.startsWith("@@")
                  ? "hunk"
                  : line.startsWith("+++") || line.startsWith("---")
                    ? "file"
                    : line.startsWith("+")
                      ? "addition"
                      : line.startsWith("-")
                        ? "deletion"
                        : "context";
                return (
                  <span className={`thinking-tool-diff-line is-${kind}`} key={`${index}-${kind}`}>
                    {line || "\u00a0"}
                  </span>
                );
              })
            : highlighted.tokens.map((token, index) =>
                token.className ? (
                  <span className={token.className} key={`${index}-${token.className}`}>
                    {token.text}
                  </span>
                ) : (
                  token.text
                ),
              )}
        </code>
      </pre>
      <div className="thinking-tool-code-copy">
        <BlockCopyButton
          idleLabel={t(props.uiLanguage, "copyCodeBlock")}
          text={props.code}
          uiLanguage={props.uiLanguage}
        />
      </div>
    </div>
  );
}

function ToolExecutionStep(props: {
  step: Extract<ThinkingStep, { type: "tool" }>;
  uiLanguage: UiLanguage;
}) {
  const tt = (key: Parameters<typeof t>[1]) => t(props.uiLanguage, key);
  const call = props.step.call;
  const output = props.step.output;
  const input = useMemo(() => (call ? formatToolInput(call.content, call.name) : null), [call]);
  const outputText = useMemo(() => (output ? formatToolContent(output.content) : ""), [output]);
  const outputLanguage = useMemo(
    () => (outputText ? detectToolOutputLanguage(outputText) : undefined),
    [outputText],
  );
  const toolName = call?.name || output?.name || tt("thinkingTool");

  return (
    <div className="thinking-step thinking-step-tool">
      <div className="thinking-step-header">
        <ToolIcon />
        <span className="thinking-tool-name">{toolName}</span>
      </div>
      {call && input ? (
        <div className="thinking-tool-section">
          <div className="thinking-tool-section-label">{tt("thinkingToolCall")}</div>
          {input.meta.length > 0 ? (
            <div className="thinking-tool-meta">
              {input.meta.map((line, index) => (
                <span className="thinking-tool-meta-item" key={`${index}-${line}`}>
                  {line}
                </span>
              ))}
            </div>
          ) : null}
          <ToolCodeBlock
            code={input.code}
            language={input.language}
            prompt={input.prompt}
            uiLanguage={props.uiLanguage}
            variant="input"
          />
        </div>
      ) : null}
      {output ? (
        <div className="thinking-tool-section">
          <div className="thinking-tool-section-label">{tt("thinkingToolOutput")}</div>
          <ToolCodeBlock
            code={outputText}
            language={outputLanguage}
            uiLanguage={props.uiLanguage}
            variant="output"
          />
        </div>
      ) : null}
    </div>
  );
}

function thinkingStepEntryId(step: ThinkingStep): string | undefined {
  if (step.type === "tool") {
    return step.call?.id ?? step.output?.id;
  }
  return step.item.id;
}

function ThinkingStepCard(props: {
  flashing: boolean;
  highlightQuery?: string;
  step: ThinkingStep;
  uiLanguage: UiLanguage;
  onPreviewAttachment: (attachment: SessionTranscriptAttachment) => void;
}) {
  const tt = (key: Parameters<typeof t>[1]) => t(props.uiLanguage, key);
  const entryId = thinkingStepEntryId(props.step);

  if (props.step.type === "tool") {
    return (
      <div
        className={props.flashing ? "thinking-step-tool-jump-flash" : undefined}
        data-entry-id={entryId}
      >
        <ToolExecutionStep step={props.step} uiLanguage={props.uiLanguage} />
      </div>
    );
  }

  if (props.step.type === "reasoning") {
    return (
      <div
        className={
          props.flashing
            ? "thinking-step thinking-step-reasoning entry-jump-flash"
            : "thinking-step thinking-step-reasoning"
        }
        data-entry-id={entryId}
      >
        <div className="thinking-step-header">
          <ReasoningIcon />
          <span>{tt("thinkingReasoning")}</span>
        </div>
        <div className="thinking-step-body thinking-markdown">
          <ThinkingMarkdown
            content={props.step.item.content}
            highlightQuery={props.highlightQuery}
            uiLanguage={props.uiLanguage}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={
        props.flashing
          ? "thinking-step thinking-step-assistant entry-jump-flash"
          : "thinking-step thinking-step-assistant"
      }
      data-entry-id={entryId}
    >
      <div className="thinking-step-header">
        <NoteIcon />
        <span>{tt("thinkingAssistantNote")}</span>
      </div>
      <div className="thinking-step-body thinking-markdown">
        <ThinkingMarkdown
          content={props.step.item.content}
          highlightQuery={props.highlightQuery}
          uiLanguage={props.uiLanguage}
        />
      </div>
    </div>
  );
}

function ThinkingChain(props: {
  group: MessageGroup;
  uiLanguage: UiLanguage;
  onPreviewAttachment: (attachment: SessionTranscriptAttachment) => void;
  expanded: boolean;
  flashEntryId?: string | null;
  highlightEntryId?: string | null;
  highlightQuery?: string;
  onToggle: () => void;
}) {
  const tt = (key: Parameters<typeof t>[1]) => t(props.uiLanguage, key);
  const steps = useMemo(() => buildThinkingSteps(props.group.messages), [props.group.messages]);
  const reasoningCount = props.group.messages.filter((item) => item.kind === "reasoning").length;
  const toolCount = steps.filter((step) => step.type === "tool").length;
  const previewText = useMemo(
    () => buildThinkingPreview(props.group.messages),
    [props.group.messages],
  );
  const metaParts: string[] = [];
  if (reasoningCount > 0) {
    metaParts.push(`${tt("thinkingReasoningBadge")} ×${reasoningCount}`);
  }
  if (toolCount > 0) {
    metaParts.push(`${tt("thinkingToolBadge")} ×${toolCount}`);
  }

  return (
    <div className="thinking-chain">
      <button
        aria-expanded={props.expanded}
        aria-label={props.expanded ? tt("thinkingCollapse") : tt("thinkingExpand")}
        className="thinking-chain-header"
        onClick={props.onToggle}
        type="button"
      >
        <svg
          aria-hidden="true"
          className={`thinking-chain-chevron${props.expanded ? " is-expanded" : ""}`}
          focusable="false"
          viewBox="0 0 20 20"
        >
          <path d="m7 5 5 5-5 5" />
        </svg>
        <span className="thinking-chain-label">{tt("thinkingTitle")}</span>
        {metaParts.length > 0 ? (
          <span className="thinking-chain-meta">{metaParts.join(" · ")}</span>
        ) : null}
        {!props.expanded && previewText ? (
          <span className="thinking-chain-preview">{previewText}</span>
        ) : null}
      </button>
      {props.expanded && (
        <div className="thinking-chain-content">
          {steps.map((step) => (
            <ThinkingStepCard
              flashing={props.flashEntryId === thinkingStepEntryId(step)}
              highlightQuery={
                props.highlightEntryId === thinkingStepEntryId(step)
                  ? props.highlightQuery
                  : undefined
              }
              key={step.key}
              onPreviewAttachment={props.onPreviewAttachment}
              step={step}
              uiLanguage={props.uiLanguage}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function TranscriptPanel(props: {
  detail: SessionDetail;
  jumpTarget?: { entryId: string; query: string; requestId: number } | null;
  transcriptRefreshToken?: number;
  uiLanguage: UiLanguage;
}) {
  const [pageState, setPageState] = useState<SessionTranscriptPage | null>(null);
  const [items, setItems] = useState<SessionTranscriptPage["items"]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewedAttachment, setPreviewedAttachment] =
    useState<SessionTranscriptAttachment | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [promptEntries, setPromptEntries] = useState<SessionTranscriptEntry[] | null>(null);
  const [promptsLoading, setPromptsLoading] = useState(false);
  const [activePromptId, setActivePromptId] = useState<string | null>(null);
  const [jumpingPromptId, setJumpingPromptId] = useState<string | null>(null);
  const [pendingJumpPromptId, setPendingJumpPromptId] = useState<string | null>(null);
  const [pendingEntryId, setPendingEntryId] = useState<string | null>(null);
  const [pendingScrollToTop, setPendingScrollToTop] = useState(false);
  const [flashEntry, setFlashEntry] = useState<{ id: string; token: number } | null>(null);
  const [searchHighlight, setSearchHighlight] = useState<{
    entryId: string;
    query: string;
  } | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const previousScrollHeightRef = useRef<number>(0);
  const scrollToBottomRef = useRef(true);
  const suppressScrollSpyUntilRef = useRef(0);
  const isJumpingPromptRef = useRef(false);
  const isJumpingEntryRef = useRef(false);
  const lastJumpRequestRef = useRef<number | null>(null);
  const flashCounterRef = useRef(0);
  const minimapLayout = usePromptMinimapLayout();

  useEffect(() => {
    scrollToBottomRef.current = true;
    previousScrollHeightRef.current = 0;
    isJumpingPromptRef.current = false;
    isJumpingEntryRef.current = false;
    suppressScrollSpyUntilRef.current = 0;
    setActivePromptId(null);
    setJumpingPromptId(null);
    setPendingJumpPromptId(null);
    setPendingEntryId(null);
    setPendingScrollToTop(false);
    setFlashEntry(null);
    setSearchHighlight(null);
  }, [props.detail.threadId]);

  useEffect(() => {
    const target = props.jumpTarget;
    if (!target || lastJumpRequestRef.current === target.requestId) {
      return;
    }
    lastJumpRequestRef.current = target.requestId;
    scrollToBottomRef.current = false;
    setSearchHighlight(
      target.query.trim() ? { entryId: target.entryId, query: target.query.trim() } : null,
    );
    setPendingEntryId(target.entryId);
  }, [props.jumpTarget]);

  useEffect(() => {
    let active = true;
    setPromptsLoading(true);
    setPromptEntries(null);

    void fetchAllUserPrompts(props.detail.threadId)
      .then((entries) => {
        if (active) {
          setPromptEntries(entries);
        }
      })
      .catch(() => {
        if (active) {
          setPromptEntries(null);
        }
      })
      .finally(() => {
        if (active) {
          setPromptsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [props.detail.threadId, props.transcriptRefreshToken]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    void fetchSessionTranscript(props.detail.threadId, {
      page: 1,
      pageSize: TRANSCRIPT_PAGE_SIZE,
      includeHidden: false,
      role: "all",
    })
      .then((payload) => {
        if (!active) {
          return;
        }
        setPageState(payload);
        setItems(payload.items.filter(isVisibleTranscriptEntry));
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(readableError(nextError, "Failed to load transcript"));
        setPageState(null);
        setItems([]);
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [props.detail.threadId, props.transcriptRefreshToken]);

  const loadEarlier = useCallback(async () => {
    if (!pageState?.hasMore || loading) {
      return;
    }

    // Save current scroll height before loading
    if (messagesContainerRef.current) {
      previousScrollHeightRef.current = messagesContainerRef.current.scrollHeight;
    }

    setLoading(true);
    setError(null);
    try {
      const nextPage = await fetchSessionTranscript(props.detail.threadId, {
        page: pageState.page + 1,
        pageSize: pageState.pageSize,
        includeHidden: false,
        role: "all",
      });
      setItems((previous) => [...nextPage.items.filter(isVisibleTranscriptEntry), ...previous]);
      setPageState(nextPage);
    } catch (nextError) {
      setError(readableError(nextError, "Failed to load transcript"));
      isLoadingEarlierRef.current = false;
    } finally {
      setLoading(false);
    }
  }, [pageState, loading, props.detail.threadId]);

  const totalShown = items.length;
  const hiddenOlderCount = Math.max(0, (pageState?.totalItems ?? 0) - totalShown);
  const tt = (key: Parameters<typeof t>[1]) => t(props.uiLanguage, key);
  const messageGroups = useMemo(() => groupMessages(items), [items]);
  const promptItems = useMemo(
    () => buildUserPromptItems(promptEntries ?? items),
    [promptEntries, items],
  );
  const isLoadingEarlierRef = useRef(false);

  const scrollToEntryElement = useCallback((entryId: string, center?: boolean): boolean => {
    const container = messagesContainerRef.current;
    if (!container) {
      return false;
    }

    const node = findEntryElement(container, entryId);
    if (!node) {
      return false;
    }

    if (node.dataset.promptId) {
      setActivePromptId(node.dataset.promptId);
    }
    suppressScrollSpyUntilRef.current = Date.now() + PROMPT_SPY_SUPPRESS_MS;
    flashCounterRef.current += 1;
    setFlashEntry({ id: entryId, token: flashCounterRef.current });
    node.scrollIntoView({
      block: center ? "center" : "start",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
    return true;
  }, []);

  const scrollToPromptElement = useCallback(
    (promptId: string): boolean => scrollToEntryElement(promptId),
    [scrollToEntryElement],
  );

  const jumpToPrompt = useCallback(
    async (promptId: string) => {
      setActivePromptId(promptId);

      if (scrollToPromptElement(promptId)) {
        return;
      }
      if (isJumpingPromptRef.current || loading || !pageState?.hasMore) {
        return;
      }

      isJumpingPromptRef.current = true;
      setJumpingPromptId(promptId);
      setLoading(true);
      setError(null);

      try {
        let currentPage = pageState.page;
        let hasMore: boolean = pageState.hasMore;
        let lastPage = pageState;
        const collected: SessionTranscriptEntry[] = [];
        let found: boolean = false;

        while (hasMore && !found) {
          const nextPage = await fetchSessionTranscript(props.detail.threadId, {
            page: currentPage + 1,
            pageSize: pageState.pageSize,
            includeHidden: false,
            role: "all",
          });
          const nextItems = nextPage.items.filter(isVisibleTranscriptEntry);
          if (nextItems.length > 0) {
            collected.unshift(...nextItems);
          }
          if (nextItems.some((item) => item.id === promptId)) {
            found = true;
          }
          currentPage = nextPage.page;
          hasMore = nextPage.hasMore;
          lastPage = nextPage;
        }

        if (collected.length > 0) {
          setItems((previous) => [...collected, ...previous]);
          setPageState(lastPage);
        }
        if (found) {
          setPendingJumpPromptId(promptId);
        }
      } catch (nextError) {
        setError(readableError(nextError, "Failed to load transcript"));
      } finally {
        setLoading(false);
        setJumpingPromptId(null);
        isJumpingPromptRef.current = false;
      }
    },
    [loading, pageState, props.detail.threadId, scrollToPromptElement],
  );

  const loadUntilEntry = useCallback(
    async (entryId: string) => {
      if (
        isJumpingPromptRef.current ||
        isJumpingEntryRef.current ||
        loading ||
        !pageState?.hasMore
      ) {
        return;
      }

      isJumpingEntryRef.current = true;
      setLoading(true);
      setError(null);

      try {
        let currentPage = pageState.page;
        let hasMore: boolean = pageState.hasMore;
        let lastPage = pageState;
        const collected: SessionTranscriptEntry[] = [];
        let found = false;

        while (hasMore && !found) {
          const nextPage = await fetchSessionTranscript(props.detail.threadId, {
            page: currentPage + 1,
            pageSize: pageState.pageSize,
            includeHidden: false,
            role: "all",
          });
          const nextItems = nextPage.items.filter(isVisibleTranscriptEntry);
          if (nextItems.length > 0) {
            collected.unshift(...nextItems);
          }
          if (nextItems.some((item) => item.id === entryId)) {
            found = true;
          }
          currentPage = nextPage.page;
          hasMore = nextPage.hasMore;
          lastPage = nextPage;
        }

        if (collected.length > 0) {
          setItems((previous) => [...collected, ...previous]);
          setPageState(lastPage);
        }
      } catch (nextError) {
        setError(readableError(nextError, "Failed to load transcript"));
        setPendingEntryId(null);
      } finally {
        setLoading(false);
        isJumpingEntryRef.current = false;
      }
    },
    [loading, pageState, props.detail.threadId],
  );

  const handleHighlightPrompt = useCallback((promptId: string) => {
    setActivePromptId(promptId);
  }, []);

  const handleJumpToPrompt = useCallback(
    (promptId: string) => {
      void jumpToPrompt(promptId);
    },
    [jumpToPrompt],
  );

  const scrollToTop = useCallback(async () => {
    const container = messagesContainerRef.current;
    if (!container) {
      return;
    }

    if (!pageState?.hasMore) {
      container.scrollTo({
        top: 0,
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
      return;
    }
    if (isJumpingPromptRef.current || loading) {
      return;
    }

    isJumpingPromptRef.current = true;
    setLoading(true);
    setError(null);

    try {
      let currentPage = pageState.page;
      let hasMore: boolean = pageState.hasMore;
      let lastPage = pageState;
      const collected: SessionTranscriptEntry[] = [];

      while (hasMore) {
        const nextPage = await fetchSessionTranscript(props.detail.threadId, {
          page: currentPage + 1,
          pageSize: pageState.pageSize,
          includeHidden: false,
          role: "all",
        });
        const nextItems = nextPage.items.filter(isVisibleTranscriptEntry);
        if (nextItems.length > 0) {
          collected.unshift(...nextItems);
        }
        currentPage = nextPage.page;
        hasMore = nextPage.hasMore;
        lastPage = nextPage;
      }

      if (collected.length > 0) {
        setItems((previous) => [...collected, ...previous]);
        setPageState(lastPage);
      }
      setPendingScrollToTop(true);
    } catch (nextError) {
      setError(readableError(nextError, "Failed to load transcript"));
    } finally {
      setLoading(false);
      isJumpingPromptRef.current = false;
    }
  }, [loading, pageState, props.detail.threadId]);

  const handleScrollToTop = useCallback(() => {
    void scrollToTop();
  }, [scrollToTop]);

  const updateActivePromptFromScroll = useCallback(() => {
    if (Date.now() < suppressScrollSpyUntilRef.current) {
      return;
    }

    const container = messagesContainerRef.current;
    if (!container) {
      return;
    }

    const nodes = container.querySelectorAll<HTMLElement>("[data-prompt-id]");
    const positions = Array.from(nodes)
      .map((node) => ({
        id: node.dataset.promptId ?? "",
        top: node.getBoundingClientRect().top,
      }))
      .filter((position) => Boolean(position.id));
    const nextActiveId = resolveActivePromptId(
      positions,
      container.getBoundingClientRect().top,
      PROMPT_SPY_THRESHOLD_PX,
    );
    setActivePromptId((previous) => {
      const nextValue = nextActiveId ?? null;
      return previous === nextValue ? previous : nextValue;
    });
  }, []);

  useEffect(() => {
    if (!flashEntry) {
      return;
    }

    const timer = window.setTimeout(() => {
      setFlashEntry((previous) => (previous?.token === flashEntry.token ? null : previous));
    }, PROMPT_JUMP_FLASH_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [flashEntry]);

  useEffect(() => {
    if (!pendingJumpPromptId) {
      return;
    }
    if (!items.some((item) => item.id === pendingJumpPromptId)) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      scrollToPromptElement(pendingJumpPromptId);
      setPendingJumpPromptId(null);
    });

    return () => {
      cancelAnimationFrame(frame);
    };
  }, [items, pendingJumpPromptId, scrollToPromptElement]);

  useEffect(() => {
    if (!pendingEntryId || loading || !pageState) {
      return;
    }

    const entryLoaded = items.some((item) => item.id === pendingEntryId);
    if (!entryLoaded) {
      if (pageState.hasMore) {
        void loadUntilEntry(pendingEntryId);
      } else {
        setPendingEntryId(null);
      }
      return;
    }

    const containingGroup = messageGroups.find(
      (group) =>
        group.type === "thinking" &&
        group.messages.some((message) => message.id === pendingEntryId),
    );
    if (containingGroup && !expandedGroups.has(containingGroup.id)) {
      setExpandedGroups((previous) => {
        if (previous.has(containingGroup.id)) {
          return previous;
        }
        const next = new Set(previous);
        next.add(containingGroup.id);
        return next;
      });
      return;
    }

    let attempts = 0;
    let frame = 0;
    const tryScroll = () => {
      if (scrollToEntryElement(pendingEntryId, true)) {
        setPendingEntryId(null);
        return;
      }
      attempts += 1;
      if (attempts < 10) {
        frame = requestAnimationFrame(tryScroll);
      } else {
        setPendingEntryId(null);
      }
    };
    frame = requestAnimationFrame(tryScroll);

    return () => {
      cancelAnimationFrame(frame);
    };
  }, [
    expandedGroups,
    items,
    loadUntilEntry,
    loading,
    messageGroups,
    pageState,
    pendingEntryId,
    scrollToEntryElement,
  ]);

  useEffect(() => {
    if (!pendingScrollToTop) {
      return;
    }
    if (items.length === 0) {
      setPendingScrollToTop(false);
      return;
    }

    const frame = requestAnimationFrame(() => {
      const container = messagesContainerRef.current;
      if (container) {
        container.scrollTop = 0;
      }
      setPendingScrollToTop(false);
    });

    return () => {
      cancelAnimationFrame(frame);
    };
  }, [items, pendingScrollToTop]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) {
      return;
    }

    let frame: number | null = null;
    const scheduleUpdate = () => {
      if (frame !== null) {
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = null;
        updateActivePromptFromScroll();
      });
    };

    container.addEventListener("scroll", scheduleUpdate, { passive: true });
    scheduleUpdate();

    return () => {
      container.removeEventListener("scroll", scheduleUpdate);
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
    };
  }, [items, updateActivePromptFromScroll]);

  const toggleGroup = useCallback((groupId: string) => {
    setExpandedGroups((previous) => {
      const next = new Set(previous);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  }, []);

  // Jump to newest messages on session change, and preserve scroll after loading earlier messages.
  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) {
      return;
    }
    if (scrollToBottomRef.current && items.length > 0) {
      scrollToBottomRef.current = false;
      requestAnimationFrame(() => {
        container.scrollTop = container.scrollHeight;
      });
      return;
    }
    if (previousScrollHeightRef.current > 0) {
      const newScrollHeight = container.scrollHeight;
      const scrollDiff = newScrollHeight - previousScrollHeightRef.current;

      requestAnimationFrame(() => {
        container.scrollTop = scrollDiff;
        previousScrollHeightRef.current = 0;
        isLoadingEarlierRef.current = false;
      });
    }
  }, [items]);

  // Handle scroll to top for auto-loading with debounce
  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;

    let scrollTimer: number | undefined;

    const onScroll = () => {
      // Clear previous timer
      if (scrollTimer !== undefined) {
        window.clearTimeout(scrollTimer);
      }

      // Debounce scroll event
      scrollTimer = window.setTimeout(() => {
        if (isLoadingEarlierRef.current || loading || !pageState?.hasMore) {
          return;
        }

        const { scrollTop } = container;
        // Trigger load when scrolled very close to top (within 50px)
        if (scrollTop < 50 && scrollTop >= 0) {
          isLoadingEarlierRef.current = true;
          void loadEarlier();
        }
      }, 150);
    };

    container.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      container.removeEventListener("scroll", onScroll);
      if (scrollTimer !== undefined) {
        window.clearTimeout(scrollTimer);
      }
    };
  }, [loading, pageState?.hasMore, loadEarlier]);

  return (
    <section className="chat-view-shell">
      <div className="chat-transcript-body">
        <div className="chat-messages" ref={messagesContainerRef}>
          {pageState?.hasMore ? (
            <div className="load-more">
              <button className="btn-sm" onClick={() => void loadEarlier()} type="button">
                {loading
                  ? tt("loading")
                  : `${tt("loadEarlierMessages")} (${Math.min(hiddenOlderCount, pageState.pageSize)})`}
              </button>
            </div>
          ) : null}

          {error ? <div className="error-banner transcript-error">{error}</div> : null}
          {!loading && items.length === 0 ? (
            <div className="empty-note">{tt("noTranscript")}</div>
          ) : null}

          <div className="messages-container">
            {messageGroups.map((group) => {
              if (group.type === "thinking") {
                return (
                  <ThinkingChain
                    expanded={expandedGroups.has(group.id)}
                    flashEntryId={flashEntry?.id}
                    group={group}
                    highlightEntryId={searchHighlight?.entryId}
                    highlightQuery={searchHighlight?.query}
                    key={group.id}
                    onPreviewAttachment={setPreviewedAttachment}
                    onToggle={() => toggleGroup(group.id)}
                    uiLanguage={props.uiLanguage}
                  />
                );
              }

              return group.messages.map((item) => {
                const isFlashing = flashEntry?.id === item.id;

                return (
                  <article
                    className={isFlashing ? "message-turn prompt-jump-flash" : "message-turn"}
                    data-entry-id={item.id}
                    data-prompt-id={item.role === "user" ? item.id : undefined}
                    data-role={item.role}
                    key={item.id}
                  >
                    <MarkdownMessage
                      attachments={item.attachments}
                      content={item.content}
                      highlightQuery={
                        searchHighlight?.entryId === item.id ? searchHighlight.query : undefined
                      }
                      onPreviewAttachment={setPreviewedAttachment}
                      uiLanguage={props.uiLanguage}
                    />
                  </article>
                );
              });
            })}
          </div>
        </div>

        {minimapLayout.minimapHidden ? (
          <button
            aria-controls="prompt-minimap-panel"
            aria-expanded={false}
            aria-label={tt("minimapShow")}
            className="prompt-minimap-restore"
            onClick={minimapLayout.showMinimap}
            title={tt("minimapShow")}
            type="button"
          >
            <svg
              aria-hidden="true"
              className="prompt-minimap-icon"
              focusable="false"
              viewBox="0 0 20 20"
            >
              <rect height="13" rx="2" width="15" x="2.5" y="3.5" />
              <path d="M12 3.5v13M7.5 8l2 2-2 2" />
            </svg>
            <span>{tt("minimapTitle")}</span>
          </button>
        ) : (
          <>
            <div
              aria-controls="prompt-minimap-panel"
              aria-label={tt("minimapResize")}
              aria-orientation="vertical"
              aria-valuemax={PROMPT_MINIMAP_MAX_WIDTH}
              aria-valuemin={PROMPT_MINIMAP_MIN_WIDTH}
              aria-valuenow={minimapLayout.minimapWidth}
              className="prompt-minimap-splitter"
              onKeyDown={minimapLayout.handleMinimapSplitterKeyDown}
              onPointerDown={minimapLayout.startMinimapResize}
              role="separator"
              tabIndex={0}
            />
            <UserPromptMinimap
              activePromptId={activePromptId}
              items={promptItems}
              jumpingPromptId={jumpingPromptId}
              loading={promptsLoading}
              onHide={minimapLayout.hideMinimap}
              onHighlightPrompt={handleHighlightPrompt}
              onJumpToPrompt={handleJumpToPrompt}
              onScrollToTop={handleScrollToTop}
              uiLanguage={props.uiLanguage}
              width={minimapLayout.minimapWidth}
            />
          </>
        )}
      </div>

      {previewedAttachment ? (
        <ImageLightbox
          attachment={previewedAttachment}
          onClose={() => setPreviewedAttachment(null)}
          uiLanguage={props.uiLanguage}
        />
      ) : null}
    </section>
  );
}
