import { nameParts } from "./nameParts";

describe("nameParts", () => {
  test.each<[string, [string, number][]]>([
    [
      "billing.checkout.tax_id",
      [
        ["billing", 0],
        ["checkout", 8],
        ["tax_id", 17],
      ],
    ],
    [
      "'money::fromdecimal('19.00')",
      [
        ["money", 1],
        ["fromdecimal", 8],
      ],
    ],
    ["0].user", [["user", 3]]],
    [
      "größe/länge",
      [
        ["größe", 0],
        ["länge", 6],
      ],
    ],
  ])("nameParts(%j) should return %j", (name, parts) => {
    expect(nameParts(name).map(({ text, index }) => [text, index])).toEqual(
      parts
    );
  });

  test.each([
    "tax_id",
    "charge()",
    "don't",
    "user’s,",
    "e.g.",
    "8.4",
    "=>",
    "",
  ])("nameParts(%j) should return no part", (name) => {
    expect(nameParts(name)).toEqual([]);
  });
});
