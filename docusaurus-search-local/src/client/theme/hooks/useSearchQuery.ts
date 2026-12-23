/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useState } from "react";
import { useHistory, useLocation } from "@docusaurus/router";
import useIsBrowser from "@docusaurus/useIsBrowser";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import {
  hideSearchBarWithNoSearchContext,
  searchContextByPaths,
} from "../../utils/proxiedGenerated";

const SEARCH_PARAM_QUERY = "q";
const SEARCH_PARAM_CONTEXT = "ctx";
const SEARCH_PARAM_VERSION = "version";

function useSearchQuery(): any {
  const isBrowser = useIsBrowser();
  const history = useHistory();
  const location = useLocation();
  const {
    siteConfig: { baseUrl },
  } = useDocusaurusContext();

  const params = isBrowser ? new URLSearchParams(location.search) : null;
  const searchValue = params?.get(SEARCH_PARAM_QUERY) || "";
  const searchContext = params?.get(SEARCH_PARAM_CONTEXT) || "";
  const searchVersion = params?.get(SEARCH_PARAM_VERSION) || "";

  // The words in the field. The page writes them into its address, and the router
  // hands that address on a moment later, when the reader may have typed on. So an
  // address decides what the field says only where the page has not written it: as
  // the page opens, and after a link or a step through the history. Words that were
  // typed before the page knew its address stay as well.
  const address = isBrowser ? location : null;
  const [field, setField] = useState({ address, query: searchValue });
  if (field.address !== address) {
    const typed =
      field.address === null
        ? field.query !== ""
        : history.action === "REPLACE";
    setField({ address, query: typed ? field.query : searchValue });
  }

  const contexts = (searchContextByPaths || []).map((item) =>
    typeof item === "string" ? item : item.path
  );
  // Where the pages outside the contexts have no index, the page searches the first
  // context until its address names another.
  const defaultContext =
    (hideSearchBarWithNoSearchContext && contexts[0]) || "";

  // `history.location` is the address, `location` the one the page was rendered for.
  const getSearchParams = (searchValue: string): URLSearchParams => {
    const searchParams = new URLSearchParams(history.location.search);
    if (searchValue) {
      searchParams.set(SEARCH_PARAM_QUERY, searchValue);
    } else {
      searchParams.delete(SEARCH_PARAM_QUERY);
    }
    return searchParams;
  };

  // Writes the address of the page, unless the reader is on the way to another one.
  const replaceSearch = (searchParams: URLSearchParams): void => {
    if (
      history.action !== "REPLACE" &&
      history.location.key !== location.key
    ) {
      return;
    }
    try {
      history.replace({
        search: searchParams.toString(),
      });
    } catch (error) {
      // Safari refuses a new address after a hundred of them in ten seconds, which a
      // key held down can reach. The search goes on, and the next key writes again.
      console.warn(error);
    }
  };

  return {
    searchQuery: field.query,
    setSearchQuery: (query: string) => {
      setField((last) => ({ ...last, query }));
    },
    searchContext: contexts.includes(searchContext)
      ? searchContext
      : defaultContext,
    searchVersion,
    updateSearchPath: (searchValue: string) => {
      const written = new URLSearchParams(history.location.search);
      // Docusaurus scrolls to the top after a navigation to the same address.
      if ((written.get(SEARCH_PARAM_QUERY) || "") !== searchValue) {
        replaceSearch(getSearchParams(searchValue));
      }
    },
    updateSearchContext: (value: string) => {
      const searchParams = new URLSearchParams(history.location.search);
      searchParams.set(SEARCH_PARAM_CONTEXT, value);
      replaceSearch(searchParams);
    },
    generateSearchPageLink: (searchValue: string) => {
      const searchParams = getSearchParams(searchValue);
      // Refer to https://github.com/facebook/docusaurus/pull/2838
      return `${baseUrl}search?${searchParams.toString()}`;
    },
  };
}

export default useSearchQuery;
