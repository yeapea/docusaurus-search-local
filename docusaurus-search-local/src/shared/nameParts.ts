/**
 * A word: letters, digits and underscores, and an apostrophe between two of
 * them, as in `don't`.
 */
const WORD = /[\p{L}\p{M}\p{N}_]+(?:['’][\p{L}\p{M}\p{N}_]+)*/gu;

const LETTER = /\p{L}/u;

export interface NamePart {
  /** The part itself. */
  text: string;

  /** Where the part begins in the name. */
  index: number;
}

/**
 * Get the parts of a name made of several words, such as `billing` and
 * `tax_id` for `billing.tax_id`. A single letter and a number are no part,
 * such as those of `e.g.` and `8.4`.
 *
 * @param name - A word of a document or of the search input.
 *
 * @returns The parts in their order, none for a single word.
 */
export function nameParts(name: string): NamePart[] {
  const words = Array.from(name.matchAll(WORD), (match) => ({
    text: match[0],
    index: match.index as number,
  }));
  return words.length > 1
    ? words.filter(({ text }) => text.length > 1 && LETTER.test(text))
    : [];
}
