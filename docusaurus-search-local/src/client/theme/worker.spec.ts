import * as Comlink from "comlink";
import lunr from "lunr";
import { buildIndex } from "../../server/utils/buildIndex";
import {
  ProcessedPluginOptions,
  SearchDocument,
} from "../../shared/interfaces";
import { __setFuzzyMatchingDistance } from "../utils/proxiedGeneratedConstants";
import { SearchWorker } from "./worker";

jest.mock("comlink", () => ({ expose: jest.fn() }));
jest.mock("../utils/proxiedGeneratedConstants");

// The script of the worker exposes this as it loads. Mocks are cleared before each test.
const [[exposed]] = (Comlink.expose as jest.Mock).mock.calls;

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

// The index of pages with these titles, as the build of a site makes it.
function indexesOf(
  titles: string[],
  language = "en",
  build = buildIndex
): unknown[] {
  const documents = titles.map((t, index) => ({
    i: index + 1,
    t,
    u: `/${index + 1}`,
    b: [],
  }));
  const options = {
    language: [language],
    removeDefaultStopWordFilter: [] as string[],
    removeDefaultStemmer: false,
  };
  return JSON.parse(
    JSON.stringify(
      build(
        [documents as unknown as SearchDocument[]],
        options as ProcessedPluginOptions
      )
    )
  );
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

  test("gives the page one object to speak with, not a class to make one from", async () => {
    expect(exposed).toBeInstanceOf(SearchWorker);
    await exposed.ready();
    expect(fetchIndex).not.toHaveBeenCalled();
  });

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

  describe("with a request that stays without an answer", () => {
    const silent = () => new Promise(() => undefined);
    const slow = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve(comes()), 12_000);
      });
    const fails = async () => {
      throw new TypeError("Failed to fetch");
    };
    const refuses = async () => ({ ok: false, status: 503 });

    // Lets what has settled so far be read, before the clock goes on.
    const settle = async () => {
      for (let turn = 0; turn < 10; turn += 1) {
        await Promise.resolve();
      }
    };

    const aborted = () =>
      fetchIndex.mock.calls.map(([, { signal }]) => signal.aborted);

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    test("asks once more, and gives the first request up", async () => {
      fetchIndex.mockImplementationOnce(silent).mockImplementation(comes);
      const found = titles(new SearchWorker(), "/silent/");
      jest.advanceTimersByTime(9_999);
      expect(fetchIndex).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(1);
      expect(await found).toEqual(["Invoices"]);
      expect(fetchIndex).toHaveBeenCalledTimes(2);
      expect(aborted()).toEqual([true, false]);
      expect(jest.getTimerCount()).toBe(0);
    });

    test("asks past the cache of the browser from the second request on", () => {
      fetchIndex.mockImplementation(silent);
      new SearchWorker().fetchIndexes("/cached/", "");
      jest.advanceTimersByTime(20_000);
      expect(fetchIndex.mock.calls.map(([, { cache }]) => cache)).toEqual([
        "default",
        "reload",
        "reload",
      ]);
    });

    test("takes an answer that is only slow", async () => {
      fetchIndex.mockImplementationOnce(slow).mockImplementation(silent);
      const found = titles(new SearchWorker(), "/slow/");
      jest.advanceTimersByTime(12_000);
      expect(await found).toEqual(["Invoices"]);
      expect(aborted()).toEqual([false, true]);
    });

    test.each<[string, string, () => Promise<unknown>]>([
      ["fails", "/slow-beside-a-failure/", fails],
      ["is refused", "/slow-beside-a-refusal/", refuses],
    ])(
      "waits for a slow answer when the request beside it %s",
      async (_name, baseUrl, lost) => {
        fetchIndex.mockImplementationOnce(slow).mockImplementation(lost);
        const found = titles(new SearchWorker(), baseUrl);
        jest.advanceTimersByTime(10_000);
        await settle();
        expect(fetchIndex).toHaveBeenCalledTimes(2);
        jest.advanceTimersByTime(2_000);
        expect(await found).toEqual(["Invoices"]);
        expect(jest.getTimerCount()).toBe(0);
      }
    );

    test("asks three times and no more", () => {
      fetchIndex.mockImplementation(silent);
      new SearchWorker().fetchIndexes("/never/", "");
      jest.advanceTimersByTime(60_000);
      expect(fetchIndex).toHaveBeenCalledTimes(3);
    });

    test("ends with the failure of the last request, and gives the others up", async () => {
      fetchIndex
        .mockImplementationOnce(silent)
        .mockImplementationOnce(silent)
        .mockImplementation(fails);
      const lost = new SearchWorker().fetchIndexes("/last/", "");
      jest.advanceTimersByTime(20_000);
      await expect(lost).rejects.toThrow("Failed to fetch");
      expect(aborted()).toEqual([true, true, false]);
    });

    test("does not wait after an error", async () => {
      fetchIndex.mockImplementation(fails);
      await expect(
        new SearchWorker().fetchIndexes("/refused/", "")
      ).rejects.toThrow("Failed to fetch");
      expect(fetchIndex).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  // A search over pages with these titles, which gives the titles it finds.
  const searchOver = (
    baseUrl: string,
    pages: string[],
    indexes = indexesOf(pages),
    worker = new SearchWorker()
  ) => {
    fetchIndex.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => indexes,
    }));
    return async (input: string) =>
      (await worker.search(baseUrl, "", input, 10)).map(
        ({ document }) => document.t
      );
  };

  test("finds a name by a part of it, and with marks around it", async () => {
    const name = "minting.max_lifetime";
    const found = searchOver("/names/", [name, "Invoices"]);
    expect(await found("max_lifetime")).toEqual([name]);
    expect(await found("'max_lifetime'")).toEqual([name]);
    expect(await found("max_lifetime invoices")).toEqual([]);
    expect(await found("?!")).toEqual([]);
  });

  test("searches the words of a name only where the name finds nothing", async () => {
    const name = "minting.max_lifetime";
    const apart = "Minting with a max_lifetime";
    const found = searchOver("/words/", [name, apart]);
    expect(await found("minting.max_lifetime")).toEqual([name]);
    expect(await found("minting.max_life")).toEqual([name]);
    expect((await found("minting['max_lifetime']")).sort()).toEqual([
      apart,
      name,
    ]);
    expect((await found("max_lifetime")).sort()).toEqual([apart, name]);
    expect(await found("minting['min_lifetime']")).toEqual([]);
  });

  // The index keeps these words as `integr`, `scale`, `verifi` and `visibl`.
  test.each([
    ["integration", "Integration guide"],
    ["scaling", 'The "scaling" switch'],
    ["verifying", "Verifying a signature"],
    ["visibility", "Visibility"],
  ])("finds %s at each of its letters", async (word, page) => {
    const found = searchOver(`/${word}/`, [
      "Integration guide",
      'The "scaling" switch',
      "Verifying a signature",
      "Visibility",
    ]);
    for (let length = 3; length <= word.length; length += 1) {
      const typed = word.slice(0, length);
      expect([typed, await found(typed)]).toEqual([typed, [page]]);
    }
  });

  // The German index has the first word as `ander`, the French one the second as
  // `élément`, whose stemmer makes `élem` of the first four letters, and the Turkish
  // one the third as `uç`.
  test.each([
    ["änderung", "de", "Änderung einer Rechnung"],
    ["éléments", "fr", "Éléments de la facture"],
    ["ucunda", "tr", "Satırın ucunda"],
  ])("finds %s at each of its letters (%s)", async (word, language, page) => {
    // The modules take on one language for good, so this one gets new ones.
    jest.resetModules();
    const constants = await import("../utils/proxiedGeneratedConstants");
    constants.__setLanguage([language]);
    const server = await import("../../server/utils/buildIndex");
    const client = await import("./worker");
    const pages = [page, "Invoices"];
    const found = searchOver(
      `/${word}/`,
      pages,
      indexesOf(pages, language, server.buildIndex),
      new client.SearchWorker()
    );
    for (let length = 3; length <= word.length; length += 1) {
      const typed = word.slice(0, length);
      expect([typed, await found(typed)]).toEqual([typed, [page]]);
    }
  });

  test("finds an unfinished word as it does once it is finished", async () => {
    const found = searchOver("/unfinished/", [
      "Data",
      "Receiving a mail",
      "Invoices received",
    ]);
    const finished = await found("receiving");
    expect(finished).toHaveLength(2);
    expect(await found("receivin")).toEqual(finished);
    expect(await found("mail receivin")).toEqual(["Receiving a mail"]);
    // No word of these pages goes on from here.
    expect(await found("receivab")).toEqual([]);
    expect(await found("databa")).toEqual([]);
  });

  test("takes no stop word for the stem of another word", async () => {
    const title = "Choosing your setup";
    const apart = "Choosing a setup, or taking one of yours";
    const found = searchOver("/stop-words/", [apart, title]);
    expect(await found("choosing your setup")).toEqual([title, apart]);
    expect(await found("setup on choosing")).toEqual([title, apart]);
    expect(await found("your")).toEqual([apart]);
  });

  test("looks up each word of a long input once", async () => {
    const message =
      "statement canceled: lock timeout reached while table orders waited behind another session";
    const page = "Statement canceled: lock timeout reached while tables waited";
    const found = searchOver("/long/", [page, "Table of sessions", "Orders"]);
    const asItStands = jest.spyOn(lunr.TokenSet, "fromString");
    const withAMistake = jest.spyOn(lunr.TokenSet, "fromFuzzyString");
    __setFuzzyMatchingDistance(1);
    try {
      // No page has all of these words but one.
      expect(await found(message)).toEqual([]);
      for (const lookups of [asItStands, withAMistake]) {
        const words = lookups.mock.calls.map(([word]) => word);
        expect(words).toContain("statement");
        expect(words).toEqual(Array.from(new Set(words)));
      }
      // One word that is nowhere is left out.
      expect(await found("lock timeout reached behind")).toEqual([page]);
    } finally {
      __setFuzzyMatchingDistance(0);
      asItStands.mockRestore();
      withAMistake.mockRestore();
    }
  });
});
