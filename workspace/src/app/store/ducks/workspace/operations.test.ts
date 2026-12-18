import { AxiosResponse } from "axios";
import { ISearchListRequest, ISearchListResponse } from "@ducks/workspace/requests";
import { createMemoryRouter } from "react-router";
import { routerNavigation, WorkbenchNavigation } from "@ducks/router/navigation";
import { FetchResponse } from "../../../services/fetch/responseInterceptor";
import configureStore from "../../configureStore";
import workspaceOps from "./operations";
import { filtersSlice } from "./filtersSlice";
import selectors from "./selectors";

const navigation: WorkbenchNavigation = {
    location: () => ({ pathname: "/workbench", search: "", hash: "", state: null, key: "default" }),
    isNavigating: () => false,
    navigate: () => undefined,
};

const response = (label: string) =>
    new FetchResponse({
        data: { total: 1, facets: [], results: [{ id: label, label }], sortByProperties: [] },
    } as unknown as AxiosResponse<ISearchListResponse>);

/** A fetcher whose response is released by the test. */
const heldFetcher = () => {
    let release!: (outcome: "success" | "failure") => void;
    const fetcher = (_payload: ISearchListRequest) =>
        new Promise<FetchResponse<ISearchListResponse>>((resolve, reject) => {
            release = (outcome) =>
                outcome === "success" ? resolve(response("older")) : reject(new Error("Older request failed"));
        });
    return { fetcher, release: (outcome: "success" | "failure") => release(outcome) };
};

const workbenchList = { table: "workbench", tableSettings: undefined } as const;

const requestBody = async (prepare: (store: ReturnType<typeof configureStore>) => void) => {
    const store = configureStore({}, navigation);
    prepare(store);
    const fetcher = jest.fn(async (_payload: ISearchListRequest, _signal?: AbortSignal) => response("item"));
    await store.dispatch(
        workspaceOps.fetchListAsync({
            table: "workbench",
            tableSettings: { pageSize: 25, sortBy: "label", sortOrder: "DESC" },
            fetcher,
        }),
    );
    return fetcher.mock.calls[0][0];
};

describe("fetchListAsync", () => {
    test("requests the page with the list's page size and sorting", async () => {
        const body = await requestBody((store) => store.dispatch(filtersSlice.actions.changePage(3)));

        expect(body).toMatchObject({ limit: 25, offset: 50, sortBy: "label", sortOrder: "DESC" });
    });

    test("keeps the list's page size when an old link still has a limit", async () => {
        const body = await requestBody((store) => store.dispatch(workspaceOps.setupFiltersFromQs("?limit=10&page=2")));

        expect(body).toMatchObject({ limit: 25, offset: 25 });
    });

    test("hands its signal to the request, so an aborted search is cancelled", async () => {
        const store = configureStore({}, navigation);
        const controller = new AbortController();
        const fetcher = jest.fn(async (_payload: ISearchListRequest, _signal?: AbortSignal) => response("item"));

        await store.dispatch(workspaceOps.fetchListAsync({ ...workbenchList, fetcher, signal: controller.signal }));

        expect(fetcher).toHaveBeenCalledWith(expect.anything(), controller.signal);
    });

    test.each(["success", "failure"] as const)(
        "ignores an older request's late %s after a newer request has finished",
        async (outcome) => {
            const store = configureStore({}, navigation);
            const older = heldFetcher();

            const olderRequest = store.dispatch(
                workspaceOps.fetchListAsync({ ...workbenchList, projectId: "A", fetcher: older.fetcher }),
            );
            await store.dispatch(
                workspaceOps.fetchListAsync({
                    ...workbenchList,
                    projectId: "B",
                    fetcher: async () => response("newer"),
                }),
            );
            older.release(outcome);
            await olderRequest;

            const state = store.getState();
            expect(selectors.resultsSelector(state)).toEqual([{ id: "newer", label: "newer" }]);
            expect(selectors.errorSelector(state)).toEqual({});
            expect(selectors.isLoadingSelector(state)).toBe(false);
        },
    );

    test("stays loading when an older request finishes before the newer one", async () => {
        const store = configureStore({}, navigation);
        const older = heldFetcher();
        const newer = heldFetcher();

        const olderRequest = store.dispatch(
            workspaceOps.fetchListAsync({ ...workbenchList, projectId: "A", fetcher: older.fetcher }),
        );
        const newerRequest = store.dispatch(
            workspaceOps.fetchListAsync({ ...workbenchList, projectId: "B", fetcher: newer.fetcher }),
        );
        older.release("success");
        await olderRequest;

        expect(selectors.isLoadingSelector(store.getState())).toBe(true);
        expect(selectors.resultsSelector(store.getState())).toEqual([]);

        newer.release("success");
        await newerRequest;
        expect(selectors.isLoadingSelector(store.getState())).toBe(false);
    });
});

describe("a change of the search parameters", () => {
    const storeOnRouter = () => {
        const router = createMemoryRouter([{ path: "*", element: null }], { initialEntries: ["/workbench"] });
        return { router, store: configureStore({}, routerNavigation(router)) };
    };
    const rows = (store: ReturnType<typeof configureStore>) =>
        selectors.resultsSelector(store.getState()).map((item) => item.id);

    test("hides the previous results right away when it changes the URL", async () => {
        const { router, store } = storeOnRouter();
        await store.dispatch(
            workspaceOps.fetchListAsync({ ...workbenchList, fetcher: async () => response("previous") }),
        );

        store.dispatch(workspaceOps.applyFiltersOp({ textQuery: "new" }));

        expect(router.state.location.search).toContain("textQuery=new");
        expect(rows(store)).toEqual([]);
        expect(selectors.isLoadingSelector(store.getState())).toBe(true);
    });

    test("keeps the results when the URL stays the same", async () => {
        const { router, store } = storeOnRouter();
        store.dispatch(workspaceOps.applyFiltersOp({ textQuery: "same" }));
        await store.dispatch(
            workspaceOps.fetchListAsync({ ...workbenchList, fetcher: async () => response("current") }),
        );
        const search = router.state.location.search;

        store.dispatch(workspaceOps.applyFiltersOp({ textQuery: "same" }));

        expect(router.state.location.search).toBe(search);
        expect(rows(store)).toEqual(["current"]);
        expect(selectors.isLoadingSelector(store.getState())).toBe(false);
    });

    test("ignores the answer of a request started before the change", async () => {
        const { store } = storeOnRouter();
        const older = heldFetcher();
        const olderRequest = store.dispatch(workspaceOps.fetchListAsync({ ...workbenchList, fetcher: older.fetcher }));

        store.dispatch(workspaceOps.applyFiltersOp({ textQuery: "new" }));
        older.release("success");
        await olderRequest;

        expect(rows(store)).toEqual([]);
        expect(selectors.isLoadingSelector(store.getState())).toBe(true);
    });
});
