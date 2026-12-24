import type { KeyboardEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { UiLanguage } from "../../i18n.js";
import { t } from "../../i18n.js";
import type { UserPromptItem } from "./prompt-minimap-utils.js";
import { cyclePromptId, filterUserPromptItems } from "./prompt-minimap-utils.js";

export function UserPromptMinimap(props: {
  activePromptId: string | null;
  items: UserPromptItem[];
  jumpingPromptId: string | null;
  loading: boolean;
  onHide: () => void;
  onHighlightPrompt: (id: string) => void;
  onJumpToPrompt: (id: string) => void;
  onScrollToTop: () => void;
  uiLanguage: UiLanguage;
  width: number;
}) {
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const filteredItems = useMemo(
    () => filterUserPromptItems(props.items, query),
    [props.items, query],
  );
  const activeVisibleId = filteredItems.some((item) => item.id === props.activePromptId)
    ? props.activePromptId
    : null;
  const tt = (key: Parameters<typeof t>[1]) => t(props.uiLanguage, key);

  useEffect(() => {
    if (!activeVisibleId) {
      return;
    }

    const list = listRef.current;
    if (!list) {
      return;
    }

    const buttons = list.querySelectorAll<HTMLButtonElement>("button[data-prompt-id]");
    for (const button of buttons) {
      if (button.dataset.promptId === activeVisibleId) {
        button.scrollIntoView({ block: "nearest" });
        break;
      }
    }
  }, [activeVisibleId, filteredItems]);

  const handleFilterKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const nextId = cyclePromptId(
        filteredItems.map((item) => item.id),
        props.activePromptId,
        event.key === "ArrowDown" ? "next" : "prev",
      );
      if (nextId) {
        props.onHighlightPrompt(nextId);
      }
      return;
    }

    if (event.key === "Enter") {
      const targetId = activeVisibleId ?? filteredItems[0]?.id;
      if (targetId) {
        event.preventDefault();
        props.onJumpToPrompt(targetId);
      }
    }
  };

  return (
    <aside
      aria-label={tt("minimapTitle")}
      className="prompt-minimap"
      id="prompt-minimap-panel"
      style={{ flexBasis: `${props.width}px`, width: `${props.width}px` }}
    >
      <div className="prompt-minimap-header">
        <div className="prompt-minimap-heading">
          <div className="prompt-minimap-heading-main">
            <span className="prompt-minimap-title">{tt("minimapTitle")}</span>
            <span
              className="prompt-minimap-count"
              title={`${props.items.length} ${tt("minimapPromptCount")}`}
            >
              {props.items.length}
            </span>
          </div>
          <button
            aria-controls="prompt-minimap-panel"
            aria-expanded={true}
            aria-label={tt("minimapHide")}
            className="prompt-minimap-icon-button"
            onClick={props.onHide}
            title={tt("minimapHide")}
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
          </button>
        </div>
      </div>

      <div className="prompt-minimap-filter">
        <input
          aria-label={tt("minimapFilterPlaceholder")}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleFilterKeyDown}
          placeholder={tt("minimapFilterPlaceholder")}
          type="search"
          value={query}
        />
        <button
          aria-label={tt("minimapScrollToTop")}
          className="prompt-minimap-toolbar-button"
          onClick={props.onScrollToTop}
          title={tt("minimapScrollToTop")}
          type="button"
        >
          <svg
            aria-hidden="true"
            className="prompt-minimap-icon"
            focusable="false"
            viewBox="0 0 20 20"
          >
            <path d="M10 15V6M6.5 9.5 10 6l3.5 3.5M4 4h12" />
          </svg>
        </button>
      </div>

      <div className="prompt-minimap-list" ref={listRef}>
        {props.loading && props.items.length === 0 ? (
          <div className="prompt-minimap-empty">{tt("loading")}</div>
        ) : filteredItems.length === 0 ? (
          <div className="prompt-minimap-empty">
            {props.items.length === 0 ? tt("minimapNoPrompts") : tt("minimapNoMatches")}
          </div>
        ) : (
          filteredItems.map((item) => {
            const isActive = item.id === props.activePromptId;
            const isJumping = item.id === props.jumpingPromptId;
            const displayText = item.previewText || tt("imageAttachment");

            return (
              <button
                aria-current={isActive ? "true" : undefined}
                aria-label={`${tt("minimapJumpToPrompt")}: ${displayText}`}
                className={
                  isActive
                    ? "prompt-minimap-item active"
                    : isJumping
                      ? "prompt-minimap-item jumping"
                      : "prompt-minimap-item"
                }
                data-prompt-id={item.id}
                key={item.id}
                onClick={() => props.onJumpToPrompt(item.id)}
                title={displayText}
                type="button"
              >
                <span className="prompt-minimap-item-text">{displayText}</span>
              </button>
            );
          })
        )}
      </div>

      <div className="prompt-minimap-footer">{tt("minimapKeyboardHint")}</div>
    </aside>
  );
}
