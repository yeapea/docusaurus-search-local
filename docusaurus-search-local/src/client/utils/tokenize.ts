import lunr from "lunr";

/** What stands around a word and is no letter, digit or underscore. */
const MARKS_AROUND = /^[^\p{L}\p{M}\p{N}_]+|[^\p{L}\p{M}\p{N}_]+$/gu;

/**
 * Split a sentence to tokens.
 *
 * @param text - Text to be tokenized.
 * @param language - Languages used.
 *
 * @returns Tokens.
 */
export function tokenize(text: string, language: string[]): string[] {
  // Some languages have their own tokenizer.
  if (language.length === 1 && ["ja", "jp", "th"].includes(language[0])) {
    return ((lunr as any)[language[0]] as typeof lunr)
      .tokenizer(text)
      .map((token) => token.toString());
  }

  // The index holds a word without the marks around it, `charge` for
  // `charge()`, so a searched word is read without them as well.
  return (text.toLowerCase().match(/[^-\s]+/g) || [])
    .map((word) => word.replace(MARKS_AROUND, ""))
    .filter((word) => word.length > 0);
}
