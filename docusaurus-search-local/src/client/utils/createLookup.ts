import lunr from "lunr";
import {
  InitialSearchResult,
  QueryTerm,
  QueryTermItem,
  WrappedIndex,
} from "../../shared/interfaces";
import { wordsPastStem } from "./wordsPastStem";

/** What lunr reads of a loaded index to answer a query. */
interface WordsOfIndex {
  fields: string[];
  pipeline: lunr.Pipeline;
  tokenSet: lunr.TokenSet;
  invertedIndex: {
    [word: string]: { [field: string]: { [ref: string]: unknown } };
  };
}

// The types of lunr leave this one out.
const { fromClause } = lunr.TokenSet as unknown as {
  fromClause: (clause: lunr.Query.Clause) => lunr.TokenSet;
};

/** Add a word to a query of lunr. */
export function addWord(
  query: lunr.Query,
  { value, wildcard, presence, editDistance, usePipeline }: QueryTermItem
): void {
  query.term(value, {
    wildcard,
    presence,
    ...(editDistance ? { editDistance } : null),
    ...(usePipeline === false ? { usePipeline } : null),
  });
}

/**
 * Get a view of an index, for one search, that looks up each word once.
 *
 * An input of many words makes many queries, since each word is left out in
 * turn, and a last word of a few letters stands for every word that begins with
 * them. lunr gathers all places of all these words anew for each query, also
 * where another word of it is nowhere, and in a large index that takes seconds.
 * Most of these queries have no result. The view says which ones have one.
 *
 * @param wrappedIndex - The index with its documents.
 */
export function createLookup(wrappedIndex: WrappedIndex) {
  const { fields, pipeline, tokenSet, invertedIndex } =
    wrappedIndex.index as unknown as WordsOfIndex;
  const holders = new Map<string, Set<string>>();
  const unfinished = new Map<string, QueryTermItem[]>();

  /** Get the refs of the documents that a word finds. */
  function holdersOf(item: QueryTermItem): Set<string> {
    const query = new lunr.Query(fields);
    addWord(query, item);
    const [clause] = query.clauses;
    const key = `${clause.term} ${clause.editDistance} ${clause.usePipeline}`;
    let refs = holders.get(key);
    if (!refs) {
      refs = new Set();
      const terms = clause.usePipeline
        ? pipeline.runString(clause.term)
        : [clause.term];
      for (const term of terms) {
        const words = tokenSet.intersect(fromClause({ ...clause, term }));
        for (const word of words.toArray()) {
          for (const field of fields) {
            for (const ref of Object.keys(invertedIndex[word][field])) {
              refs.add(ref);
            }
          }
        }
      }
      holders.set(key, refs);
    }
    return refs;
  }

  /**
   * Get what an unfinished word is looked up as besides.
   *
   * Some stemmers change it although it is unfinished. The French one makes
   * `élem` of `élém`, which `élément` does not begin with. So the word is looked
   * up as it stands as well, and as each word it may become.
   */
  function othersOf(item: QueryTermItem): QueryTermItem[] {
    const beginnings = pipeline
      .runString(`${item.value}*`)
      .map((term) => term.replace(/\*$/, ""));
    const others: QueryTermItem[] = [];
    if (!beginnings.includes(item.value)) {
      beginnings.push(item.value);
      others.push({ ...item, usePipeline: false });
    }
    return others.concat(
      wordsPastStem(item.value, beginnings, wrappedIndex).map((value) => ({
        ...item,
        value,
        wildcard: lunr.Query.wildcard.NONE,
      }))
    );
  }

  return {
    /**
     * Get what a query is asked as: as it is, and with what its last word is
     * looked up as besides where that is unfinished.
     */
    *formsOf(term: QueryTerm): Generator<QueryTerm> {
      yield term;
      const last = term[term.length - 1];
      if (
        last.wildcard === lunr.Query.wildcard.TRAILING &&
        !last.editDistance
      ) {
        let others = unfinished.get(last.value);
        if (!others) {
          others = othersOf(last);
          unfinished.set(last.value, others);
        }
        for (const other of others) {
          yield [...term.slice(0, -1), other];
        }
      }
    },

    /** Say whether all the words stand in a document that is no result yet. */
    findsMore(words: QueryTerm, results: InitialSearchResult[]): boolean {
      const all: Set<string>[] = [];
      for (const item of words) {
        const refs = holdersOf(item);
        if (refs.size === 0) {
          return false;
        }
        all.push(refs);
      }
      const known = new Set(
        results.map(({ document }) => document.i.toString())
      );
      const [fewest, ...others] = all.sort((a, b) => a.size - b.size);
      for (const ref of fewest) {
        if (!known.has(ref) && others.every((refs) => refs.has(ref))) {
          return true;
        }
      }
      return false;
    },
  };
}
