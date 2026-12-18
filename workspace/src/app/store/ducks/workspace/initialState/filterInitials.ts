import { IAppliedFacetState, IAppliedFiltersState, IFiltersState, ISortersState } from "@ducks/workspace/typings";
import { IPaginationState } from "../../../typings";

export function initialPaginationState(props: Partial<IPaginationState> = {}): IPaginationState {
    return {
        current: 1,
        total: 0,
        ...props,
    };
}

export function initialFiltersState(props: Partial<IFiltersState> = {}): IFiltersState {
    return {
        preservedQueryKeys: [],
        facets: [],
        appliedFilters: initialAppliedFiltersState(),
        appliedFacets: [],
        pagination: initialPaginationState(),
        sorters: initialSortersState(),
        ...props,
    };
}

export function initialSortersState(props: Partial<ISortersState> = {}): ISortersState {
    return {
        list: [],
        ...props,
    };
}

export function initialAppliedFiltersState(props: Partial<IAppliedFiltersState> = {}): IAppliedFiltersState {
    return {
        textQuery: "",
        ...props,
    };
}

export function initialAppliedFacetState(props: Partial<IAppliedFacetState> = {}): IAppliedFacetState {
    return {
        facetId: "",
        type: "",
        keywordIds: [],
        ...props,
    };
}
