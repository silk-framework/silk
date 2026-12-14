import { AxiosResponse } from "axios";
import { ISearchListRequest, ISearchListResponse } from "@ducks/workspace/requests";
import { WorkbenchNavigation } from "@ducks/router/navigation";
import { FetchResponse } from "../../../services/fetch/responseInterceptor";
import configureStore from "../../configureStore";
import workspaceOps from "./operations";
import selectors from "./selectors";

const navigation: WorkbenchNavigation = {
    location: () => ({ pathname: "/workbench", search: "", hash: "", state: null, key: "default" }),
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

describe("fetchListAsync", () => {
    test.each(["success", "failure"] as const)(
        "ignores an older request's late %s after a newer request has finished",
        async (outcome) => {
            const store = configureStore({}, navigation);
            const older = heldFetcher();

            const olderRequest = store.dispatch(
                workspaceOps.fetchListAsync({ projectId: "A", fetcher: older.fetcher }),
            );
            await store.dispatch(
                workspaceOps.fetchListAsync({ projectId: "B", fetcher: async () => response("newer") }),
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

        const olderRequest = store.dispatch(workspaceOps.fetchListAsync({ projectId: "A", fetcher: older.fetcher }));
        const newerRequest = store.dispatch(workspaceOps.fetchListAsync({ projectId: "B", fetcher: newer.fetcher }));
        older.release("success");
        await olderRequest;

        expect(selectors.isLoadingSelector(store.getState())).toBe(true);
        expect(selectors.resultsSelector(store.getState())).toEqual([]);

        newer.release("success");
        await newerRequest;
        expect(selectors.isLoadingSelector(store.getState())).toBe(false);
    });
});
