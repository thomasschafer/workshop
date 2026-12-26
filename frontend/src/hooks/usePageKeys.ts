import { useEffect } from "preact/hooks";

/** Whether typing goes somewhere, such as a field or the code, so a key isn't a shortcut. */
function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, select, .cm-editor") !== null)
  );
}

/**
 * Presses the button on the page whose `data-key` is the key pressed, such as `1` for the first
 * of some choices, or `Space`. The buttons show their keys on a computer. Keys typed into a
 * field, with a modifier, or while a dialog's open are left alone, as is Space on a button that
 * has the focus, which presses that one.
 */
export function usePageKeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (typing(event.target)) return;
      if (event.key === " " && event.target instanceof HTMLButtonElement) return;
      if (document.querySelector('[role="dialog"]')) return;
      const key = event.key === " " ? "Space" : event.key;
      const button = [...document.querySelectorAll<HTMLButtonElement>("button[data-key]")].find(
        (b) => b.dataset.key === key && !b.disabled && b.offsetParent !== null,
      );
      if (!button) return;
      event.preventDefault();
      button.click();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
