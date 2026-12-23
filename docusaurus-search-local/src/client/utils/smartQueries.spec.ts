import lunr from "lunr";
import { smartQueries } from "./smartQueries";
import {
  __setLanguage,
  __setRemoveDefaultStopWordFilter,
  __setFuzzyMatchingDistance,
} from "./proxiedGeneratedConstants";
import { SmartQuery } from "../../shared/interfaces";

jest.mock("./proxiedGeneratedConstants");

// eslint-disable-next-line @typescript-eslint/no-var-requires
require("lunr-languages/lunr.stemmer.support")(lunr);
// eslint-disable-next-line @typescript-eslint/no-var-requires
require("lunr-languages/lunr.multi")(lunr);

(lunr as any).fake = {};

interface TestQuery {
  tokens: string[];
  keyword: string;
}

describe("smartQueries", () => {
  beforeEach(() => {
    __setLanguage(["en"]);
    __setRemoveDefaultStopWordFilter([]);
  });

  test.each<[string[], TestQuery[]]>([
    [
      ["hello"],
      [
        {
          tokens: ["hello"],
          keyword: "+hello",
        },
        {
          tokens: ["hello"],
          keyword: "+hello*",
        },
      ],
    ],
    [
      ["hello", "world"],
      [
        {
          tokens: ["hello", "world"],
          keyword: "+hello +world",
        },
        {
          tokens: ["hello", "world"],
          keyword: "+hello +world*",
        },
      ],
    ],
    [
      ["a", "hello", "world"],
      [
        {
          tokens: ["hello", "world"],
          keyword: "+hello +world",
        },
        {
          tokens: ["hello", "world"],
          keyword: "+hello +world*",
        },
      ],
    ],
    [
      ["hello", "a"],
      [
        {
          tokens: ["hello"],
          keyword: "+hello",
        },
        {
          tokens: ["hello", "a"],
          keyword: "+hello +a*",
        },
      ],
    ],
    [
      ["the", "a"],
      [
        {
          tokens: ["the", "a"],
          keyword: "+the +a",
        },
        {
          tokens: ["a"],
          keyword: "+a*",
        },
      ],
    ],
    [
      ["a"],
      [
        {
          tokens: ["a"],
          keyword: "+a",
        },
        {
          tokens: ["a"],
          keyword: "+a*",
        },
      ],
    ],
    [
      ["命"],
      [
        {
          tokens: ["命"],
          keyword: "+命",
        },
        {
          tokens: ["命"],
          keyword: "+命*",
        },
      ],
    ],
    [
      ["termos", "alfabetização"],
      [
        {
          tokens: ["termos", "alfabetização"],
          keyword: "+termos +alfabetização",
        },
        {
          tokens: ["termos", "alfabetização"],
          keyword: "+termos +alfabetização*",
        },
      ],
    ],
  ])("smartQueries(%j) should work", (tokens, queries) => {
    expect(smartQueries(tokens).map(transformQuery)).toEqual(queries);
  });
});

describe("smartQueries with no stop words filter", () => {
  beforeEach(() => {
    __setLanguage(["en", "fake"]);
    __setRemoveDefaultStopWordFilter(["en"]);
  });

  test.each<[string[], TestQuery[]]>([
    [
      ["a", "hello"],
      [
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello",
        },
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello*",
        },
      ],
    ],
  ])("smartQueries(%j) should work", (tokens, queries) => {
    expect(smartQueries(tokens).map(transformQuery)).toEqual(queries);
  });
});

describe("smartQueries with fuzzy matching distance 1", () => {
  beforeEach(() => {
    __setFuzzyMatchingDistance(1);
  });

  test.each<[string[], TestQuery[]]>([
    [
      ["a", "hello"],
      [
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello",
        },
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello*",
        },
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello~1",
        },
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello*~1",
        },
      ],
    ],
    [
      ["a", "b"],
      [
        {
          tokens: ["a", "b"],
          keyword: "+a +b",
        },
        {
          tokens: ["a", "b"],
          keyword: "+a +b*",
        },
      ],
    ],
  ])("smartQueries(%j) should work", (tokens, queries) => {
    expect(smartQueries(tokens).map(transformQuery)).toEqual(queries);
  });
});

describe("smartQueries with a very long word", () => {
  beforeEach(() => {
    __setFuzzyMatchingDistance(1);
  });

  test.each<[number, string[]]>([
    [100, ["+hello +", "+hello +*", "+hello~1 +~1", "+hello~1 +*~1"]],
    [101, ["+hello +", "+hello +*", "+hello~1 +", "+hello~1 +*"]],
  ])("allows a mistake in up to 100 letters (%d)", (length, keywords) => {
    const word = "x".repeat(length);
    const asked = (tokens: string[]) =>
      smartQueries(tokens).map((query) =>
        transformQuery(query).keyword.replace(word, "")
      );
    expect(asked(["hello", word])).toEqual(keywords);
    expect(asked([word])).toHaveLength(length > 100 ? 2 : 4);
  });
});

describe("smartQueries with fuzzy matching distance 2", () => {
  beforeEach(() => {
    __setFuzzyMatchingDistance(2);
  });

  test.each<[string[], TestQuery[]]>([
    [
      ["a", "hello"],
      [
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello",
        },
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello*",
        },
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello~1",
        },
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello*~1",
        },
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello~2",
        },
        {
          tokens: ["a", "hello"],
          keyword: "+a +hello*~2",
        },
      ],
    ],
  ])("smartQueries(%j) should work", (tokens, queries) => {
    expect(smartQueries(tokens).map(transformQuery)).toEqual(queries);
  });

  test.each([
    [21, ["", "", "~1", "~1", "~2", "~2"]],
    [22, ["", "", "~1", "~1"]],
    [101, ["", ""]],
  ])("allows two mistakes in up to 21 letters (%d)", (length, distances) => {
    const asked = smartQueries(["x".repeat(length)]).map((query) =>
      transformQuery(query).keyword.replace(/^\+x+\*?/, "")
    );
    expect(asked).toEqual(distances);
  });
});

function transformQuery(query: SmartQuery): TestQuery {
  return {
    tokens: query.tokens,
    keyword: query.term
      .map(
        (item) =>
          `${item.presence === lunr.Query.presence.REQUIRED ? "+" : ""}${
            (item.wildcard & lunr.Query.wildcard.LEADING) ===
            lunr.Query.wildcard.LEADING
              ? "*"
              : ""
          }${item.value}${
            (item.wildcard & lunr.Query.wildcard.TRAILING) ===
            lunr.Query.wildcard.TRAILING
              ? "*"
              : ""
          }${
            typeof item.editDistance === "number" && item.editDistance > 0
              ? `~${item.editDistance}`
              : ""
          }`
      )
      .join(" "),
  };
}
