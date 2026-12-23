import lunr from "lunr";
import { SmartQuery, SmartTerm } from "../../shared/interfaces";
import { smartTerms } from "./smartTerms";
import {
  language,
  removeDefaultStopWordFilter,
  fuzzyMatchingDistance,
} from "./proxiedGeneratedConstants";

/**
 * The longest word that is searched with a mistake in it as well. For each such
 * word lunr builds every form with one, and their number grows with the square of
 * its length. A longer word is not typed, it is pasted: a token, or JSON without
 * spaces.
 */
const MAX_LENGTH_WITH_MISTAKES = 100;

/**
 * Get all possible queries for a list of tokens.
 *
 * @param tokens - Tokens of the search input.
 *
 * @returns A smart query list.
 */
export function smartQueries(tokens: string[]): SmartQuery[] {
  const terms = smartTerms(tokens);

  // The last token of a term maybe incomplete while user is typing.
  for (const term of terms) {
    term[term.length - 1].maybeTyping = true;
  }

  // The index holds no stop words, but it holds the stems of other words, and
  // some read like a stop word: `yours` is kept as `your`, `one` as `on`. So
  // stop words are left out wherever another word remains.
  const stopWordPipelines: lunr.PipelineFunction[] = [];
  for (const lang of language) {
    if (lang === "en") {
      if (!removeDefaultStopWordFilter.includes(lang)) {
        stopWordPipelines.unshift(lunr.stopWordFilter);
      }
    } else {
      const lunrLang = (lunr as any)[lang] as typeof lunr;
      if (
        lunrLang.stopWordFilter &&
        !removeDefaultStopWordFilter.includes(lang)
      ) {
        stopWordPipelines.unshift(lunrLang.stopWordFilter);
      }
    }
  }

  const withoutStopWords = (term: SmartTerm) =>
    stopWordPipelines.reduce(
      (term, p) =>
        term.filter((item) =>
          (p as unknown as (str: string) => string | undefined)(item.value)
        ),
      term
    );
  const refinedTerms = terms.map(withoutStopWords);

  const finishedTerms = terms.map((term, index) =>
    refinedTerms[index].length > 0 ? refinedTerms[index] : term
  );
  // The last word stays while it may be unfinished: `a` may become `api`.
  const unfinishedTerms = terms.map((term) =>
    withoutStopWords(term.slice(0, -1)).concat(term.slice(-1))
  );

  // Also try to add extra terms which miss one of the searched tokens,
  // when the term contains 3 or more tokens,
  // to improve the search precision.
  const extraTerms: SmartTerm[] = [];
  for (const term of refinedTerms) {
    if (term.length > 2) {
      for (let i = term.length - 1; i >= 0; i -= 1) {
        extraTerms.push(term.slice(0, i).concat(term.slice(i + 1)));
      }
    }
  }

  const distance = Math.max(0, fuzzyMatchingDistance);
  return getDistanceMatrix(finishedTerms, unfinishedTerms, distance).concat(
    getDistanceMatrix(extraTerms, extraTerms, distance)
  );
}

function getQueriesMaybeTyping(
  finishedTerms: SmartTerm[],
  unfinishedTerms: SmartTerm[],
  editDistance: number
): SmartQuery[] {
  return termsToQueries(finishedTerms, editDistance).concat(
    termsToQueries(
      // Ignore terms whose last token already has a trailing wildcard,
      // or the last token is not `maybeTyping`.
      unfinishedTerms.filter((term) => {
        const token = term[term.length - 1];
        return !token.trailing && token.maybeTyping;
      }),
      editDistance,
      true
    )
  );
}

function termsToQueries(
  terms: SmartTerm[],
  editDistance: number,
  maybeTyping?: boolean
): SmartQuery[] {
  return terms.flatMap((term) => {
    const query = {
      tokens: term.map((item) => item.value),
      term: term.map((item) => {
        // The last token of a term maybe incomplete while user is typing.
        // So append more queries with trailing wildcard added.
        const trailing = maybeTyping
          ? item.trailing || item.maybeTyping
          : item.trailing;
        const distance =
          editDistance > 0 &&
          item.value.length > editDistance &&
          item.value.length <= MAX_LENGTH_WITH_MISTAKES
            ? editDistance
            : undefined;
        return {
          value: item.value,
          presence: lunr.Query.presence.REQUIRED,
          wildcard: trailing
            ? lunr.Query.wildcard.TRAILING
            : lunr.Query.wildcard.NONE,
          editDistance: distance,
        };
      }),
    };

    // Ignore queries that all terms ignored edit distance due to too short or too
    // long tokens.
    if (editDistance && query.term.every((item) => !item.editDistance)) {
      return [];
    }

    return query;
  });
}

function getDistanceMatrix(
  finishedTerms: SmartTerm[],
  unfinishedTerms: SmartTerm[],
  distance: number
) {
  return Array.from({ length: distance + 1 }, (_, i) =>
    getQueriesMaybeTyping(finishedTerms, unfinishedTerms, i)
  ).flat();
}
