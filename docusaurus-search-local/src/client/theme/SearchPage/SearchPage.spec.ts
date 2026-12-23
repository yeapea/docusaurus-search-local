import { act, createElement } from "react";
import { createRoot, hydrateRoot, Root } from "react-dom/client";
import { SearchDocumentType } from "../../../shared/interfaces";
import { fetchIndexesByWorker, searchByWorker } from "../searchByWorker";
import SearchPage from "./SearchPage";

const mockRouter = {
  hydrated: true,
  // The address as it is, and as the router has handed it on to the page.
  history: {
    action: "POP",
    location: { pathname: "/search/", search: "", hash: "", key: "" },
    replace: jest.fn(),
  },
  location: { pathname: "/search/", search: "", hash: "", key: "" },
};

jest.mock("../../utils/proxiedGenerated", () => ({
  Mark: null,
  searchResultContextMaxLength: 50,
}));
jest.mock("../searchByWorker", () => ({
  fetchIndexesByWorker: jest.fn(),
  searchByWorker: jest.fn(),
}));
jest.mock(
  "@docusaurus/useDocusaurusContext",
  () => () => ({
    siteConfig: { baseUrl: "/" },
    i18n: { currentLocale: "en" },
  }),
  { virtual: true }
);
jest.mock("@docusaurus/useIsBrowser", () => () => mockRouter.hydrated, {
  virtual: true,
});
jest.mock(
  "@docusaurus/router",
  () => ({
    useHistory: () => mockRouter.history,
    useLocation: () => mockRouter.location,
  }),
  { virtual: true }
);
jest.mock("@docusaurus/Head", () => () => undefined, { virtual: true });
jest.mock(
  "@docusaurus/Link",
  () =>
    ({ to, onClick, ...rest }: any) =>
      jest.requireActual("react").createElement("a", {
        ...rest,
        href: to,
        onClick: (event: Event) => {
          onClick?.(event);
          // The router goes to the page, not the browser.
          event.preventDefault();
        },
      }),
  { virtual: true }
);
jest.mock(
  "@docusaurus/theme-common",
  () => ({
    PageMetadata: () => null,
    usePluralForm: () => ({
      selectMessage: (count: number, message: string) =>
        message.split("|")[count === 1 ? 0 : 1],
    }),
  }),
  { virtual: true }
);
jest.mock(
  "@theme/Layout",
  () =>
    ({ children }: { children: unknown }) =>
      children,
  { virtual: true }
);

const options = jest.requireMock("../../utils/proxiedGenerated");
const fetchIndexes = fetchIndexesByWorker as jest.Mock;
const search = searchByWorker as jest.Mock;

const found = (title: string) => [
  {
    document: { i: 1, t: title, u: "/docs/invoices", b: ["Docs"] },
    type: SearchDocumentType.Title,
    page: false,
    metadata: { [title]: { t: { position: [[0, title.length]] } } },
    tokens: [],
  },
];

/** A load that the case ends itself. */
function held() {
  let come: () => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const load = new Promise<void>((resolve, reject) => {
    come = resolve;
    fail = reject;
  });
  return { load, come, fail };
}

let keys = 0;
const at = (query: string) => ({
  pathname: "/search/",
  search: query && `?${query}`,
  hash: "",
  key: `key-${++keys}`,
});

describe("SearchPage", () => {
  const container = document.createElement("div");
  let root: Root;

  /** Something the reader or the network does, and the page until it is at rest. */
  const step = (happens: () => void) =>
    act(async () => {
      happens();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  /** The router hands an address on: the one that is there, or an earlier one. */
  const handOn = (location = mockRouter.history.location) =>
    step(() => {
      mockRouter.location = location;
      root.render(createElement(SearchPage));
    });

  const go = (action: "PUSH" | "POP", query: string) => {
    mockRouter.history.action = action;
    mockRouter.history.location = at(query);
    return handOn();
  };

  /** Goes to another page of the site and comes back. */
  const leave = async () => {
    await step(() => root.unmount());
    root = createRoot(container);
  };

  const field = () => container.querySelector("input") as HTMLInputElement;
  const result = () => container.querySelector("article a") as HTMLElement;
  const select = () => container.querySelector("select") as HTMLSelectElement;
  const status = () => container.querySelector('[role="status"]')?.textContent;
  const alert = () => container.querySelector('[role="alert"]');
  const ring = () => container.querySelector(".loadingRing");
  const titles = () =>
    Array.from(container.querySelectorAll("article h2"), (title) =>
      title.textContent?.trim()
    );

  const put = (
    element: HTMLInputElement | HTMLSelectElement,
    value: string,
    event: string
  ) =>
    step(() => {
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(element),
        "value"
      )?.set?.call(element, value);
      element.dispatchEvent(new Event(event, { bubbles: true }));
    });
  const type = (words: string) => put(field(), words, "input");

  beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    document.body.append(container);
  });

  beforeEach(() => {
    mockRouter.hydrated = true;
    mockRouter.history.replace.mockImplementation(({ search }) => {
      mockRouter.history.action = "REPLACE";
      mockRouter.history.location = at(search);
    });
    Object.assign(options, {
      searchContextByPaths: null,
      hideSearchBarWithNoSearchContext: false,
      useAllContextsWithNoSearchContext: false,
    });
    fetchIndexes.mockReset().mockResolvedValue(undefined);
    search
      .mockReset()
      .mockImplementation(async (_url, context, words) =>
        found(`${words} in ${context || "the site"}`)
      );
    root = createRoot(container);
  });

  afterEach(async () => {
    await step(() => root.unmount());
    jest.restoreAllMocks();
  });

  test("lets no keyboard change the words in its field", async () => {
    await go("POP", "");
    expect(
      ["autocapitalize", "autocorrect", "spellcheck"].map((name) =>
        field().getAttribute(name)
      )
    ).toEqual(["none", "off", "false"]);
  });

  describe("and its address", () => {
    test("takes its words from the address and leaves the address as it is", async () => {
      mockRouter.hydrated = false;
      await go("POP", "q=invoices");
      expect(fetchIndexes).not.toHaveBeenCalled();
      mockRouter.hydrated = true;
      await handOn();
      expect(field().value).toBe("invoices");
      expect(titles()).toEqual(["invoices in the site"]);
      expect(fetchIndexes).toHaveBeenCalledTimes(1);
      expect(mockRouter.history.replace).not.toHaveBeenCalled();
    });

    test("keeps what was typed before the page was hydrated", async () => {
      // The page as the server sends it, which is also its first render in a browser.
      mockRouter.hydrated = false;
      await go("POP", "q=invoices");
      const html = container.innerHTML;
      await step(() => root.unmount());
      container.innerHTML = html;
      // The one attribute of the server's HTML that a render in a browser leaves out.
      field().autofocus = true;
      field().value = "refunds";
      await step(() => {
        root = hydrateRoot(container, createElement(SearchPage));
      });
      mockRouter.hydrated = true;
      await handOn();
      expect(field().value).toBe("refunds");
      expect(titles()).toEqual(["refunds in the site"]);
      expect(mockRouter.history.location.search).toBe("?q=refunds");
    });

    test("takes no words from the field of a page that was not hydrated", async () => {
      // A field drops a line break, so here it says something else than the page does.
      await go("POP", "q=invoices%0Arefunds");
      expect(field().value).toBe("invoicesrefunds");
      expect(search.mock.calls).toEqual([["/", "", "invoices\nrefunds", 100]]);
      expect(mockRouter.history.replace).not.toHaveBeenCalled();
    });

    test("keeps what the reader types while an earlier address is on its way", async () => {
      await go("PUSH", "");
      await type("i");
      const earlier = mockRouter.history.location;
      await type("in");
      await handOn(earlier);
      expect(field().value).toBe("in");
      await handOn();
      expect(field().value).toBe("in");
      expect(mockRouter.history.location.search).toBe("?q=in");
    });

    test("writes an empty field into an address that is on its way", async () => {
      await go("PUSH", "");
      await type("i");
      await type("");
      expect(mockRouter.history.location.search).toBe("");
    });

    test("keeps the words that are on their way as the context changes", async () => {
      options.searchContextByPaths = ["docs", "community"];
      await go("PUSH", "q=invoices&ctx=docs");
      await type("refunds");
      await put(select(), "community", "change");
      expect(mockRouter.history.location.search).toBe(
        "?q=refunds&ctx=community"
      );
    });

    test("follows a link and a step through the history", async () => {
      await go("PUSH", "q=invoices");
      await type("refunds");
      await handOn();
      await go("PUSH", "q=taxes");
      expect(field().value).toBe("taxes");
      await go("POP", "q=refunds");
      expect(field().value).toBe("refunds");
      expect(mockRouter.history.replace).toHaveBeenCalledTimes(1);
    });

    test("goes on searching when the browser refuses an address", async () => {
      const report = jest.spyOn(console, "warn").mockImplementation();
      await go("PUSH", "q=invoice");
      mockRouter.history.replace.mockImplementationOnce(() => {
        throw new Error("more than 100 times per 10 seconds");
      });
      await type("invoices");
      expect(field().value).toBe("invoices");
      expect(titles()).toEqual(["invoices in the site"]);
      expect(report).toHaveBeenCalledTimes(1);
      await type("invoices due");
      expect(mockRouter.history.location.search).toBe("?q=invoices+due");
    });

    test("writes nothing into the address of a page the reader is on the way to", async () => {
      options.searchContextByPaths = ["docs", "community"];
      await go("PUSH", "q=invoices&ctx=docs");
      mockRouter.history.action = "PUSH";
      mockRouter.history.location = {
        ...at(""),
        pathname: "/docs/invoices",
      };
      await type("invoices and");
      await put(select(), "community", "change");
      expect(mockRouter.history.replace).not.toHaveBeenCalled();
    });
  });

  describe("and its results", () => {
    test("shows them at once to a reader who comes back", async () => {
      await go("PUSH", "q=invoices");
      await leave();
      fetchIndexes.mockReturnValueOnce(held().load);
      await go("POP", "q=invoices");
      expect(titles()).toEqual(["invoices in the site"]);
      expect(ring()).toBeNull();
      expect(document.activeElement).toBe(document.body);
    });

    test("puts the focus back on the result the reader comes back from", async () => {
      await go("PUSH", "q=invoices");
      await step(() => result().click());
      await leave();
      const focus = jest.spyOn(HTMLElement.prototype, "focus");
      await go("POP", "q=invoices");
      expect(document.activeElement).toBe(result());
      // The browser scrolls to nothing, so the page stands where it stood.
      expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    });

    test("puts it there again when the reader comes back once more", async () => {
      await go("PUSH", "q=invoices");
      await step(() => result().click());
      for (const time of ["first", "second"]) {
        await leave();
        await go("POP", "q=invoices");
        expect([time, document.activeElement]).toEqual([time, result()]);
      }
    });

    test("leaves the focus where it is when the same list comes up again", async () => {
      options.searchContextByPaths = ["docs", "community"];
      await go("PUSH", "q=invoices&ctx=docs");
      await step(() => result().click());
      await leave();
      await go("POP", "q=invoices&ctx=docs");
      // Opened once more, as in a new tab, while the page stays.
      await step(() => result().click());
      await step(() => select().focus());
      fetchIndexes.mockReturnValueOnce(held().load);
      await put(select(), "community", "change");
      await handOn();
      expect(titles()).toEqual([]);
      await put(select(), "docs", "change");
      await handOn();
      expect(titles()).toEqual(["invoices in docs"]);
      expect(document.activeElement).toBe(select());
    });

    test("puts the focus into the field for a reader who comes back to none", async () => {
      search.mockResolvedValue([]);
      await go("PUSH", "q=invoices");
      await leave();
      await go("POP", "q=invoices");
      expect(titles()).toEqual([]);
      expect(document.activeElement).toBe(field());
    });

    test("puts the focus into the field for a reader who asks again", async () => {
      await go("PUSH", "q=invoices");
      await step(() => result().click());
      await leave();
      await go("PUSH", "q=invoices");
      expect(titles()).toEqual(["invoices in the site"]);
      expect(document.activeElement).toBe(field());
    });

    test("shows none of other words or of another context", async () => {
      options.searchContextByPaths = ["docs", "community"];
      await go("PUSH", "q=invoices&ctx=docs");
      expect(titles()).toEqual(["invoices in docs"]);
      for (const query of ["q=refunds&ctx=docs", "q=invoices&ctx=community"]) {
        await leave();
        fetchIndexes.mockReturnValueOnce(held().load);
        await go("PUSH", query);
        expect(titles()).toEqual([]);
        expect(ring()).not.toBeNull();
      }
    });

    test("drops those of words the reader has taken out again", async () => {
      const index = held();
      fetchIndexes.mockReturnValue(index.load);
      await go("PUSH", "");
      await type("invoices");
      await type("");
      await step(() => index.come());
      expect(titles()).toEqual([]);
      expect(status()).toBe("");
    });

    test("drops those of a context the reader has left", async () => {
      options.searchContextByPaths = ["docs", "community"];
      const docs = held();
      const community = held();
      fetchIndexes
        .mockReturnValueOnce(docs.load)
        .mockReturnValueOnce(community.load);
      await go("PUSH", "q=invoices&ctx=docs");
      await put(select(), "community", "change");
      await handOn();
      expect(ring()).not.toBeNull();
      await step(() => community.come());
      await step(() => docs.come());
      expect(titles()).toEqual(["invoices in community"]);
    });
  });

  describe("and its index", () => {
    test("says that it loads, and then how many documents were found", async () => {
      const index = held();
      fetchIndexes.mockReturnValueOnce(index.load);
      // Words of its own: the page still knows the answer to those of an earlier case.
      await go("PUSH", "q=receipts");
      expect(status()).toBe("The search index is loading.");
      await step(() => index.come());
      expect(status()).toBe("1 document found");
    });

    test("says that it did not load, and loads it again", async () => {
      const report = jest.spyOn(console, "error").mockImplementation();
      fetchIndexes.mockRejectedValueOnce(new Error("lost"));
      await go("PUSH", "q=invoices");
      expect(alert()?.textContent).toContain("could not be loaded");
      expect(ring()).toBeNull();
      expect(report).toHaveBeenCalledTimes(1);
      await step(() => alert()?.querySelector("button")?.click());
      expect(alert()).toBeNull();
      expect(document.activeElement).toBe(field());
      expect(titles()).toEqual(["invoices in the site"]);
    });

    test("tries again with the next key", async () => {
      jest.spyOn(console, "error").mockImplementation();
      fetchIndexes.mockRejectedValueOnce(new Error("lost"));
      await go("PUSH", "q=invoice");
      await type("invoices");
      expect(alert()).toBeNull();
      expect(titles()).toEqual(["invoices in the site"]);
    });
  });

  describe("without a context in its address", () => {
    test.each([
      ["the other pages", {}, "Other pages", ""],
      [
        "all pages",
        { useAllContextsWithNoSearchContext: true },
        "Everywhere",
        "",
      ],
      [
        "the first context, where the other pages have no index",
        { hideSearchBarWithNoSearchContext: true },
        "docs",
        "docs",
      ],
    ])("searches %s, and says so", async (_name, set, label, context) => {
      Object.assign(options, {
        searchContextByPaths: ["docs", "community"],
        ...set,
      });
      await go("PUSH", "q=invoices");
      expect(select().selectedOptions[0].textContent).toBe(label);
      expect(search.mock.calls).toEqual([["/", context, "invoices", 100]]);
    });
  });
});
