import React, {
  ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import clsx from "clsx";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import useIsBrowser from "@docusaurus/useIsBrowser";
import { useHistory, useLocation } from "@docusaurus/router";
import { translate } from "@docusaurus/Translate";
import {
  useActivePlugin,
  useActiveVersion,
} from "@docusaurus/plugin-content-docs/client";

import { fetchIndexesByWorker, searchByWorker } from "../searchByWorker";
import { SuggestionTemplate } from "./SuggestionTemplate";
import { EmptyTemplate } from "./EmptyTemplate";
import { SearchDocumentType, SearchResult } from "../../../shared/interfaces";
import {
  Mark,
  searchBarShortcut,
  searchBarShortcutHint,
  searchBarShortcutKeymap,
  searchBarPosition,
  docsPluginIdForPreferredVersion,
  searchContextByPaths,
  hideSearchBarWithNoSearchContext,
  useAllContextsWithNoSearchContext,
  askAi,
} from "../../utils/proxiedGenerated";
import LoadingRing from "../LoadingRing/LoadingRing";
import { normalizeContextByPath } from "../../utils/normalizeContextByPath";
import { searchResultLimits } from "../../utils/proxiedGeneratedConstants";
import { parseKeymap, matchesKeymap, getKeymapHints } from "../../utils/keymap";
import { isMacPlatform } from "../../utils/platform";
import {
  entryUnderCursor,
  isShown,
  listOf,
  useListCursor,
} from "./useListCursor";

import styles from "./SearchBar.module.css";

async function fetchAutoCompleteJS(): Promise<any> {
  const autoCompleteModule = await import("@easyops-cn/autocomplete.js");
  const autoComplete = autoCompleteModule.default;
  if (autoComplete.noConflict) {
    // For webpack v5 since docusaurus v2.0.0-alpha.75
    autoComplete.noConflict();
  } else if (autoCompleteModule.noConflict) {
    // For webpack v4 before docusaurus v2.0.0-alpha.74
    autoCompleteModule.noConflict();
  }
  return autoComplete;
}

async function fetchOpenAskAI(): Promise<{
  AskAIWidget: any;
} | null> {
  try {
    // Dynamic import of open-ask-ai (optional peer dependency)
    // This creates a separate webpack chunk that is only loaded when:
    // 1. The askAi option is configured
    // 2. This function is called (when user interacts with search)
    // If open-ask-ai is not installed, the import will fail and be caught gracefully
    const openAskAIModule = await import("open-ask-ai");
    await import("open-ask-ai/styles.css");
    return {
      AskAIWidget: openAskAIModule.AskAIWidget,
    };
  } catch (error) {
    // open-ask-ai is optional, return null if not available
    return null;
  }
}

const SEARCH_PARAM_HIGHLIGHT = "_highlight";

interface SearchBarProps {
  isSearchBarExpanded: boolean;
  handleSearchBarToggle?: (expanded: boolean) => void;
}

interface TemplateProps {
  query: string;
  isEmpty: boolean;
}

/** The index the field asked for last, and how far it is. */
interface IndexLoad {
  versionUrl: string;
  searchContext: string;
  state: "loading" | "done" | "failed";
}

/**
 * The first of the search contexts a page lies in, or "" where it lies in none. As
 * for the indexes, the path of a context starts at the base URL in every version.
 */
function findSearchContext(pathname: string, baseUrl: string): string {
  if (!Array.isArray(searchContextByPaths) || !pathname.startsWith(baseUrl)) {
    return "";
  }
  const uri = pathname.substring(baseUrl.length);
  for (const _path of searchContextByPaths) {
    const path = typeof _path === "string" ? _path : _path.path;
    if (uri === path || uri.startsWith(`${path}/`)) {
      return path;
    }
  }
  return "";
}

/** Leave the focus where it is as a mouse or a finger presses an element. */
function keepFocus(event: React.MouseEvent): void {
  event.preventDefault();
}

export default function SearchBar({
  handleSearchBarToggle,
}: SearchBarProps): ReactElement {
  const isBrowser = useIsBrowser();
  const {
    siteConfig: { baseUrl },
    i18n: { currentLocale },
  } = useDocusaurusContext();

  // It returns undefined for non-docs pages
  const activePlugin = useActivePlugin();
  let versionUrl = baseUrl;

  const activeVersion = useActiveVersion(
    activePlugin?.pluginId ?? docsPluginIdForPreferredVersion
  );
  if (activeVersion && !activeVersion.isLast) {
    versionUrl = activeVersion.path + "/";
  }

  const history = useHistory();
  const location = useLocation();
  const searchBarRef = useRef<HTMLInputElement>(null);
  const lastLoad = useRef<IndexLoad | null>(null);
  // Whether autocomplete.js is moving the field in the page.
  const fieldMoves = useRef(false);
  // Whether the last click or key came with a key held that opens a link in a new tab
  // or window.
  const opensNewTab = useRef(false);
  const [loading, setLoading] = useState(false);
  const [inputChanged, setInputChanged] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const search = useRef<any>(null);
  const askAIWidgetRef = useRef<any>(null);
  const [AskAIWidgetComponent, setAskAIWidgetComponent] = useState<any>(null);

  // The server renders 404.html without the address a reader opens it under, so no
  // page has a context before it is hydrated.
  const searchContext = isBrowser
    ? findSearchContext(location.pathname, baseUrl)
    : "";

  const hidden =
    !!hideSearchBarWithNoSearchContext &&
    Array.isArray(searchContextByPaths) &&
    searchContext === "";

  // autocomplete.js takes the field out of the page and puts it back, as it builds
  // its list and as it takes the list off. The focus goes with that, and Chrome
  // reports a blur. The function this returns ends the move and gives the field its
  // focus back. Until then, neither a blur nor a focus is the reader's.
  const startFieldMove = useCallback((): (() => void) => {
    const input = searchBarRef.current;
    const focused = input === document.activeElement ? input : null;
    fieldMoves.current = true;
    return () => {
      focused?.focus({ preventScroll: true });
      fieldMoves.current = false;
    };
  }, []);

  const removeList = useCallback((): void => {
    if (!search.current) {
      return;
    }
    // `destroy()` leaves the handlers this component has added.
    search.current.off(
      "autocomplete:selected autocomplete:closed autocomplete:opened autocomplete:updated autocomplete:cursorremoved"
    );
    const endFieldMove = startFieldMove();
    search.current.autocomplete.destroy();
    endFieldMove();
    // Destroying the same instance twice throws.
    search.current = null;
    // `destroy()` leaves these on the field. They name its list and a suggestion in it.
    searchBarRef.current?.removeAttribute("aria-controls");
    searchBarRef.current?.removeAttribute("aria-activedescendant");
  }, [startFieldMove]);

  const loadIndex = useCallback(async () => {
    const last = lastLoad.current;
    if (
      !isBrowser ||
      hidden ||
      (last &&
        last.state !== "failed" &&
        last.versionUrl === versionUrl &&
        last.searchContext === searchContext)
    ) {
      // Do not load the index (again) if its already loaded or in the process of being loaded.
      return;
    }
    const load: IndexLoad = { versionUrl, searchContext, state: "loading" };
    lastLoad.current = load;
    removeList();
    setLoading(true);

    let loaded: [any, Awaited<ReturnType<typeof fetchOpenAskAI>>, void];
    try {
      loaded = await Promise.all([
        fetchAutoCompleteJS(),
        askAi ? fetchOpenAskAI() : Promise.resolve(null),
        fetchIndexesByWorker(versionUrl, searchContext),
      ]);
    } catch (error) {
      if (lastLoad.current === load) {
        // The next focus or the next key loads it again.
        load.state = "failed";
        setLoading(false);
        console.error(error);
      }
      return;
    }
    const input = searchBarRef.current;
    if (lastLoad.current !== load || !input) {
      // The page searches another index by now, or the field is gone.
      return;
    }
    const [autoComplete, openAskAIModule] = loaded;

    if (openAskAIModule) {
      setAskAIWidgetComponent(() => openAskAIModule.AskAIWidget);
    }

    const searchFooterLinkElement = ({
      query,
      isEmpty,
    }: TemplateProps): HTMLAnchorElement => {
      const a = document.createElement("a");
      const params = new URLSearchParams();

      params.set("q", query);

      let linkText;
      if (searchContext) {
        const detailedSearchContext =
          searchContext && Array.isArray(searchContextByPaths)
            ? searchContextByPaths.find((item) =>
                typeof item === "string"
                  ? item === searchContext
                  : item.path === searchContext
              )
            : searchContext;
        const translatedSearchContext = detailedSearchContext
          ? normalizeContextByPath(detailedSearchContext, currentLocale).label
          : searchContext;

        if (useAllContextsWithNoSearchContext && isEmpty) {
          linkText = translate(
            {
              id: "theme.SearchBar.seeAllOutsideContext",
              message: 'See all results outside "{context}"',
            },
            { context: translatedSearchContext }
          );
        } else {
          linkText = translate(
            {
              id: "theme.SearchBar.searchInContext",
              message: 'See all results within "{context}"',
            },
            { context: translatedSearchContext }
          );
        }
      } else {
        linkText = translate({
          id: "theme.SearchBar.seeAll",
          message: "See all results",
        });
      }

      if (
        searchContext &&
        Array.isArray(searchContextByPaths) &&
        (!useAllContextsWithNoSearchContext || !isEmpty)
      ) {
        params.set("ctx", searchContext);
      }

      if (versionUrl !== baseUrl) {
        if (!versionUrl.startsWith(baseUrl)) {
          throw new Error(
            `Version url '${versionUrl}' does not start with base url '${baseUrl}', this is a bug of \`@easyops-cn/docusaurus-search-local\`, please report it.`
          );
        }
        params.set("version", versionUrl.substring(baseUrl.length));
      }
      const url = `${baseUrl}search/?${params.toString()}`;
      a.href = url;
      a.textContent = linkText;
      // The link is rendered inside the listbox of autocomplete.js, which may
      // only own options, so the link is one; its text gives the option its name.
      a.setAttribute("role", "option");
      a.setAttribute("aria-selected", "false");
      // Like a suggestion, it is reached with the arrow keys while the focus stays in
      // the field, which names the entry under the cursor by its id.
      a.id = `${styles.hitFooter}-link`;
      a.tabIndex = -1;
      a.addEventListener("click", (e) => {
        if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
          e.preventDefault();
          search.current?.autocomplete.close();
          history.push(url);
        }
      });
      return a;
    };

    const endFieldMove = startFieldMove();
    search.current = autoComplete(
      searchBarRef.current,
      {
        hint: false,
        autoselect: true,
        openOnFocus: true,
        cssClasses: {
          root: clsx(styles.searchBar, {
            [styles.searchBarLeft]: searchBarPosition === "left",
          }),
          noPrefix: true,
          dropdownMenu: styles.dropdownMenu,
          input: styles.input,
          hint: styles.hint,
          suggestions: styles.suggestions,
          suggestion: styles.suggestion,
          cursor: styles.cursor,
          dataset: styles.dataset,
          empty: styles.empty,
        },
      },
      [
        {
          // What autocomplete.js puts into the field for a suggestion, and completes a
          // word to. A result has no such text, and "undefined" stands in for it, so
          // the library held the Tab key back after "un". The words stay as they are,
          // but for the spaces, which the library reads like this. With a space more
          // than it has read, it would take them for a longer text to complete to.
          displayKey: () => input.value.trimStart().replace(/\s{2,}/g, " "),
          source: async (
            input: string,
            callback: (output: SearchResult[]) => void
          ) => {
            const result = await searchByWorker(
              versionUrl,
              searchContext,
              input,
              searchResultLimits
            );
            if (input && askAi) {
              callback([
                {
                  document: {
                    i: -1,
                    t: "",
                    u: "",
                  },
                  type: SearchDocumentType.AskAI,
                  page: undefined,
                  metadata: {},
                  tokens: [input],
                } as Partial<SearchResult> as SearchResult,
                ...result,
              ]);
            } else {
              callback(result);
            }
          },
          templates: {
            suggestion: SuggestionTemplate,
            empty: EmptyTemplate,
            footer: ({ query, isEmpty }: TemplateProps) => {
              if (
                isEmpty &&
                (!searchContext || !useAllContextsWithNoSearchContext)
              ) {
                return;
              }
              const a = searchFooterLinkElement({ query, isEmpty });
              const div = document.createElement("div");
              div.className = styles.hitFooter;
              div.appendChild(a);
              return div;
            },
          },
        },
      ]
    )
      .on(
        "autocomplete:selected",
        function (event: any, result?: SearchResult) {
          if (result?.type === SearchDocumentType.AskAI && askAi) {
            searchBarRef.current?.blur();
            askAIWidgetRef.current?.openWithNewSession(result.tokens.join(""));
            return;
          }

          let url: string;
          if (result) {
            const { document, tokens } = result;
            url = document.u;
            if (Mark && tokens.length > 0) {
              const params = new URLSearchParams();
              for (const token of tokens) {
                params.append(SEARCH_PARAM_HIGHLIGHT, token);
              }
              url += `?${params.toString()}`;
            }
            if (document.h) {
              url += document.h;
            }
          } else {
            // Enter with the cursor on the link to all results, which is no result.
            url = entryUnderCursor(listOf(input))?.getAttribute("href") ?? "";
          }
          if (opensNewTab.current) {
            // The page stays, and so does the list, for the next suggestion.
            event.preventDefault();
            window.open(url, "_blank", "noopener");
            return;
          }
          searchBarRef.current?.blur();
          history.push(url);
        }
      )
      .on("autocomplete:closed", () => {
        searchBarRef.current?.blur();
      })
      .on("autocomplete:opened autocomplete:updated", () => {
        // autocomplete.js calls its list open from the focus on, and shows it only
        // while there is something in it.
        const shown = isShown(listOf(input));
        input.setAttribute("aria-expanded", String(shown));
        if (!shown) {
          input.removeAttribute("aria-activedescendant");
        }
      })
      .on("autocomplete:cursorremoved", () => {
        // The mouse has left the suggestion it had the cursor on.
        input.removeAttribute("aria-activedescendant");
      });
    endFieldMove();

    // For a list with a `displayKey`, autocomplete.js has the field say that it
    // completes a word in place as well.
    input.setAttribute("aria-autocomplete", "list");
    const list = listOf(input);
    if (list) {
      // autocomplete.js names its listbox with `aria-owns`, the pattern of ARIA 1.1.
      // ARIA 1.2 asks a combobox for `aria-controls`, so the field names it there too.
      input.setAttribute("aria-controls", list.id);
      // In Chrome and Firefox the Tab key stops at what scrolls, and the list goes as
      // the focus leaves the field.
      list.tabIndex = -1;
    }

    load.state = "done";
    setLoading(false);

    if (document.activeElement === input) {
      if (input.value) {
        search.current?.autocomplete.open();
      }
      // On small screens the input is collapsed by default; after expanding via
      // focus, move the caret to the end so backspace works as expected.
      if (window.matchMedia("(max-width: 576px)").matches) {
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  }, [
    isBrowser,
    hidden,
    searchContext,
    versionUrl,
    baseUrl,
    history,
    startFieldMove,
    removeList,
  ]);

  useEffect(() => {
    const last = lastLoad.current;
    if (
      last &&
      (last.versionUrl !== versionUrl || last.searchContext !== searchContext)
    ) {
      // The page searches another index now, so the list goes, or the load that was to
      // bring one. With the next focus it would go too late: autocomplete.js answers
      // that focus as well, and what it puts off until later fails without its list.
      lastLoad.current = null;
      removeList();
      setLoading(false);
    }
    // A field that has the focus already needs the index of its page as well: one the
    // reader went to before the page was hydrated, or stays in while the page changes.
    const input = searchBarRef.current;
    if (input && document.activeElement === input) {
      loadIndex();
    }
  }, [loadIndex, removeList, searchContext, versionUrl]);

  useEffect(() => {
    if (!Mark) {
      return;
    }
    const keywords = isBrowser
      ? new URLSearchParams(location.search).getAll(SEARCH_PARAM_HIGHLIGHT)
      : [];
    // A workaround to fix an issue of highlighting in code blocks.
    // See https://github.com/easyops-cn/docusaurus-search-local/issues/92
    // Code blocks will be re-rendered after this `useEffect` ran.
    // So we make the marking run after a macro task.
    setTimeout(() => {
      const root = document.querySelector("article");
      if (!root) {
        return;
      }
      const mark = new Mark(root);
      mark.unmark();
      if (keywords.length !== 0) {
        mark.mark(keywords, {
          exclude: [".theme-doc-toc-mobile > button"],
        });
      }

      // Apply any keywords to the search input so that we can clear marks in case we loaded a page with a highlight in the url
      setInputValue(keywords.join(" "));
      search.current?.autocomplete.setVal(keywords.join(" "));
    });
  }, [isBrowser, location.search, location.pathname]);

  const [focused, setFocused] = useState(false);

  const onInputFocus = useCallback(() => {
    if (fieldMoves.current) {
      return;
    }
    loadIndex();
    setFocused(true);
    handleSearchBarToggle?.(true);
    // On small screens the input is collapsed by default; after expanding via
    // focus, move the caret to the end so backspace works as expected.
    // On large screens we leave the native caret behaviour untouched.
    if (window.matchMedia("(max-width: 576px)").matches) {
      const input = searchBarRef.current;
      if (input) {
        setTimeout(() => {
          input.setSelectionRange(input.value.length, input.value.length);
        }, 0);
      }
    }
  }, [handleSearchBarToggle, loadIndex]);

  const onInputBlur = useCallback(() => {
    if (fieldMoves.current) {
      return;
    }
    setFocused(false);
    handleSearchBarToggle?.(false);
  }, [handleSearchBarToggle]);

  useEffect(() => {
    if (!hidden || !focused) {
      return;
    }
    // The page shows no field, so the reader has left it. A browser takes the focus
    // from a hidden field later on, and not every browser reports that as a blur.
    const input = searchBarRef.current;
    if (input && document.activeElement === input) {
      input.blur();
    } else {
      onInputBlur();
    }
  }, [hidden, focused, onInputBlur]);

  const onInputMouseEnter = useCallback(() => {
    loadIndex();
  }, [loadIndex]);

  const onInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setInputValue(event.target.value);
      if (event.target.value) {
        setInputChanged(true);
      }
      if (lastLoad.current?.state === "failed") {
        // The load that came with the focus.
        loadIndex();
      }
    },
    [loadIndex]
  );

  useListCursor(searchBarRef);

  useEffect(() => {
    // autocomplete.js does not say which keys were held as a suggestion was chosen.
    // Capturing on the window runs before its listeners.
    const noteKeys = (event: MouseEvent | KeyboardEvent): void => {
      opensNewTab.current = event.ctrlKey || event.metaKey || event.shiftKey;
    };
    window.addEventListener("click", noteKeys, true);
    window.addEventListener("keydown", noteKeys, true);
    return () => {
      window.removeEventListener("click", noteKeys, true);
      window.removeEventListener("keydown", noteKeys, true);
    };
  }, []);

  const onAuxClick = useCallback((event: React.MouseEvent) => {
    if (event.button !== 1) {
      return;
    }
    // autocomplete.js does not listen to the middle button, which opens a link in a
    // new tab. The last entry of the list is a link, and the browser opens that.
    const suggestion = (event.target as Element).closest(
      `.${styles.suggestion}`
    );
    suggestion?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, ctrlKey: true })
    );
  }, []);

  // Implement hint icons for the search shortcuts on mac and the rest operating systems.
  const isMac = isBrowser ? isMacPlatform() : false;

  // Sync the input value and focus state for SSR
  useEffect(
    () => {
      const searchBar = searchBarRef.current;
      const domValue = searchBar?.value;
      if (domValue) {
        setInputValue(domValue);
      }
      if (searchBar && document.activeElement === searchBar) {
        setFocused(true);
        handleSearchBarToggle?.(true);
      }
    },
    // Only run this effect on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    if (!searchBarShortcut || !searchBarShortcutKeymap) {
      return;
    }

    const parsedKeymap = parseKeymap(searchBarShortcutKeymap);

    // Add shortcuts based on custom keymap
    const handleShortcut = (event: KeyboardEvent): void => {
      // A page that hides the field leaves the key to the browser.
      if (!hidden && matchesKeymap(event, parsedKeymap)) {
        event.preventDefault();
        searchBarRef.current?.focus();
        onInputFocus();
      }
    };

    document.addEventListener("keydown", handleShortcut);
    return () => {
      document.removeEventListener("keydown", handleShortcut);
    };
  }, [hidden, onInputFocus, searchBarShortcutKeymap]);

  const clearButtonRef = useRef<HTMLButtonElement>(null);

  const onClearSearch = useCallback(() => {
    const params = new URLSearchParams(location.search);
    params.delete(SEARCH_PARAM_HIGHLIGHT);
    const paramsStr = params.toString();
    const searchUrl =
      location.pathname +
      (paramsStr != "" ? `?${paramsStr}` : "") +
      location.hash;
    if (searchUrl != location.pathname + location.search + location.hash) {
      // The reader stays on the page, so its entry in the history is replaced.
      // After a new one Docusaurus moves the focus to the top of the page.
      history.replace(searchUrl);
    }

    // We always clear these here because in case no match was selected the
    // address stays as it is.
    setInputValue("");
    search.current?.autocomplete.setVal("");

    // The button goes with the word, so a reader who is on it goes to the field.
    if (document.activeElement === clearButtonRef.current) {
      searchBarRef.current?.focus();
    }
  }, [location.pathname, location.search, location.hash, history]);

  return (
    <div
      className={clsx("navbar__search", styles.searchBarContainer, {
        [styles.searchIndexLoading]: loading && inputChanged,
      })}
      hidden={hidden}
      // Manually make the search bar be LTR even if in RTL
      dir="ltr"
      onAuxClick={onAuxClick}
    >
      <svg
        aria-hidden="true"
        className={styles.searchIcon}
        focusable="false"
        viewBox="0 0 16 16"
      >
        <path
          fill="currentColor"
          d="M6.02945 10.20327a4.17382 4.17382 0 1 1 4.17382-4.17382 4.15609 4.15609 0 0 1-4.17382 4.17382Zm9.69195 4.2199-4.8225-4.82338A5.88021 5.88021 0 0 0 12.058 6.02856 6.00467 6.00467 0 1 0 9.59979 10.8989l4.82338 4.82338a.89729.89729 0 0 0 1.29912 0 .89749.89749 0 0 0-.00087-1.29909Z"
        />
      </svg>
      <input
        placeholder={translate({
          id: "theme.SearchBar.label",
          message: "Search",
          description: "The ARIA label and placeholder for search button",
        })}
        aria-label={translate({
          id: "theme.SearchBar.label",
          message: "Search",
          description: "The ARIA label and placeholder for search button",
        })}
        className={`navbar__search-input ${styles.searchInput}`}
        // A reader often looks for a name no keyboard knows, so none of what is typed is
        // corrected, capitalized or marked as misspelled.
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onMouseEnter={onInputMouseEnter}
        onFocus={onInputFocus}
        onBlur={onInputBlur}
        onChange={onInputChange}
        ref={searchBarRef}
        value={inputValue}
      />
      {askAi && AskAIWidgetComponent && (
        <AskAIWidgetComponent ref={askAIWidgetRef} {...askAi}>
          <span hidden></span>
        </AskAIWidgetComponent>
      )}
      <LoadingRing className={styles.searchBarLoadingRing} />
      {searchBarShortcut &&
        searchBarShortcutHint &&
        (inputValue !== "" ? (
          <button
            type="button"
            className={styles.searchClearButton}
            ref={clearButtonRef}
            // A small screen shows the button only while the search bar has the
            // focus. A press that took it from the field would hide the button
            // before the click arrives.
            onMouseDown={keepFocus}
            onClick={onClearSearch}
            aria-label={translate({
              id: "theme.SearchBar.clearSearch",
              message: "Clear search",
              description:
                "The ARIA label of the button that clears the search field",
            })}
          >
            ✕
          </button>
        ) : (
          isBrowser &&
          searchBarShortcutKeymap && (
            <div className={styles.searchHintContainer}>
              {getKeymapHints(searchBarShortcutKeymap, isMac).map(
                (hint, index) => (
                  <kbd key={index} className={styles.searchHint}>
                    {hint}
                  </kbd>
                )
              )}
            </div>
          )
        ))}
    </div>
  );
}
