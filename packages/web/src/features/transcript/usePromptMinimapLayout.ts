import * as React from "react";

export const PROMPT_MINIMAP_MIN_WIDTH = 200;
export const PROMPT_MINIMAP_MAX_WIDTH = 480;
export const PROMPT_MINIMAP_DEFAULT_WIDTH = 256;
const PROMPT_MINIMAP_KEYBOARD_STEP = 24;
const PROMPT_MINIMAP_HIDDEN_KEY = "csm:promptMinimapHidden";
const PROMPT_MINIMAP_WIDTH_KEY = "csm:promptMinimapWidth";

export function clampPromptMinimapWidth(value: number): number {
  return Math.max(PROMPT_MINIMAP_MIN_WIDTH, Math.min(PROMPT_MINIMAP_MAX_WIDTH, Math.round(value)));
}

function readStoredNumber(key: string, fallback: number): number {
  const raw = window.localStorage.getItem(key);
  const parsed = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readStoredBoolean(key: string, fallback = false): boolean {
  const raw = window.localStorage.getItem(key);
  return raw === null ? fallback : raw === "true";
}

export function usePromptMinimapLayout() {
  const dragRef = React.useRef<{ startX: number; startWidth: number } | null>(null);
  const [minimapHidden, setMinimapHidden] = React.useState(() =>
    readStoredBoolean(PROMPT_MINIMAP_HIDDEN_KEY, false),
  );
  const [minimapWidth, setMinimapWidth] = React.useState(() =>
    clampPromptMinimapWidth(
      readStoredNumber(PROMPT_MINIMAP_WIDTH_KEY, PROMPT_MINIMAP_DEFAULT_WIDTH),
    ),
  );

  React.useEffect(() => {
    window.localStorage.setItem(PROMPT_MINIMAP_HIDDEN_KEY, String(minimapHidden));
  }, [minimapHidden]);

  React.useEffect(() => {
    window.localStorage.setItem(PROMPT_MINIMAP_WIDTH_KEY, String(minimapWidth));
  }, [minimapWidth]);

  React.useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) {
        return;
      }
      const delta = event.clientX - drag.startX;
      setMinimapWidth(clampPromptMinimapWidth(drag.startWidth - delta));
    };

    const handlePointerUp = () => {
      if (!dragRef.current) {
        return;
      }
      dragRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, []);

  const showMinimap = React.useCallback(() => {
    setMinimapHidden(false);
  }, []);

  const hideMinimap = React.useCallback(() => {
    setMinimapHidden(true);
  }, []);

  const startMinimapResize = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const sibling = event.currentTarget.nextElementSibling;
      const renderedWidth =
        sibling instanceof HTMLElement ? sibling.getBoundingClientRect().width : Number.NaN;
      const startWidth =
        Number.isFinite(renderedWidth) && renderedWidth > 0 ? renderedWidth : minimapWidth;
      dragRef.current = {
        startX: event.clientX,
        startWidth,
      };
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    },
    [minimapWidth],
  );

  const handleMinimapSplitterKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      switch (event.key) {
        case "ArrowLeft":
        case "ArrowUp":
          event.preventDefault();
          setMinimapWidth((value) => clampPromptMinimapWidth(value + PROMPT_MINIMAP_KEYBOARD_STEP));
          break;
        case "ArrowRight":
        case "ArrowDown":
          event.preventDefault();
          setMinimapWidth((value) => clampPromptMinimapWidth(value - PROMPT_MINIMAP_KEYBOARD_STEP));
          break;
        case "Home":
          event.preventDefault();
          setMinimapWidth(PROMPT_MINIMAP_MIN_WIDTH);
          break;
        case "End":
          event.preventDefault();
          setMinimapWidth(PROMPT_MINIMAP_MAX_WIDTH);
          break;
        default:
          break;
      }
    },
    [],
  );

  return {
    hideMinimap,
    minimapHidden,
    minimapWidth,
    showMinimap,
    startMinimapResize,
    handleMinimapSplitterKeyDown,
  };
}
