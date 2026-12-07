import { smartTerms } from "./smartTerms";

describe("smartTerms", () => {
  test.each<[string[], string[][]]>([
    [["hello"], [["hello"]]],
    [["hello", "world"], [["hello", "world"]]],
    [["hello", "world", "命"], [["hello", "world", "命"]]],
    [["研究生命科学"], [["研究生命科学"]]],
    [["alfabetização"], [["alfabetização"]]],
    [
      ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m"],
      [["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"]],
    ],
  ])("smartTerms(%j) should work", (tokens, terms) => {
    expect(
      smartTerms(tokens).map((term) =>
        term.map((item) => `${item.value}${item.trailing ? "*" : ""}`)
      )
    ).toEqual(terms);
  });
});
