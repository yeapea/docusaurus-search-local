import { buildIndex as _buildIndex } from "./buildIndex";
import {
  MatchMetadata,
  ProcessedPluginOptions,
  SearchDocument,
} from "../../shared/interfaces";

describe("buildIndex", () => {
  const allDocuments: Partial<SearchDocument>[][] = [
    [
      {
        i: 1,
        t: "Hello World if any",
      },
      {
        i: 2,
        t: "你好世界",
      },
      {
        i: 3,
        t: "Hola Mundo",
      },
      {
        i: 4,
        t: "私は電車が好きです。",
      },
    ],
  ];
  let buildIndex: typeof _buildIndex;

  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    buildIndex = require("./buildIndex").buildIndex;
  });

  afterEach(() => {
    jest.resetModules();
  });

  test('should work for ["en"]', () => {
    const wrappedIndexes = buildIndex(
      allDocuments as SearchDocument[][],
      {
        language: ["en"],
        removeDefaultStopWordFilter: [] as string[],
        removeDefaultStemmer: false,
      } as ProcessedPluginOptions
    );

    expect(wrappedIndexes[0].index.search("世界")).toEqual([]);
    expect(wrappedIndexes[0].index.search("if")).toEqual([]);
    expect(wrappedIndexes[0].index.search("hello")).toEqual([
      expect.objectContaining({
        ref: "1",
        matchData: {
          metadata: {
            hello: {
              t: {
                position: [[0, 5]],
              },
            },
          },
        },
      }),
    ]);
  });

  test("should find a name made of several words by each of them", () => {
    const text = "Set minting.max_lifetime, not Money::fromDecimal(8.4)";
    const [{ index }] = buildIndex(
      [[{ i: 1, t: text }]] as SearchDocument[][],
      {
        language: ["en"],
        removeDefaultStopWordFilter: [] as string[],
        removeDefaultStemmer: false,
      } as ProcessedPluginOptions
    );
    // What a search finds, cut from the text at the places the index names.
    const found = (word: string) =>
      index
        .search(word)
        .flatMap(({ matchData }) =>
          Object.values(matchData.metadata as MatchMetadata)
        )
        .flatMap(({ t }) => t.position)
        .map(([start, length]) => text.substring(start, start + length));

    expect(found("minting.max_lifetime")).toEqual(["minting.max_lifetime,"]);
    expect(found("minting")).toEqual(["minting"]);
    expect(found("max_lifetime")).toEqual(["max_lifetime"]);
    expect(found("fromDecimal")).toEqual(["fromDecimal"]);
    expect(found("set")).toEqual(["Set"]);
    expect(found("8")).toEqual([]);
  });

  test('should work for ["es"]', () => {
    const wrappedIndexes = buildIndex(
      allDocuments as SearchDocument[][],
      {
        language: ["es"],
        removeDefaultStopWordFilter: [] as string[],
        removeDefaultStemmer: false,
      } as ProcessedPluginOptions
    );

    expect(wrappedIndexes[0].index.search("世界")).toEqual([]);
    expect(wrappedIndexes[0].index.search("hola")).toEqual([
      expect.objectContaining({
        ref: "3",
      }),
    ]);
  });

  test('should work for ["ja"]', () => {
    const wrappedIndexes = buildIndex(
      allDocuments as SearchDocument[][],
      {
        language: ["ja"],
        removeDefaultStopWordFilter: [] as string[],
        removeDefaultStemmer: false,
      } as ProcessedPluginOptions
    );

    expect(wrappedIndexes[0].index.search("hello")).toEqual([
      expect.objectContaining({
        ref: "1",
      }),
    ]);
    expect(wrappedIndexes[0].index.search("世界")).toEqual([
      expect.objectContaining({
        ref: "2",
      }),
    ]);
    expect(wrappedIndexes[0].index.search("hola")).toEqual([
      expect.objectContaining({
        ref: "3",
      }),
    ]);
    expect(wrappedIndexes[0].index.search("好き")).toEqual([
      expect.objectContaining({
        ref: "4",
      }),
    ]);
  });

  test('should work for ["en", "es"]', () => {
    const wrappedIndexes = buildIndex(
      allDocuments as SearchDocument[][],
      {
        language: ["en", "es"],
        removeDefaultStopWordFilter: ["en"],
        removeDefaultStemmer: false,
      } as ProcessedPluginOptions
    );

    expect(wrappedIndexes[0].index.search("hello")).toEqual([
      expect.objectContaining({
        ref: "1",
      }),
    ]);
    expect(wrappedIndexes[0].index.search("if")).toEqual([
      expect.objectContaining({
        ref: "1",
      }),
    ]);
  });
});
