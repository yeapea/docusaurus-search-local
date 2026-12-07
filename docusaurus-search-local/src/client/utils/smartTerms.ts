import { SmartTerm } from "../../shared/interfaces";

const MAX_TERMS = 12;

/**
 * Get the terms for a list of tokens. Each token is one term, a token of
 * Chinese characters as well, and at most `MAX_TERMS` of them are kept.
 *
 * @param tokens - Tokens of the search input.
 *
 * @returns A smart term list with one term.
 */
export function smartTerms(tokens: string[]): SmartTerm[] {
  return [tokens.slice(0, MAX_TERMS).map((token) => ({ value: token }))];
}
