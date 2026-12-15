import { batch } from "react-redux";

import selectors from "./selectors";
import { filtersSlice } from "./filtersSlice";
import { previewSlice } from "./previewSlice";
import { routerOp } from "@ducks/router";
import { WorkbenchThunk } from "@ducks/router/navigation";
import { IFacetState, IFiltersState } from "@ducks/workspace/typings";
import { workspaceSel } from "@ducks/workspace";
import qs, { ParsedQs } from "qs";
import { fetchWarningListAsync, fetchWarningMarkdownAsync } from "@ducks/workspace/widgets/warning.thunk";
import { fetchResourcesListAsync } from "@ducks/workspace/widgets/file.thunk";
import { ISearchListRequest, ISearchListResponse, requestSearchList } from "@ducks/workspace/requests";
import { FetchResponse } from "../../../services/fetch/responseInterceptor";
import { GlobalTableBaseConfig } from "../../../hooks/useStoreGlobalTableSettings";

const {
    updateResultTotal,
    updateFacets,
    updateSorters,
    applySorter,
    applyFilters,
    applyFacet,
    changePage,
    changeProjectsLimit,
    removeFacet,
    resetFilters,
} = filtersSlice.actions;

const { setLoading, setError, fetchList, fetchListSuccess } = previewSlice.actions;

const ARRAY_DELIMITER = "|";
const VALUE_DELIMITER = ",";

let latestListRequest = 0;

/** Hides the results of a superseded search, and ignores the answers of all requests started before. */
const supersedeListResults = () => {
    return (dispatch) => {
        latestListRequest++;
        batch(() => {
            dispatch(fetchList());
            dispatch(setLoading(true));
        });
    };
};

/** Writes the search parameters into the URL. A changed URL makes the page search again, so its results are hidden. */
const updateQueryString = (): WorkbenchThunk => {
    return (dispatch, getState, navigation) => {
        const state = getState();
        const { preservedQueryKeys }: IFiltersState = state.workspace.filters;

        const appliedFilters = workspaceSel.appliedFiltersSelector(state);
        const appliedFacets = workspaceSel.appliedFacetsSelector(state);
        const { current } = workspaceSel.paginationSelector(state);
        const queryParams = {
            ...appliedFilters,
            page: current,
            f_ids: appliedFacets.map((o) => o.facetId),
            types: appliedFacets.map((o) => o.type),
            f_keys: appliedFacets.map((o) => o.keywordIds.join(ARRAY_DELIMITER)),
        };

        const previousSearch = navigation.location().search;
        dispatch(routerOp.setQueryString(queryParams, { preserveKeys: preservedQueryKeys }));
        if (navigation.location().search !== previousSearch) {
            dispatch(supersedeListResults());
        }
    };
};

/*
 * Setup Filters, Sorting, Pagination, Facets from Query string
 **/
const setupFiltersFromQs = (queryString: string) => {
    return (dispatch) => {
        try {
            const parsedQs: any = qs.parse(queryString, {
                parseArrays: true,
                comma: true,
                ignoreQueryPrefix: true,
            });

            // The batch of functions that should dispatched
            const batchQueue: { payload: any; type: string }[] = [];

            // setup filters
            const filters: any = Object.create(null);
            if (parsedQs.textQuery) {
                filters.textQuery = parsedQs.textQuery;
            }
            if (parsedQs.itemType) {
                filters.itemType = parsedQs.itemType;
            }

            batchQueue.push(applyFilters(filters));

            /** Only expect string or array of strings. */
            const toStringArray = (value: undefined | string | string[] | ParsedQs | ParsedQs[]): string[] => {
                if (Array.isArray(value) && value.length > 0 && typeof value[0] === "string") {
                    return value as string[];
                } else if (typeof value === "string") {
                    return value.split(VALUE_DELIMITER);
                } else {
                    return [];
                }
            };

            // Facets
            if (parsedQs.f_ids) {
                const facetIds = parsedQs.f_ids;
                const types = toStringArray(parsedQs.types);
                const fKeys = toStringArray(parsedQs.f_keys);
                if (typeof facetIds === "string") {
                    const fIds = toStringArray(facetIds);
                    const fValues = toStringArray(parsedQs.f_keys);
                    const fTypes = toStringArray(parsedQs.types);
                    fIds.forEach((fId, idx) => {
                        batchQueue.push(
                            applyFacet({
                                facet: {
                                    id: fId,
                                    type: fTypes[idx],
                                },
                                keywordIds: fValues[idx].split(ARRAY_DELIMITER),
                            }),
                        );
                    });
                } else {
                    toStringArray(facetIds).forEach((facetId, i) => {
                        const facet: Partial<IFacetState> = {
                            id: facetId,
                            type: types[i],
                        };
                        batchQueue.push(
                            applyFacet({
                                facet,
                                keywordIds: fKeys[i].split(ARRAY_DELIMITER),
                            }),
                        );
                    });
                }
            }
            // Pagination
            if (parsedQs.page) {
                batchQueue.push(changePage(+parsedQs.page));
            }

            batch(() => batchQueue.forEach(dispatch));
        } catch {}
    };
};

export interface SearchListScope {
    /** The project the list belongs to; omitted for the global list. Never taken from the applied filters. */
    projectId?: string;
    tableSettings?: GlobalTableBaseConfig;
    fetcher?: (payload: ISearchListRequest, signal?: AbortSignal) => Promise<FetchResponse<ISearchListResponse>>;
    /** Cancels the request once aborted and ignores its results, e.g. after the requesting page has unmounted. */
    signal?: AbortSignal;
}

/** Fetches the search results of the given scope, with the applied filters, facets, sorting and pagination.
 * All pages share one list, so only the most recent request may update it. */
const fetchListAsync = ({ projectId, tableSettings, fetcher, signal }: SearchListScope = {}) => {
    return async (dispatch, getState) => {
        if (signal?.aborted) {
            return;
        }
        const requestId = ++latestListRequest;
        const isCurrent = () => !signal?.aborted && requestId === latestListRequest;
        dispatch(fetchList());

        batch(() => {
            dispatch(setError({}));
            dispatch(setLoading(true));
        });
        // get applied pagination values
        const state = getState();
        const { limit, offset } = selectors.paginationSelector(state);
        const appliedFilters = selectors.appliedFiltersSelector(state);
        const appliedFacets = selectors.appliedFacetsSelector(state);
        const sorters = selectors.sortersSelector(state);

        const body: ISearchListRequest = {
            limit: tableSettings?.pageSize || limit,
            offset,
        };

        if (tableSettings) {
            if (tableSettings.sortBy) {
                body.sortBy = tableSettings.sortBy;
            }
            if (tableSettings.sortOrder) {
                body.sortOrder = tableSettings.sortOrder;
            }
        } else if (sorters.applied.sortBy) {
            body.sortBy = sorters.applied.sortBy;
            body.sortOrder = sorters.applied.sortOrder;
        }

        Object.keys(appliedFilters).forEach((filter) => {
            if (filter.length && filter !== "project") {
                body[filter] = appliedFilters[filter];
            }
        });
        if (projectId) {
            body.project = projectId;
        }

        // get facets
        body.facets = appliedFacets.map((facet) => facet);

        try {
            const { total, facets, results, sortByProperties } = fetcher
                ? (await fetcher(body, signal))?.data
                : await requestSearchList(body, signal);
            if (!isCurrent()) {
                return;
            }
            batch(() => {
                // Apply results
                dispatch(fetchListSuccess(results));
                dispatch(setLoading(false));
                // Update the pagination total value
                dispatch(updateResultTotal(total));
                // Add the facets if it's presented
                dispatch(updateFacets(facets));
                // Add sorters
                dispatch(updateSorters(sortByProperties));
            });
        } catch (e) {
            if (isCurrent()) {
                dispatch(setError(e));
            }
        } finally {
            if (isCurrent()) {
                dispatch(setLoading(false));
            }
        }
    };
};

const applyFiltersOp = (filter) => {
    return (dispatch) => {
        batch(() => {
            dispatch(applyFilters(filter));
            dispatch(updateQueryString());
        });
    };
};

const applySorterOp = (sorter: { sortBy: string; sortOrder: string }) => {
    return (dispatch) => {
        batch(() => {
            dispatch(applySorter(sorter));
        });
    };
};

const changePageOp = (page: number) => {
    return (dispatch) => {
        batch(() => {
            dispatch(changePage(page));
            dispatch(updateQueryString());
        });
    };
};

const changeLimitOp = (value: number) => {
    return (dispatch) => {
        batch(() => {
            dispatch(changeProjectsLimit(value));
        });
    };
};

const toggleFacetOp = (facet: IFacetState, keywordId: string) => {
    return (dispatch, getState) => {
        const facets = workspaceSel.appliedFacetsSelector(getState());
        const foundFacet = facets.find((o) => o.facetId === facet.id);

        const isKeywordMissing = foundFacet && !foundFacet.keywordIds.includes(keywordId);

        if (!foundFacet || isKeywordMissing) {
            dispatch(
                applyFacet({
                    facet,
                    keywordIds: [keywordId],
                }),
            );
        } else {
            dispatch(
                removeFacet({
                    facet: foundFacet,
                    keywordId,
                }),
            );
        }

        dispatch(updateQueryString());
    };
};

const workspaceOps = {
    fetchListAsync,
    applyFiltersOp,
    applySorterOp,
    changePageOp,
    changeLimitOp,
    toggleFacetOp,
    setupFiltersFromQs,
    fetchWarningListAsync,
    fetchWarningMarkdownAsync,
    fetchResourcesListAsync,
    resetFilters,
    applyFilters,
    changeProjectsLimit,
};

export default workspaceOps;
