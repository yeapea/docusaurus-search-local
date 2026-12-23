import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useHistory } from "@docusaurus/router";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import useIsBrowser from "@docusaurus/useIsBrowser";
import Layout from "@theme/Layout";
import Head from "@docusaurus/Head";
import Link from "@docusaurus/Link";
import { translate } from "@docusaurus/Translate";
import { PageMetadata, usePluralForm } from "@docusaurus/theme-common";
import clsx from "clsx";

import useSearchQuery from "../hooks/useSearchQuery";
import { fetchIndexesByWorker, searchByWorker } from "../searchByWorker";
import {
  SearchDocument,
  SearchDocumentType,
  SearchResult,
} from "../../../shared/interfaces";
import { highlight } from "../../utils/highlight";
import { highlightStemmed } from "../../utils/highlightStemmed";
import { getStemmedPositions } from "../../utils/getStemmedPositions";
import LoadingRing from "../LoadingRing/LoadingRing";
import { concatDocumentPath } from "../../utils/concatDocumentPath";
import {
  Mark,
  hideSearchBarWithNoSearchContext,
  searchContextByPaths,
  useAllContextsWithNoSearchContext,
} from "../../utils/proxiedGenerated";

import styles from "./SearchPage.module.css";
import { normalizeContextByPath } from "../../utils/normalizeContextByPath";

/** What a search found, with the index and the words it was asked for. */
interface SearchAnswer {
  index: string;
  query: string;
  results: SearchResult[];
  /** The document the reader has opened from the list. */
  opened?: number;
}

// The answer the page showed last, kept while the site is open. A reader who comes
// back from a result finds the list there from the first render on, at its full
// length, and the browser can put the page where it stood.
let lastAnswer: SearchAnswer | undefined;

export default function SearchPage(): React.ReactElement {
  return (
    <Layout>
      <SearchPageContent />
    </Layout>
  );
}

function SearchPageContent(): React.ReactElement {
  const {
    siteConfig: { baseUrl },
    i18n: { currentLocale },
  } = useDocusaurusContext();

  const isBrowser = useIsBrowser();
  const history = useHistory();
  const { selectMessage } = usePluralForm();
  const {
    searchQuery,
    setSearchQuery,
    searchContext,
    searchVersion,
    updateSearchPath,
    updateSearchContext,
  } = useSearchQuery();
  const versionUrl = `${baseUrl}${searchVersion}`;
  // Each version has an index of its own, and so has each context in it.
  const index = `${versionUrl} ${searchContext}`;
  const [answer, setAnswer] = useState(() =>
    lastAnswer?.index === index && lastAnswer.query === searchQuery
      ? lastAnswer
      : undefined
  );
  // Whether the reader has come back to a list that is there at once. The focus
  // then goes to the result they opened and not into the field: the browser scrolls
  // to a field that takes the focus, and the page would not stand where they left
  // it.
  const [returned] = useState(
    history.action === "POP" && !!answer?.results.length
  );
  // The link of that result.
  const openedRef = useRef<HTMLAnchorElement>(null);
  // The index that was loaded last, or that did not load.
  const [indexLoad, setIndexLoad] = useState<
    { index: string; failed: boolean } | undefined
  >(answer && { index, failed: false });
  // How often the reader has asked for an index again that did not load.
  const [retries, setRetries] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const loading = indexLoad?.index !== index;
  const failed = !loading && indexLoad?.failed === true;
  // The results of one index say nothing about the next.
  const searchResults =
    searchQuery && answer?.index === index ? answer.results : undefined;

  const pageTitle = useMemo(
    () =>
      searchQuery
        ? translate(
            {
              id: "theme.SearchPage.existingResultsTitle",
              message: 'Search results for "{query}"',
              description: "The search page title for non-empty query",
            },
            {
              query: searchQuery,
            }
          )
        : translate({
            id: "theme.SearchPage.emptyResultsTitle",
            message: "Search the documentation",
            description: "The search page title for empty query",
          }),
    [searchQuery]
  );

  useEffect(() => {
    // A page that comes from the server takes keys before it is hydrated. React
    // leaves them in the field at first, and puts the words of the page in their
    // place with the next render.
    const typed = searchInputRef.current?.value;
    if (!isBrowser && typed) {
      setSearchQuery(typed);
    }
  }, []);

  useEffect(() => {
    // Only as the page opens. The same list can come up again later on, after that
    // of another context, and by then the reader is somewhere else.
    if (returned) {
      openedRef.current?.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    if (!isBrowser) {
      // The page does not know its address before it is hydrated.
      return;
    }
    updateSearchPath(searchQuery);

    // Whether this search is still the one the page shows. The answers wait for
    // the index, so the answer to an earlier search can come after a later one.
    let current = true;
    setIndexLoad((last) => (last?.failed ? undefined : last));
    (async () => {
      try {
        // Without a query as well, so the index is there for the first word.
        await fetchIndexesByWorker(versionUrl, searchContext);
        if (!current) {
          return;
        }
        const results = searchQuery
          ? await searchByWorker(versionUrl, searchContext, searchQuery, 100)
          : undefined;
        if (current) {
          // The page asks again as the reader comes back, and they may come back
          // from the same result once more.
          const opened =
            lastAnswer?.index === index && lastAnswer.query === searchQuery
              ? lastAnswer.opened
              : undefined;
          lastAnswer = results && {
            index,
            query: searchQuery,
            results,
            opened,
          };
          setIndexLoad({ index, failed: false });
          setAnswer(lastAnswer);
        }
      } catch (error) {
        if (current) {
          console.error(error);
          setIndexLoad({ index, failed: true });
          setAnswer(undefined);
        }
      }
    })();
    return () => {
      current = false;
    };

    // `updateSearchPath` should not be in the deps,
    // otherwise will cause call stack overflow.
  }, [isBrowser, searchQuery, index, retries]);

  const handleSearchInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSearchQuery(e.target.value);
    },
    []
  );

  const handleRetry = useCallback(() => {
    // The button goes away as the index loads, and the focus with it.
    searchInputRef.current?.focus();
    setRetries((count) => count + 1);
  }, []);

  return (
    <React.Fragment>
      {/*
       The title goes through the site's title formatter, as on every other
       page, so the tab and the history name the site as well.
      */}
      <PageMetadata title={pageTitle} />
      <Head>
        {/*
         We should not index search pages
          See https://github.com/facebook/docusaurus/pull/3233
        */}
        <meta name="robots" content="noindex, follow" />
      </Head>

      <main className="container margin-vert--lg">
        <h1>{pageTitle}</h1>

        <div className="row">
          <div
            className={clsx("col", {
              [styles.searchQueryColumn]: Array.isArray(searchContextByPaths),
              "col--9": Array.isArray(searchContextByPaths),
              "col--12": !Array.isArray(searchContextByPaths),
            })}
          >
            <input
              type="search"
              name="q"
              className={styles.searchQueryInput}
              aria-label={translate({
                id: "theme.SearchBar.label",
                message: "Search",
                description: "The ARIA label and placeholder for search button",
              })}
              onChange={handleSearchInputChange}
              ref={searchInputRef}
              value={searchQuery}
              autoComplete="off"
              // As in the search bar: a keyboard leaves the words as they are typed.
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus={!returned}
            />
          </div>
          {Array.isArray(searchContextByPaths) ? (
            <div
              className={clsx(
                "col",
                "col--3",
                "padding-left--none",
                styles.searchContextColumn
              )}
            >
              <select
                name="search-context"
                className={styles.searchContextInput}
                id="context-selector"
                aria-label={translate({
                  id: "theme.SearchPage.searchContext.label",
                  message: "Search in",
                  description:
                    "The ARIA label of the select that picks where to search",
                })}
                value={searchContext}
                onChange={(e) => updateSearchContext(e.target.value)}
              >
                {!hideSearchBarWithNoSearchContext &&
                  useAllContextsWithNoSearchContext && (
                    <option value="">
                      {translate({
                        id: "theme.SearchPage.searchContext.everywhere",
                        message: "Everywhere",
                      })}
                    </option>
                  )}
                {searchContextByPaths.map((context) => {
                  const { label, path } = normalizeContextByPath(
                    context,
                    currentLocale
                  );
                  return (
                    <option key={path} value={path}>
                      {label}
                    </option>
                  );
                })}
                {!hideSearchBarWithNoSearchContext &&
                  !useAllContextsWithNoSearchContext && (
                    <option value="">
                      {translate({
                        id: "theme.SearchPage.searchContext.otherPages",
                        message: "Other pages",
                        description:
                          "The option that searches the pages outside of all search contexts",
                      })}
                    </option>
                  )}
              </select>
            </div>
          ) : null}
        </div>

        {/*
         The status is there before it says anything: a screen reader often skips
         one that comes into the page together with its text.
        */}
        <div role="status">
          {loading && searchQuery && (
            <div>
              <LoadingRing />
              <span className={styles.loadingText}>
                {translate({
                  id: "theme.SearchPage.indexLoading",
                  message: "The search index is loading.",
                  description:
                    "What a screen reader says while the search page waits for its index",
                })}
              </span>
            </div>
          )}

          {searchResults &&
            (searchResults.length > 0 ? (
              <p>
                {selectMessage(
                  searchResults.length,
                  translate(
                    {
                      id: "theme.SearchPage.documentsFound.plurals",
                      message: "1 document found|{count} documents found",
                      description:
                        'Pluralized label for "{count} documents found". Use as much plural forms (separated by "|") as your language support (see https://www.unicode.org/cldr/cldr-aux/charts/34/supplemental/language_plural_rules.html)',
                    },
                    { count: searchResults.length }
                  )
                )}
              </p>
            ) : process.env.NODE_ENV === "production" ? (
              <p>
                {translate({
                  id: "theme.SearchPage.noResultsText",
                  message: "No documents were found",
                  description: "The paragraph for empty search result",
                })}
              </p>
            ) : (
              <p>
                ⚠️ The search index is only available when you run docusaurus
                build!
              </p>
            ))}
        </div>

        {failed && searchQuery && (
          <div role="alert">
            <p>
              {translate({
                id: "theme.SearchPage.indexNotLoaded",
                message: "The search index could not be loaded.",
                description:
                  "What the search page says when its index did not load",
              })}
            </p>
            <button
              type="button"
              className="button button--secondary button--sm"
              onClick={handleRetry}
            >
              {translate({
                id: "theme.SearchPage.retry",
                message: "Try again",
                description:
                  "The label of the button that loads the search index again",
              })}
            </button>
          </div>
        )}

        <section>
          {searchResults &&
            searchResults.map((item) => (
              <SearchResultItem
                key={item.document.i}
                searchResult={item}
                linkRef={
                  item.document.i === answer?.opened ? openedRef : undefined
                }
              />
            ))}
        </section>
      </main>
    </React.Fragment>
  );
}

function SearchResultItem({
  searchResult: { document, type, page, tokens, metadata },
  linkRef,
}: {
  searchResult: SearchResult;
  linkRef?: React.Ref<HTMLAnchorElement>;
}): React.ReactElement {
  const isTitle = type === SearchDocumentType.Title;
  const isKeywords = type === SearchDocumentType.Keywords;
  const isDescription = type === SearchDocumentType.Description;
  const isDescriptionOrKeywords = isDescription || isKeywords;
  const isTitleRelated = isTitle || isDescriptionOrKeywords;
  const isContent = type === SearchDocumentType.Content;
  const pathItems = (
    (isTitle ? document.b : (page as SearchDocument).b) as string[]
  ).slice();
  const articleTitle = (
    isContent || isDescriptionOrKeywords ? document.s : document.t
  ) as string;
  if (!isTitleRelated) {
    pathItems.push((page as SearchDocument).t);
  }
  let search = "";
  if (Mark && tokens.length > 0) {
    const params = new URLSearchParams();
    for (const token of tokens) {
      params.append("_highlight", token);
    }
    search = `?${params.toString()}`;
  }
  return (
    <article className={styles.searchResultItem}>
      <h2>
        <Link
          ref={linkRef}
          to={document.u + search + (document.h || "")}
          onClick={() => {
            if (lastAnswer) {
              lastAnswer.opened = document.i;
            }
          }}
          dangerouslySetInnerHTML={{
            __html:
              isContent || isDescriptionOrKeywords
                ? highlight(articleTitle, tokens)
                : highlightStemmed(
                    articleTitle,
                    getStemmedPositions(metadata, "t"),
                    tokens,
                    100
                  ),
          }}
        ></Link>
      </h2>
      {pathItems.length > 0 && (
        <p className={styles.searchResultItemPath}>
          {concatDocumentPath(pathItems)}
        </p>
      )}
      {(isContent || isDescription) && (
        <p
          className={styles.searchResultItemSummary}
          dangerouslySetInnerHTML={{
            __html: highlightStemmed(
              document.t,
              getStemmedPositions(metadata, "t"),
              tokens,
              100
            ),
          }}
        />
      )}
    </article>
  );
}
