import { act, createElement } from "react";
import { createRoot, Root } from "react-dom/client";
import { SearchDocumentType } from "../../../shared/interfaces";
import { fetchIndexesByWorker, searchByWorker } from "../searchByWorker";
import SearchBar from "./SearchBar";

const mockSite = {
  hydrated: true,
  history: { push: jest.fn(), replace: jest.fn() },
  location: { pathname: "/", search: "", hash: "" },
  version: undefined as { path: string; isLast: boolean } | undefined,
};

jest.mock("./icons");
jest.mock("../../utils/proxiedGeneratedConstants");
jest.mock("../../utils/proxiedGenerated", () => ({
  Mark: null,
  searchBarShortcut: false,
  searchBarPosition: "right",
  searchContextByPaths: ["docs", { label: "Community", path: "community" }],
  hideSearchBarWithNoSearchContext: false,
  useAllContextsWithNoSearchContext: false,
  explicitSearchResultPath: false,
  searchResultContextMaxLength: 50,
  askAi: null,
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
jest.mock("@docusaurus/useIsBrowser", () => () => mockSite.hydrated, {
  virtual: true,
});
jest.mock(
  "@docusaurus/router",
  () => ({
    useHistory: () => mockSite.history,
    useLocation: () => mockSite.location,
  }),
  { virtual: true }
);
jest.mock(
  "@docusaurus/plugin-content-docs/client",
  () => ({
    useActivePlugin: () => undefined,
    useActiveVersion: () => mockSite.version,
  }),
  { virtual: true }
);

const options = jest.requireMock("../../utils/proxiedGenerated");
const fetchIndexes = fetchIndexesByWorker as jest.Mock;
const search = searchByWorker as jest.Mock;

const invoices = {
  document: { i: 1, t: "Invoices", u: "/docs/invoices", b: ["Docs"] },
  type: SearchDocumentType.Title,
  page: false,
  metadata: { invoices: { t: { position: [[0, 8]] } } },
  tokens: ["invoices"],
};

const refunds = {
  document: { i: 2, t: "Refunds", u: "/docs/refunds", b: ["Docs"] },
  type: SearchDocumentType.Title,
  page: false,
  metadata: { refunds: { t: { position: [[0, 7]] } } },
  tokens: ["refunds"],
};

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

// A browser takes the focus from a field that leaves the page. Chrome reports that
// as a blur. Safari and Firefox do not, and neither does jsdom.
function reportBlurAsChrome(): void {
  for (const name of ["removeChild", "insertBefore"] as const) {
    const original = Node.prototype[name] as (...args: unknown[]) => any;
    jest
      .spyOn(Node.prototype, name)
      .mockImplementation(function (this: Node, ...args: any[]) {
        const focused = document.activeElement as HTMLElement;
        if (
          focused !== document.body &&
          args[0].isConnected &&
          args[0].contains(focused)
        ) {
          focused.blur();
        }
        return original.apply(this, args);
      });
  }
}

// A browser passes over an empty declaration in the text of a style. jsdom loses the
// declaration after it, and autocomplete.js shows its list by adding ";display:block".
function passOverEmptyDeclarations(): void {
  const style = Object.getPrototypeOf(document.body.style);
  const cssText = Object.getOwnPropertyDescriptor(style, "cssText");
  jest
    .spyOn(style, "cssText", "set")
    .mockImplementation(function (this: CSSStyleDeclaration, text: any) {
      const declarations = String(text).split(";");
      cssText?.set?.call(
        this,
        declarations.filter((declaration) => declaration.trim()).join(";")
      );
    });
}

// A browser gives no focus to a field that the page does not show, and jsdom does.
function focusOnlyWhatShows(): void {
  const focus = HTMLElement.prototype.focus;
  jest
    .spyOn(HTMLElement.prototype, "focus")
    .mockImplementation(function (this: HTMLElement, how?: FocusOptions) {
      if (!this.closest("[hidden]")) {
        focus.call(this, how);
      }
    });
}

describe("SearchBar", () => {
  const container = document.createElement("div");
  const toggle = jest.fn();
  let root: Root;

  /** Something the reader or the network does, and the page until it is at rest. */
  const step = (happens: () => void) =>
    act(async () => {
      happens();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  const open = (pathname: string) =>
    step(() => {
      mockSite.location = { ...mockSite.location, pathname };
      root.render(
        createElement(SearchBar, {
          isSearchBarExpanded: false,
          handleSearchBarToggle: toggle,
        })
      );
    });

  const field = () => container.querySelector("input") as HTMLInputElement;
  const lists = () => container.querySelectorAll('[role="listbox"]');
  const suggestion = () =>
    container.querySelector(".suggestion") as HTMLElement;
  const clearButton = () =>
    container.querySelector(".searchClearButton") as HTMLElement;

  const click = (held: MouseEventInit) =>
    suggestion().dispatchEvent(
      new MouseEvent("click", { bubbles: true, ...held })
    );
  const auxClick = (on: HTMLElement, button: number) =>
    on.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button }));
  const press = (key: string, keyCode: number, held?: KeyboardEventInit) =>
    field().dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key, keyCode, ...held })
    );
  const enter = (held: KeyboardEventInit) => press("Enter", 13, held);
  const arrowDown = () => press("ArrowDown", 40);
  const arrowUp = () => press("ArrowUp", 38);

  /** What the entry under the cursor says, where the field names it as chosen. */
  const chosen = () => {
    const entries = container.querySelectorAll('[aria-selected="true"]');
    const [entry] = Array.from(entries);
    return entries.length === 1 &&
      entry.classList.contains("cursor") &&
      entry.id === field().getAttribute("aria-activedescendant")
      ? (entry.querySelector(".hitTitle") ?? entry).textContent
      : null;
  };

  const type = (words: string) =>
    step(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set?.call(field(), words);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });

  beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    window.matchMedia = (() => ({ matches: false })) as any;
    // jsdom lays nothing out, so it has no such method.
    Element.prototype.scrollIntoView = jest.fn();
    document.body.append(container);
  });

  beforeEach(() => {
    mockSite.hydrated = true;
    mockSite.version = undefined;
    mockSite.location = { pathname: "/", search: "", hash: "" };
    Object.assign(options, {
      hideSearchBarWithNoSearchContext: false,
      useAllContextsWithNoSearchContext: false,
      searchBarShortcut: false,
      searchBarShortcutHint: false,
    });
    passOverEmptyDeclarations();
    fetchIndexes.mockReset().mockResolvedValue(undefined);
    search.mockReset().mockResolvedValue([invoices]);
    toggle.mockClear();
    root = createRoot(container);
  });

  afterEach(async () => {
    await step(() => root.unmount());
    jest.restoreAllMocks();
  });

  test("loads nothing before the page is hydrated, and then the index of its page", async () => {
    mockSite.hydrated = false;
    await open("/docs/invoices");
    await step(() => field().focus());
    expect(fetchIndexes).not.toHaveBeenCalled();
    mockSite.hydrated = true;
    await open("/docs/invoices");
    expect(fetchIndexes.mock.calls).toEqual([["/", "docs"]]);
    expect(lists()).toHaveLength(1);
  });

  test("has one list, of the page it is on, when the page changes while an index loads", async () => {
    const docs = held();
    const community = held();
    fetchIndexes
      .mockReturnValueOnce(docs.load)
      .mockReturnValueOnce(community.load);
    await open("/docs/invoices");
    await step(() => field().focus());
    await open("/community/events");
    await type("in");
    await step(() => community.come());
    await step(() => docs.come());
    expect(lists()).toHaveLength(1);
    await type("invoices");
    expect(search).toHaveBeenLastCalledWith("/", "community", "invoices", 8);
  });

  test("keeps the list of its page when an earlier index fails late", async () => {
    const report = jest.spyOn(console, "error").mockImplementation();
    const docs = held();
    fetchIndexes.mockReturnValueOnce(docs.load);
    await open("/docs/invoices");
    await step(() => field().focus());
    await open("/community/events");
    await step(() => docs.fail(new Error("lost")));
    await type("invoices");
    expect(fetchIndexes).toHaveBeenCalledTimes(2);
    expect(lists()).toHaveLength(1);
    expect(report).not.toHaveBeenCalled();
  });

  test("asks again with a key only after its index did not load", async () => {
    const report = jest.spyOn(console, "error").mockImplementation();
    const docs = held();
    fetchIndexes.mockReturnValueOnce(docs.load);
    await open("/docs/invoices");
    await step(() => field().focus());
    await type("inv");
    expect(fetchIndexes).toHaveBeenCalledTimes(1);
    await step(() => docs.fail(new Error("lost")));
    expect(report).toHaveBeenCalledTimes(1);
    expect(lists()).toHaveLength(0);
    await type("invoices");
    expect(fetchIndexes).toHaveBeenCalledTimes(2);
    expect(lists()).toHaveLength(1);
  });

  test("takes its list off as the page changes, not with the next focus", async () => {
    await open("/docs/invoices");
    await step(() => field().focus());
    await step(() => field().blur());
    await open("/community/events");
    expect(lists()).toHaveLength(0);
    // The library answers this focus as well where the field has a list, and an error
    // in what it puts off until later fails the case.
    await step(() => field().focus());
    expect(lists()).toHaveLength(1);
  });

  test("lets no keyboard change its words, with a list and without", async () => {
    const said = () =>
      ["autocapitalize", "autocorrect", "spellcheck"].map((name) =>
        field().getAttribute(name)
      );
    const nothingChanges = ["none", "off", "false"];
    await open("/docs/invoices");
    expect(said()).toEqual(nothingChanges);
    await step(() => field().focus());
    expect(lists()).toHaveLength(1);
    expect(said()).toEqual(nothingChanges);
    // The library puts back what the field had before as its list goes.
    await step(() => field().blur());
    await open("/community/events");
    expect(lists()).toHaveLength(0);
    expect(said()).toEqual(nothingChanges);
  });

  test("loads the index its context has in the version of its page", async () => {
    mockSite.version = { path: "/docs/1.0", isLast: false };
    await open("/docs/1.0/invoices");
    await step(() => field().focus());
    await step(() => field().blur());
    mockSite.version = { path: "/docs/2.0", isLast: false };
    await open("/docs/2.0/invoices");
    await step(() => field().focus());
    expect(fetchIndexes.mock.calls).toEqual([
      ["/docs/1.0/", "docs"],
      ["/docs/2.0/", "docs"],
    ]);
  });

  test("goes to a chosen page once, also after a change of the context", async () => {
    await open("/docs/invoices");
    await step(() => field().focus());
    await open("/community/events");
    await type("invoices");
    await step(() =>
      container.querySelector<HTMLElement>(".suggestion")?.click()
    );
    expect(mockSite.history.push.mock.calls).toEqual([["/docs/invoices"]]);
  });

  test.each([
    ["a click with Ctrl", () => click({ ctrlKey: true })],
    ["a click with Cmd", () => click({ metaKey: true })],
    ["a click with Shift", () => click({ shiftKey: true })],
    ["the middle button", () => auxClick(suggestion(), 1)],
    ["Enter with Ctrl", () => enter({ ctrlKey: true })],
    ["Enter with Cmd", () => enter({ metaKey: true })],
  ])("opens a chosen page in a new tab on %s", async (_name, choose) => {
    const opened = jest.spyOn(window, "open").mockReturnValue(null);
    await open("/docs/invoices");
    await step(() => field().focus());
    await type("invoices");
    // Twice, since the list stays for the next one.
    await step(choose);
    await step(choose);
    const once = ["/docs/invoices", "_blank", "noopener"];
    expect(opened.mock.calls).toEqual([once, once]);
    expect(mockSite.history.push).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field());
    // And in its own tab with nothing held.
    await step(() => enter({}));
    expect(opened).toHaveBeenCalledTimes(2);
    expect(mockSite.history.push.mock.calls).toEqual([["/docs/invoices"]]);
  });

  test("goes through every entry with the arrow keys, the link to all results as the last", async () => {
    search.mockResolvedValue([invoices, refunds]);
    await open("/docs/invoices");
    await step(() => field().focus());
    await type("invoices");
    const link = 'See all results within "{context}"';
    const seen = [chosen()];
    for (const go of [arrowDown, arrowDown, arrowDown, arrowUp, arrowUp]) {
      await step(go);
      seen.push(chosen());
    }
    expect(seen).toEqual([
      "Invoices",
      "Refunds",
      link,
      "Invoices",
      link,
      "Refunds",
    ]);
    expect(document.activeElement).toBe(field());
  });

  test("follows the link to all results on Enter, in its own tab and in a new one", async () => {
    const opened = jest.spyOn(window, "open").mockReturnValue(null);
    await open("/docs/invoices");
    await step(() => field().focus());
    await type("invoices");
    await step(arrowUp);
    await step(() => enter({ ctrlKey: true }));
    const url = "/search/?q=invoices&ctx=docs";
    expect(opened.mock.calls).toEqual([[url, "_blank", "noopener"]]);
    expect(mockSite.history.push).not.toHaveBeenCalled();
    await step(() => enter({}));
    expect(mockSite.history.push.mock.calls).toEqual([[url]]);
  });

  test.each([
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
    ["Shift", { shiftKey: true }],
  ])(
    "leaves a click with %s on the link to all results to the browser",
    async (_name, keys) => {
      await open("/docs/invoices");
      await step(() => field().focus());
      await type("invoices");
      let left = false;
      const browser = (event: Event) => {
        left = !event.defaultPrevented;
        // jsdom has no page to go to.
        event.preventDefault();
      };
      window.addEventListener("click", browser, { once: true });
      await step(() =>
        container
          .querySelector(".hitFooter a")
          ?.dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              ...keys,
            })
          )
      );
      expect(left).toBe(true);
      expect(mockSite.history.push).not.toHaveBeenCalled();
    }
  );

  test("reaches the link to the results elsewhere where its section has none", async () => {
    options.useAllContextsWithNoSearchContext = true;
    search.mockResolvedValue([]);
    await open("/docs/invoices");
    await step(() => field().focus());
    await type("invoices");
    expect(chosen()).toBeNull();
    await step(arrowDown);
    expect(chosen()).toBe('See all results outside "{context}"');
    await step(() => enter({}));
    expect(mockSite.history.push.mock.calls).toEqual([["/search/?q=invoices"]]);
  });

  test("lets a Tab pass it and its entries, and chooses none with it", async () => {
    await open("/docs/invoices");
    await step(() => field().focus());
    await type("invoices");
    await step(arrowUp);
    await step(() => press("Tab", 9));
    expect(container.querySelector(".cursor")).toBeNull();
    expect(mockSite.history.push).not.toHaveBeenCalled();
    const stops = container.querySelectorAll(
      '[role="listbox"], [role="listbox"] a'
    );
    expect(
      Array.from(stops, (stop) => stop.getAttribute("tabindex"))
    ).toEqual(["-1", "-1"]);
  });

  test("keeps what is typed after its list came up, as a suggestion opens in a new tab", async () => {
    const opened = jest.spyOn(window, "open").mockReturnValue(null);
    await open("/docs/invoices");
    await step(() => field().focus());
    await type("inv");
    // The answer to these words is still on its way, so the list is the one of "inv".
    search.mockReturnValue(new Promise(() => undefined));
    await type("invoices");
    await step(() => click({ ctrlKey: true }));
    expect(opened).toHaveBeenCalledTimes(1);
    expect(field().value).toBe("invoices");
  });

  // "un" begins "undefined", which stands in for a text that is not there. Of two
  // spaces autocomplete.js reads one.
  test.each(["un", "un  "])("holds no Tab back after %j", async (words) => {
    // jsdom lays nothing out, and in a field without a width every word is too long
    // to be completed.
    jest
      .spyOn(HTMLInputElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 200 } as DOMRect);
    await open("/docs/invoices");
    await step(() => field().focus());
    await type(words);
    let passed = false;
    await step(() => {
      passed = press("Tab", 9, { cancelable: true });
    });
    expect(passed).toBe(true);
    expect(field().value).toBe(words);
    expect(field().getAttribute("aria-autocomplete")).toBe("list");
  });

  test("leaves its cursor where it is until the mouse over its list moves", async () => {
    search.mockResolvedValue([invoices, refunds]);
    const mouse = (name: string, on: Element, screenX: number) =>
      on.dispatchEvent(new MouseEvent(name, { bubbles: true, screenX }));
    const suggestionAt = (index: number) =>
      container.querySelectorAll(".suggestion")[index];
    await open("/docs/invoices");
    await step(() => mouse("mousemove", document.body, 10));
    await step(() => field().focus());
    await type("invoices");
    // The list has come up under the mouse.
    await step(() => mouse("mouseover", suggestionAt(1), 10));
    expect(chosen()).toBe("Invoices");
    await step(() => mouse("mousemove", suggestionAt(1), 11));
    expect(chosen()).toBe("Refunds");
    await step(() => {
      mouse("mouseout", suggestionAt(1), 12);
      mouse("mouseover", suggestionAt(0), 12);
      mouse("mousemove", suggestionAt(0), 12);
    });
    expect(chosen()).toBe("Invoices");
    // The mouse leaves the list, and no entry is named as chosen any more.
    await step(() => mouse("mouseout", suggestionAt(0), 13));
    expect(container.querySelector(".cursor")).toBeNull();
    expect(field().hasAttribute("aria-activedescendant")).toBe(false);
  });

  test("leaves its last entry, a link, and the right button to the browser", async () => {
    const opened = jest.spyOn(window, "open").mockReturnValue(null);
    await open("/docs/invoices");
    await step(() => field().focus());
    await type("invoices");
    const link = container.querySelector(".hitFooter a") as HTMLElement;
    const clicked = jest.fn();
    container.addEventListener("click", clicked);
    await step(() => auxClick(link, 1));
    await step(() => auxClick(suggestion(), 2));
    container.removeEventListener("click", clicked);
    expect(clicked).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    expect(mockSite.history.push).not.toHaveBeenCalled();
  });

  test.each([
    ["Chrome", reportBlurAsChrome],
    ["Safari and Firefox", () => undefined],
  ])("keeps the focus as its list comes and goes in %s", async (_name, set) => {
    set();
    await open("/docs/invoices");
    await step(() => field().focus());
    expect(lists()).toHaveLength(1);
    expect(document.activeElement).toBe(field());

    const community = held();
    fetchIndexes.mockReturnValueOnce(community.load);
    await open("/community/events");
    expect(lists()).toHaveLength(0);
    expect(document.activeElement).toBe(field());
    await step(() => community.come());
    expect(lists()).toHaveLength(1);
    expect(document.activeElement).toBe(field());
    expect(toggle.mock.calls).toEqual([[true]]);
  });

  test("says that its list is open only while it shows", async () => {
    const said = () =>
      ["aria-expanded", "aria-activedescendant"].map((name) =>
        field().getAttribute(name)
      );
    await open("/docs/invoices");
    await step(() => field().focus());
    expect(said()).toEqual(["false", null]);
    await type("invoices");
    expect(said()).toEqual(["true", suggestion().id]);
    await type("");
    expect(said()).toEqual(["false", null]);
  });

  test("takes what names its list off the field together with it", async () => {
    const names = ["aria-controls", "aria-activedescendant"];
    const named = () => names.filter((name) => field().hasAttribute(name));
    await open("/docs/invoices");
    await step(() => field().focus());
    await type("invoices");
    expect(named()).toEqual(names);
    fetchIndexes.mockReturnValueOnce(held().load);
    await open("/community/events");
    expect(named()).toEqual([]);
  });

  test("leaves no handler of a list it has taken off", async () => {
    await open("/docs/invoices");
    await step(() => field().focus());
    await open("/community/events");
    expect(lists()).toHaveLength(1);
    const taken = jest.spyOn(field(), "removeAttribute");
    await step(() =>
      field().dispatchEvent(new Event("autocomplete:cursorremoved"))
    );
    expect(taken.mock.calls).toEqual([["aria-activedescendant"]]);
  });

  test.each([
    ["with its list up", () => undefined],
    [
      "while its index loads",
      () => fetchIndexes.mockReturnValueOnce(held().load),
    ],
  ])("counts as left on a page that hides it, %s", async (_name, set) => {
    options.hideSearchBarWithNoSearchContext = true;
    focusOnlyWhatShows();
    set();
    await open("/docs/invoices");
    await step(() => field().focus());
    expect(toggle.mock.calls).toEqual([[true]]);
    await open("/about");
    expect(field().closest("[hidden]")).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
    await open("/docs/refunds");
    expect(field().closest("[hidden]")).toBeNull();
    expect(toggle.mock.calls).toEqual([[true], [false]]);
  });

  test("leaves its shortcut to the browser on a page that hides it", async () => {
    Object.assign(options, {
      hideSearchBarWithNoSearchContext: true,
      searchBarShortcut: true,
      searchBarShortcutKeymap: "ctrl+k",
    });
    const press = async () => {
      const event = new KeyboardEvent("keydown", {
        key: "k",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      await step(() => document.body.dispatchEvent(event));
      return event.defaultPrevented;
    };
    await open("/about");
    expect(await press()).toBe(false);
    expect(toggle).not.toHaveBeenCalled();
    await open("/docs/invoices");
    expect(await press()).toBe(true);
    expect(document.activeElement).toBe(field());
  });

  // Where the focus is as the button is pressed, and where it is afterwards.
  test.each([
    ["in the field", () => field().focus(), field],
    ["on the button", () => clearButton().focus(), field],
    ["on the page", () => undefined, () => document.body],
  ])("clears the field for a reader %s", async (_name, go, stays) => {
    Object.assign(options, {
      searchBarShortcut: true,
      searchBarShortcutHint: true,
    });
    await open("/docs/invoices");
    await type("invoices");
    await step(go);
    const press = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    await step(() => clearButton().dispatchEvent(press));
    expect(press.defaultPrevented).toBe(true);
    await step(() => clearButton().click());
    expect(field().value).toBe("");
    expect(clearButton()).toBeNull();
    expect(document.activeElement).toBe(stays());
    expect(mockSite.history.replace).not.toHaveBeenCalled();
  });

  test("takes the marked words out of the address of the page, as the same entry", async () => {
    Object.assign(options, {
      searchBarShortcut: true,
      searchBarShortcutHint: true,
    });
    mockSite.location.search = "?tab=api&_highlight=invoices";
    mockSite.location.hash = "#due";
    await open("/docs/invoices");
    await type("invoices");
    await step(() => clearButton().click());
    expect(mockSite.history.replace.mock.calls).toEqual([
      ["/docs/invoices?tab=api#due"],
    ]);
    expect(mockSite.history.push).not.toHaveBeenCalled();
  });

  test("takes no focus back from a reader who has left it", async () => {
    const docs = held();
    fetchIndexes.mockReturnValueOnce(docs.load);
    await open("/docs/invoices");
    await step(() => field().focus());
    await step(() => field().blur());
    await step(() => docs.come());
    expect(lists()).toHaveLength(1);
    expect(document.activeElement).toBe(document.body);
  });

  test("builds no list on a field that has left the page", async () => {
    const docs = held();
    fetchIndexes.mockReturnValueOnce(docs.load);
    await open("/docs/invoices");
    await step(() => field().focus());
    await step(() => root.unmount());
    // Nothing catches an error from here on, so one fails the case.
    await step(() => docs.come());
    expect(lists()).toHaveLength(0);
  });
});
