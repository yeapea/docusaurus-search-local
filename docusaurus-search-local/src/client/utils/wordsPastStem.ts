import { MetadataPosition, WrappedIndex } from "../../shared/interfaces";
import { language } from "./proxiedGeneratedConstants";
import { tokenize } from "./tokenize";

/** The part of a loaded index that says where its words stand. */
interface PlacesOfWords {
  invertedIndex: {
    [stem: string]: {
      t: { [ref: string]: { position: MetadataPosition[] } };
    };
  };
}

/** Take the accents off a word, and write `ß` as the German stemmer does. */
function withoutAccents(word: string): string {
  return word.normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss");
}

/**
 * Get the words of an index that an unfinished word may become and does not
 * find by its beginning.
 *
 * The index keeps a word by its stem, `configuration` as `configur`. So the
 * letters typed of it find it up to there, and nothing in the index begins with
 * `configurat`. A stem is the beginning of its word, but for accents, as with
 * `ander` for `änderung`, and in some cases for its last letter, as with `scale`
 * for `scaling`. The text at its places says which words it stands for. A word
 * whose stem differs in more is found once it is finished.
 *
 * @param typed - The letters typed of the word, in lower case.
 * @param beginnings - What the index is searched for by their beginning already.
 * @param wrappedIndex - The index with its documents.
 *
 * @returns One word for each stem.
 */
export function wordsPastStem(
  typed: string,
  beginnings: string[],
  { documents, index }: WrappedIndex
): string[] {
  const { invertedIndex } = index as unknown as PlacesOfWords;
  const letters = withoutAccents(typed);
  // An index can have tens of thousands of stems, and a stemmer adds an accent to the
  // last letter alone, as the Turkish one makes `uç` of `ucunda`. A stem of more than
  // two letters is read without its last one, so it stays as it is for letters that
  // have no accent either.
  const plain = letters === typed;
  const stems = Object.keys(invertedIndex).filter((stem) => {
    if (beginnings.some((beginning) => stem.startsWith(beginning))) {
      return false;
    }
    const start = plain && stem.length > 2 ? stem : withoutAccents(stem);
    return letters.startsWith(start.length > 2 ? start.slice(0, -1) : start);
  });
  const texts = new Map(documents.map(({ i, t }) => [i.toString(), t]));

  return stems.flatMap((stem) => {
    for (const [ref, { position }] of Object.entries(invertedIndex[stem].t)) {
      const text = texts.get(ref) as string;
      for (const [start, length] of position) {
        const [word] = tokenize(text.slice(start, start + length), language);
        if (word?.startsWith(typed)) {
          return word;
        }
      }
    }
    return [];
  });
}
