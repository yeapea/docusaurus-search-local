import * as Comlink from "comlink";
import lunr from "lunr";
import { searchIndexUrl, language } from "../utils/proxiedGeneratedConstants";
import { tokenize } from "../utils/tokenize";
import { smartQueries } from "../utils/smartQueries";
import { wordsPastStem } from "../utils/wordsPastStem";
import { nameParts } from "../../shared/nameParts";
import {
  MatchMetadata,
  QueryTerm,
  WrappedIndex,
  SearchResult,
  SearchDocument,
  InitialSearchResult,
  SearchDocumentType,
} from "../../shared/interfaces";
import { sortSearchResults } from "../utils/sortSearchResults";
import { processTreeStatusOfSearchResults } from "../utils/processTreeStatusOfSearchResults";

interface SerializedIndex {
  documents: SearchDocument[];
  index: {
    invertedIndex: [string][];
  };
}

interface IndexesData {
  wrappedIndexes: WrappedIndex[];
}

const cache = new Map<string, Promise<IndexesData>>();

/**
 * Get what a query is looked up as in an index: as it is, and with each word
 * that its last one may become where that is unfinished.
 */
function* lookups(
  term: QueryTerm,
  wrappedIndex: WrappedIndex
): Generator<QueryTerm> {
  yield term;
  const last = term[term.length - 1];
  if (last.wildcard === lunr.Query.wildcard.TRAILING && !last.editDistance) {
    for (const value of wordsPastStem(last.value, wrappedIndex)) {
      yield [
        ...term.slice(0, -1),
        { ...last, value, wildcard: lunr.Query.wildcard.NONE },
      ];
    }
  }
}

export class SearchWorker {
  async fetchIndexes(baseUrl: string, searchContext: string): Promise<void> {
    await this.lowLevelFetchIndexes(baseUrl, searchContext);
  }

  async lowLevelFetchIndexes(
    baseUrl: string,
    searchContext: string
  ): Promise<IndexesData> {
    const cacheKey = `${baseUrl}${searchContext}`;
    let promise = cache.get(cacheKey);
    if (!promise) {
      promise = legacyFetchIndexes(baseUrl, searchContext);
      cache.set(cacheKey, promise);
      // An index that did not load is not kept, so the next search asks again.
      promise.catch(() => {
        cache.delete(cacheKey);
      });
    }
    return promise;
  }

  async search(
    baseUrl: string,
    searchContext: string,
    input: string,
    limit: number
  ): Promise<SearchResult[]> {
    const rawTokens = tokenize(input, language);
    const results = await this.searchTokens(
      baseUrl,
      searchContext,
      rawTokens,
      limit
    );
    if (results.length > 0) {
      return results;
    }

    // A name made of several words may stand in the documents in another form,
    // `charge($order)` for `charge($user)`, so a search that finds nothing is tried
    // again with the words of its names. While it finds anything, the pages that only
    // hold those words somewhere stay out of the results.
    const words = rawTokens.flatMap((token) => {
      const parts = nameParts(token);
      return parts.length > 0 ? parts.map(({ text }) => text) : token;
    });
    return words.join(" ") === rawTokens.join(" ")
      ? results
      : this.searchTokens(baseUrl, searchContext, words, limit);
  }

  async searchTokens(
    baseUrl: string,
    searchContext: string,
    rawTokens: string[],
    limit: number
  ): Promise<SearchResult[]> {
    if (rawTokens.length === 0) {
      return [];
    }

    const { wrappedIndexes } = await this.lowLevelFetchIndexes(
      baseUrl,
      searchContext
    );

    const queries = smartQueries(rawTokens);
    const results: InitialSearchResult[] = [];

    search: for (const { term, tokens } of queries) {
      for (const wrappedIndex of wrappedIndexes) {
        const { documents, index, type } = wrappedIndex;
        for (const words of lookups(term, wrappedIndex)) {
          results.push(
            ...index
              .query((query) => {
                for (const item of words) {
                  query.term(item.value, {
                    wildcard: item.wildcard,
                    presence: item.presence,
                    ...(item.editDistance
                      ? { editDistance: item.editDistance }
                      : null),
                  });
                }
              })
              .slice(0, limit)
              // Remove duplicated results.
              .filter(
                (result) =>
                  !results.some(
                    (item) => item.document.i.toString() === result.ref
                  )
              )
              .slice(0, limit - results.length)
              .map((result) => {
                const document = documents.find(
                  (doc) => doc.i.toString() === result.ref
                ) as SearchDocument;
                return {
                  document,
                  type,
                  page:
                    type !== SearchDocumentType.Title &&
                    wrappedIndexes[0].documents.find(
                      (doc) => doc.i === document.p
                    ),
                  metadata: result.matchData.metadata as MatchMetadata,
                  tokens,
                  score: result.score,
                };
              })
          );
          if (results.length >= limit) {
            break search;
          }
        }
      }
    }

    sortSearchResults(results);

    processTreeStatusOfSearchResults(results);

    return results as SearchResult[];
  }
}

async function legacyFetchIndexes(baseUrl: string, searchContext: string) {
  const url = `${baseUrl}${searchIndexUrl.replace(
    "{dir}",
    searchContext ? `-${searchContext.replace(/\//g, "-")}` : ""
  )}`;

  // Catch potential attacks.
  const fullUrl = new URL(url, location.origin);
  if (fullUrl.origin !== location.origin) {
    throw new Error("Unexpected version url");
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`The search index was answered with ${response.status}`);
  }
  const json = (await response.json()) as SerializedIndex[];

  const wrappedIndexes: WrappedIndex[] = json.map(
    ({ documents, index }, type) => ({
      type: type as SearchDocumentType,
      documents,
      index: lunr.Index.load(index),
    })
  );

  return { wrappedIndexes };
}

Comlink.expose(SearchWorker);
