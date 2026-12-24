import * as Comlink from "comlink";
import lunr from "lunr";
import { searchIndexUrl, language } from "../utils/proxiedGeneratedConstants";
import { tokenize } from "../utils/tokenize";
import { smartQueries } from "../utils/smartQueries";
import { addWord, createLookup } from "../utils/createLookup";
import { nameParts } from "../../shared/nameParts";
import {
  MatchMetadata,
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

export class SearchWorker {
  async ready(): Promise<void> {
    // The answer alone says that the script of the worker runs.
  }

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
    const lookups = wrappedIndexes.map(createLookup);

    search: for (const { term, tokens } of queries) {
      for (const [at, { documents, index, type }] of wrappedIndexes.entries()) {
        for (const words of lookups[at].formsOf(term)) {
          if (!lookups[at].findsMore(words, results)) {
            continue;
          }
          results.push(
            ...index
              .query((query) => {
                for (const item of words) {
                  addWord(query, item);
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

/** How long a request for an index has without an answer until another joins it. */
const NEXT_REQUEST_MS = 10_000;

/** How many requests there are for one index at most. */
const MOST_REQUESTS = 3;

/**
 * Ask for an index. A request can stay without an answer and without an error: WebKit
 * leaves one so now and then after another whose connection was cut. A search would
 * wait for it for good. So another request joins one that has brought nothing for a
 * while, and the first index to come counts. A request that fails beside another one
 * is not the end, since the other can just be slow. The failure of the last one is.
 *
 * Every request after the first goes past the cache of the browser. Chrome holds a
 * request back for up to 20 seconds while another one for the same address waits for
 * its answer, in case that answer can be used for both.
 */
async function request(url: string): Promise<Response> {
  const open = new Set<AbortController>();
  let asked = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Response>((resolve, reject) => {
      const ask = (): void => {
        const controller = new AbortController();
        open.add(controller);
        asked += 1;
        const last = asked === MOST_REQUESTS;
        fetch(url, {
          signal: controller.signal,
          cache: asked === 1 ? "default" : "reload",
        })
          .then((response) => {
            if (!response.ok) {
              throw new Error(
                `The search index was answered with ${response.status}`
              );
            }
            // Its body is still to be read, so it is not among those given up.
            open.delete(controller);
            resolve(response);
          })
          .catch((error) => {
            open.delete(controller);
            if (last || open.size === 0) {
              reject(error);
            }
          });
        if (!last) {
          next = setTimeout(ask, NEXT_REQUEST_MS);
        }
      };
      ask();
    });
  } finally {
    clearTimeout(next);
    open.forEach((controller) => controller.abort());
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

  const response = await request(url);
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

// An object, not the class. A page would speak with that through a MessagePort, which
// can be closed while the page is open (see searchByWorker.ts).
Comlink.expose(new SearchWorker());
