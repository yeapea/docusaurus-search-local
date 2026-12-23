import lunr from "lunr";
import { buildIndex } from "../../server/utils/buildIndex";
import {
  ProcessedPluginOptions,
  SearchDocument,
} from "../../shared/interfaces";
import { SearchWorker } from "./worker";

jest.mock("../utils/proxiedGeneratedConstants");

// One index with one page, the way the build writes it.
function writtenIndexes(): unknown[] {
  const index = lunr(function () {
    this.ref("i");
    this.field("t");
    this.metadataWhitelist = ["position"];
    this.add({ i: 1, t: "Invoices" });
  });
  return [
    {
      documents: [{ i: 1, t: "Invoices", u: "/invoices", b: [] }],
      index: JSON.parse(JSON.stringify(index)),
    },
  ];
}

const comes = async () => ({
  ok: true,
  status: 200,
  json: async () => writtenIndexes(),
});

describe("SearchWorker", () => {
  const fetchIndex = jest.fn();
  const originalFetch = global.fetch;

  beforeEach(() => {
    fetchIndex.mockReset();
    global.fetch = fetchIndex;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  // The indexes are kept for the life of the module, so each case has a base
  // URL of its own.
  const titles = async (worker: SearchWorker, baseUrl: string) =>
    (await worker.search(baseUrl, "", "invoices", 10)).map(
      ({ document }) => document.t
    );

  test("asks once for an index that comes", async () => {
    fetchIndex.mockImplementation(comes);
    const worker = new SearchWorker();
    await worker.fetchIndexes("/comes/", "");
    expect(await titles(worker, "/comes/")).toEqual(["Invoices"]);
    expect(await titles(worker, "/comes/")).toEqual(["Invoices"]);
    expect(fetchIndex).toHaveBeenCalledTimes(1);
  });

  test.each<[string, string, () => Promise<unknown>]>([
    [
      "a request that fails",
      "/fails/",
      async () => {
        throw new TypeError("Failed to fetch");
      },
    ],
    [
      "an answer that is an error",
      "/error/",
      async () => ({ ok: false, status: 503, json: async () => [] }),
    ],
  ])("asks again after %s", async (_name, baseUrl, lost) => {
    fetchIndex.mockImplementationOnce(lost).mockImplementation(comes);
    const worker = new SearchWorker();
    await expect(worker.fetchIndexes(baseUrl, "")).rejects.toThrow();
    expect(await titles(worker, baseUrl)).toEqual(["Invoices"]);
    expect(fetchIndex).toHaveBeenCalledTimes(2);
  });

  test("finds a name by a part of it, and with marks around it", async () => {
    const name = "minting.max_lifetime";
    const indexes = buildIndex(
      [
        [
          { i: 1, t: name, u: "/minting", b: [] },
          { i: 2, t: "Invoices", u: "/invoices", b: [] },
        ] as SearchDocument[],
      ],
      {
        language: ["en"],
        removeDefaultStopWordFilter: [] as string[],
        removeDefaultStemmer: false,
      } as ProcessedPluginOptions
    );
    fetchIndex.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => JSON.parse(JSON.stringify(indexes)),
    }));
    const worker = new SearchWorker();
    const found = async (input: string) =>
      (await worker.search("/names/", "", input, 10)).map(
        ({ document }) => document.t
      );

    expect(await found("max_lifetime")).toEqual([name]);
    expect(await found("'max_lifetime'")).toEqual([name]);
    expect(await found("config('minting.max_lifetime')")).toEqual([name]);
    expect(await found("max_lifetime invoices")).toEqual([]);
    expect(await found("?!")).toEqual([]);
  });
});
