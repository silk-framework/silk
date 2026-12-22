import { debounce } from "lodash";
import React from "react";

interface SearchHandlerReturnType {
    isSearching: boolean;
    /** Changes the query as user input does, searching once the delay has passed. */
    changeQuery: (textQuery: string) => void;
    query: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onClear: () => void;
    onEnter: () => void;
    /** Returns if there is a pending search. */
    searchPending: () => boolean;
}

export const useSearch = ({
    onSearch,
    searchQuery,
    delay = 500,
}: {
    onSearch: (query: string) => void;
    searchQuery: string;
    delay?: number;
}): SearchHandlerReturnType => {
    const [query, setQuery] = React.useState<string>(searchQuery);
    const [isSearching, setIsSearching] = React.useState<boolean>(false);
    const searchState = React.useRef<{ currentQueryString: string; finishedQuery: string }>({
        currentQueryString: searchQuery,
        finishedQuery: searchQuery,
    });

    const currentOnSearch = React.useRef(onSearch);
    currentOnSearch.current = onSearch;

    // A given query, e.g. from the URL, is searched by the page itself
    React.useEffect(() => {
        searchState.current.currentQueryString = searchQuery;
        searchState.current.finishedQuery = searchQuery;
        setQuery(searchQuery);
    }, [searchQuery]);

    const debouncedSearch = React.useMemo(
        () =>
            debounce(async (query) => {
                setIsSearching(true);
                try {
                    await currentOnSearch.current(query);
                } catch (err) {
                } finally {
                    setIsSearching(false);
                    searchState.current.finishedQuery = query;
                }
            }, delay),
        [delay],
    );

    React.useEffect(() => () => debouncedSearch.cancel(), [debouncedSearch]);

    /** Searches right away, replacing a pending search. */
    const searchNow = React.useCallback(
        (query: string) => {
            debouncedSearch.cancel();
            searchState.current.currentQueryString = query;
            searchState.current.finishedQuery = query;
            currentOnSearch.current(query);
        },
        [debouncedSearch],
    );

    const searchPending = React.useCallback(() => {
        return searchState.current.currentQueryString !== searchState.current.finishedQuery;
    }, []);

    const changeQuery = React.useCallback(
        (textQuery: string) => {
            searchState.current.currentQueryString = textQuery;
            setQuery(textQuery);
            debouncedSearch(textQuery);
        },
        [debouncedSearch],
    );

    const onChange = React.useCallback(
        (e: React.ChangeEvent<HTMLInputElement>) => changeQuery(e.target.value),
        [changeQuery],
    );

    const onClear = React.useCallback(() => {
        setQuery("");
        searchNow("");
    }, [searchNow]);

    const onEnter = React.useCallback(() => {
        searchNow(query);
    }, [query, searchNow]);

    return { isSearching, changeQuery, query, onChange, onClear, onEnter, searchPending };
};
