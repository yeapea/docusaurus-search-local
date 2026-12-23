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

/**
 * Get the words of an index that an unfinished word may become and does not
 * find by its beginning.
 *
 * The index keeps a word by its stem, `configuration` as `configur`. So the
 * letters typed of it find it up to there, and nothing in the index begins with
 * `configurat`. A stem is the beginning of its word, in some cases but for its
 * last letter, as with `scale` for `scaling`. The text at its places says which
 * words it stands for.
 *
 * @param typed - The letters typed of the word, in lower case.
 * @param wrappedIndex - The index with its documents.
 *
 * @returns One word for each stem.
 */
export function wordsPastStem(
  typed: string,
  { documents, index }: WrappedIndex
): string[] {
  const { invertedIndex } = index as unknown as PlacesOfWords;
  const stems = Object.keys(invertedIndex).filter(
    (stem) =>
      !stem.startsWith(typed) &&
      typed.startsWith(stem.length > 2 ? stem.slice(0, -1) : stem)
  );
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
