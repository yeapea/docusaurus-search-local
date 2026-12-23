/* eslint @typescript-eslint/no-var-requires: 0 */
import lunr from "lunr";
import {
  LunrWithMultiLanguage,
  MetadataPosition,
  ProcessedPluginOptions,
  SearchDocument,
  WrappedIndex,
} from "../../shared/interfaces";
import { LANGUAGES_NEED_WORDCUT } from "../../shared/constants";
import { nameParts } from "../../shared/nameParts";

let pluginInitialized = false;
let plugin: lunr.Builder.Plugin | undefined;

/**
 * Split a text into tokens as lunr does, and add the parts of a name made of
 * several words, each at its own place in the text.
 *
 * To lunr such a name is one word. A search finds a word by its beginning, so
 * it finds `billing.tax_id` by `billing`, but not by `tax_id`.
 */
const tokenizeWithParts = ((...args: Parameters<typeof lunr.tokenizer>) =>
  lunr.tokenizer(...args).flatMap((token) => {
    const { metadata } = token as lunr.Token & {
      metadata: { position: MetadataPosition };
    };
    return [
      token,
      ...nameParts(token.toString()).map(
        ({ text, index }) =>
          new lunr.Token(text, {
            ...metadata,
            position: [metadata.position[0] + index, text.length],
          })
      ),
    ];
  })) as typeof lunr.tokenizer;

export function buildIndex(
  allDocuments: SearchDocument[][],
  {
    language,
    removeDefaultStopWordFilter,
    removeDefaultStemmer,
  }: ProcessedPluginOptions
): Omit<WrappedIndex, "type">[] {
  if (!pluginInitialized) {
    pluginInitialized = true;
    if (language.length > 1 || language.some((item) => item !== "en")) {
      require("lunr-languages/lunr.stemmer.support")(lunr);
    }
    if (language.includes("ja") || language.includes("jp")) {
      require("lunr-languages/tinyseg")(lunr);
    }
    if (LANGUAGES_NEED_WORDCUT.some((item) => language.includes(item))) {
      (lunr as any).wordcut = require("lunr-languages/wordcut");
    }
    for (const lang of language.filter((item) => item !== "en")) {
      require(`lunr-languages/lunr.${lang}`)(lunr);
    }
    if (language.length > 1) {
      require("lunr-languages/lunr.multi")(lunr);
    }

    if (language.length > 1) {
      plugin = (lunr as LunrWithMultiLanguage).multiLanguage(...language);
    } else if (language[0] !== "en") {
      plugin = (lunr as unknown as Record<string, lunr.Builder.Plugin>)[
        language[0]
      ];
    }
  }

  // Some documents may be empty (unset array item), which is not mapped.
  return new Array<SearchDocument[] | null>(allDocuments.length)
    .fill(null)
    .map((_doc, index) => allDocuments[index] ?? [])
    .map((documents) => ({
      documents,
      index: lunr(function () {
        if (plugin) {
          this.use(plugin);
        }

        // Some languages have their own tokenizer.
        if (this.tokenizer === lunr.tokenizer) {
          this.tokenizer = tokenizeWithParts;
        }

        // Sometimes we need no English stop words,
        // since they are almost all programming code.
        for (const lang of language) {
          if (removeDefaultStopWordFilter.includes(lang)) {
            if (lang === "en") {
              this.pipeline.remove(lunr.stopWordFilter);
            } else {
              const stopWordFilter = (lunr as any)[lang]?.stopWordFilter;
              if (stopWordFilter) {
                this.pipeline.remove(stopWordFilter);
              }
            }
          }
        }

        if (removeDefaultStemmer) {
          this.pipeline.remove(lunr.stemmer);
        }

        this.ref("i");
        this.field("t");
        this.metadataWhitelist = ["position"];

        documents.forEach((doc) => {
          this.add({
            ...doc,
            // The ref must be a string.
            i: doc.i.toString(),
          });
        });
      }),
    }));
}
