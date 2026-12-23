import { RefObject, useEffect } from "react";
import styles from "./SearchBar.module.css";

/** How far an arrow key goes in the list. */
const STEPS: Record<string, number | undefined> = { ArrowDown: 1, ArrowUp: -1 };

/** The list autocomplete.js has put below a field, or null where it has put none. */
export function listOf(field: HTMLInputElement): HTMLElement | null {
  return document.getElementById(field.getAttribute("aria-owns") ?? "");
}

/** Whether a list is on screen. autocomplete.js hides one that has nothing to show. */
export function isShown(list: HTMLElement | null): list is HTMLElement {
  return list !== null && list.style.display !== "none";
}

/** Where on the screen a mouse is. */
function placeOf(event: MouseEvent): string {
  return `${event.screenX},${event.screenY}`;
}

/** The entry of a list its cursor is on, which Enter opens, or null for none. */
export function entryUnderCursor(list: HTMLElement | null): HTMLElement | null {
  return list?.querySelector<HTMLElement>(`.${styles.cursor}`) ?? null;
}

// These two do to an entry what autocomplete.js does to a suggestion.
function takeCursorOff(list: HTMLElement | null): void {
  const entry = entryUnderCursor(list);
  entry?.classList.remove(styles.cursor);
  entry?.removeAttribute("aria-selected");
}

function putCursorOn(
  entry: HTMLElement,
  list: HTMLElement,
  field: HTMLInputElement
): void {
  takeCursorOff(list);
  entry.classList.add(styles.cursor);
  entry.setAttribute("aria-selected", "true");
  field.setAttribute("aria-activedescendant", entry.id);
}

/**
 * Lead the cursor of the list below a field where autocomplete.js does not lead it the
 * way a reader expects. Capturing on the window runs before the library's listeners.
 */
export function useListCursor(
  fieldRef: RefObject<HTMLInputElement | null>
): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const field = fieldRef.current;
      if (
        !field ||
        event.target !== field ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      const list = listOf(field);

      if (event.key === "Tab") {
        // autocomplete.js takes a plain Tab as picking the suggestion under its
        // cursor and goes to that page. Without a cursor the Tab moves the focus on,
        // and leaving the field closes the list.
        takeCursorOff(list);
        return;
      }

      const step = STEPS[event.key];
      // While a word is composed, the keys go through what the input method offers.
      if (!step || event.isComposing || !isShown(list)) {
        return;
      }
      const entries = Array.from(
        list.querySelectorAll<HTMLElement>('[role="option"]')
      );
      if (entries.length === 0) {
        return;
      }
      // autocomplete.js goes through the suggestions alone. The link below them is an
      // entry as well, and a reader without a mouse has no other way to it.
      event.preventDefault();
      event.stopPropagation();
      const at = entries.findIndex((entry) =>
        entry.classList.contains(styles.cursor)
      );
      // From no entry, the keys go to the first one or to the last one.
      const from = at === -1 && step === -1 ? 0 : at;
      const next = entries[(from + step + entries.length) % entries.length];
      putCursorOn(next, list, field);
      next.scrollIntoView({ block: "nearest" });
    };

    // Where the mouse last moved to, and whether the list has moved under it since.
    let mouseAt = "";
    let listMoved = false;

    const onMouseCross = (event: MouseEvent): void => {
      // A browser reports a suggestion as entered or left as well when the list comes
      // up or scrolls under a mouse at rest. autocomplete.js would take the cursor
      // there, away from the first suggestion or from the one the keys have reached.
      const field = fieldRef.current;
      if (
        field &&
        (mouseAt === "" || mouseAt === placeOf(event)) &&
        listOf(field)?.contains(event.target as Node)
      ) {
        event.stopPropagation();
        listMoved = true;
      }
    };

    const onMouseMove = (event: MouseEvent): void => {
      if (mouseAt === placeOf(event)) {
        return;
      }
      mouseAt = placeOf(event);
      if (!listMoved) {
        return;
      }
      listMoved = false;
      // The reader takes the mouse, so the cursor goes to the suggestion it is on.
      const field = fieldRef.current;
      const list = field && listOf(field);
      const suggestion =
        event.target instanceof Element &&
        event.target.closest<HTMLElement>(`.${styles.suggestion}`);
      if (field && list && suggestion && list.contains(suggestion)) {
        putCursorOn(suggestion, list, field);
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mouseover", onMouseCross, true);
    window.addEventListener("mouseout", onMouseCross, true);
    window.addEventListener("mousemove", onMouseMove, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mouseover", onMouseCross, true);
      window.removeEventListener("mouseout", onMouseCross, true);
      window.removeEventListener("mousemove", onMouseMove, true);
    };
  }, [fieldRef]);
}
