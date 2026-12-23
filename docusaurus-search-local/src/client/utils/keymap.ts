import { isMacPlatform } from './platform';

export interface ParsedKeymap {
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

export function parseKeymap(keymap: string): ParsedKeymap {
  const parts = keymap.toLowerCase().split('+');
  const result: ParsedKeymap = {
    key: '',
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
  };

  // Detect if we're on Mac to handle 'mod' appropriately
  const isMac = isMacPlatform();

  for (const part of parts) {
    const trimmed = part.trim();
    switch (trimmed) {
      case 'ctrl':
        result.ctrl = true;
        break;
      case 'cmd':
        result.meta = true;
        break;
      case 'mod':
        if (isMac) {
          result.meta = true;
        } else {
          result.ctrl = true;
        }
        break;
      case 'alt':
        result.alt = true;
        break;
      case 'shift':
        result.shift = true;
        break;
      default:
        result.key = trimmed;
        break;
    }
  }

  return result;
}

/**
 * What a key of a keyboard for another script says: a letter, a digit, or a mark
 * that is put on a letter, such as a vowel sign.
 */
const ANOTHER_SCRIPT = /^(?!\d|\p{Script=Latin})[\p{L}\p{M}\p{N}]/u;

/**
 * The key of an event as a shortcut names it. A key counts by what it says, since a
 * keyboard such as Dvorak has its letters in other places. A keyboard for another script
 * says "л" or "κ" where a Latin one says "k", and there the key counts by its place.
 */
function getKey(event: KeyboardEvent): string {
  const key = event.key.toLowerCase();
  const place = /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code);
  return place && ANOTHER_SCRIPT.test(key) ? place[1].toLowerCase() : key;
}

export function matchesKeymap(event: KeyboardEvent, keymap: ParsedKeymap): boolean {
  return (
    !!event.key &&
    getKey(event) === keymap.key &&
    event.ctrlKey === keymap.ctrl &&
    event.altKey === keymap.alt &&
    event.shiftKey === keymap.shift &&
    event.metaKey === keymap.meta
  );
}

export function getKeymapHints(keymap: string, isMac: boolean): string[] {
  const parsedKeymap = parseKeymap(keymap);
  const hints: string[] = [];

  // Handle original keymap string to detect 'mod' for proper hint display
  const parts = keymap.toLowerCase().split('+').map(p => p.trim());
  const hasMod = parts.includes('mod');

  if (parsedKeymap.ctrl && !hasMod) {
    hints.push('ctrl');
  }
  if (parsedKeymap.meta && !hasMod) {
    hints.push(isMac ? '⌘' : 'cmd');
  }
  if (hasMod) {
    hints.push(isMac ? '⌘' : 'ctrl');
  }
  if (parsedKeymap.alt) {
    hints.push(isMac ? '⌥' : 'alt');
  }
  if (parsedKeymap.shift) {
    hints.push(isMac ? '⇧' : 'shift');
  }
  if (parsedKeymap.key) {
    hints.push(parsedKeymap.key.toUpperCase());
  }

  return hints;
}
