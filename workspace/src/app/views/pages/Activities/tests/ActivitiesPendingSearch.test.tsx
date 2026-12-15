import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { Provider } from "react-redux";
import { AxiosResponse } from "axios";
import { ISearchListRequest, ISearchListResponse } from "@ducks/workspace/requests";
import { FetchResponse } from "../../../../services/fetch/responseInterceptor";
import { routerNavigation } from "@ducks/router/navigation";
import configureStore from "../../../../store/configureStore";
import { workbenchRoutes } from "../../../../RouterOutlet";
import utils from "../ActivitiesUtils";
import Activities from "../index";

jest.mock("../ActivitiesUtils", () => ({
    __esModule: true,
    default: {
        searchActivities: jest.fn(),
        getProjectInfo: jest.fn(async () => ({ data: { label: "Project" } })),
    },
}));
jest.mock("@ducks/common/requests", () => ({
    ...jest.requireActual("@ducks/common/requests"),
    requestSearchConfig: () => new Promise(() => {}),
}));
jest.mock("../ActivityList", () => () => null);
jest.mock("../../Workspace/Filterbar", () => () => null);
jest.mock("../../../shared/PageHeader/PageHeader", () => ({
    usePageHeader: () => ({ pageHeader: null, updatePageHeader: jest.fn() }),
}));
jest.mock("../../../layout/AppLayout/AppLayout", () => ({
    AppLayout: ({ children }: React.PropsWithChildren) => children,
}));

const searchActivities = jest.mocked(utils.searchActivities);

describe("Activities search", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it("does not carry a pending search over to another project", async () => {
        const router = createMemoryRouter(
            workbenchRoutes([
                { path: "/projects/:projectId/activities", loadPage: async () => ({ default: Activities }) },
            ]),
            { initialEntries: ["/workbench/projects/A/activities"] },
        );
        const requests: ISearchListRequest[] = [];
        searchActivities.mockImplementation(async (body) => {
            requests.push(body);
            const data: ISearchListResponse = { total: 0, facets: [], results: [], sortByProperties: [] };
            return new FetchResponse({ data } as AxiosResponse<ISearchListResponse>);
        });
        render(
            <Provider store={configureStore({}, routerNavigation(router))}>
                <RouterProvider router={router} />
            </Provider>,
        );
        await act(async () => {
            await jest.runOnlyPendingTimersAsync();
        });

        fireEvent.change(screen.getByRole("searchbox"), { target: { value: "typed on A" } });
        await act(() => router.navigate("/workbench/projects/B/activities"));
        await act(async () => {
            await jest.advanceTimersByTimeAsync(1000);
        });

        expect(router.state.location.pathname).toBe("/workbench/projects/B/activities");
        expect(router.state.location.search).not.toContain("textQuery");
        expect(requests.filter((body) => body.project === "B")).not.toHaveLength(0);
        expect(requests.filter((body) => body.textQuery)).toEqual([]);
        expect(screen.getByRole("searchbox")).toHaveValue("");
    });

    it("lets a pending search neither follow nor stop leaving the page while the next page's code loads", async () => {
        let loadNextPage: (page: { default: React.ComponentType }) => void = () => {};
        const router = createMemoryRouter(
            workbenchRoutes([
                { path: "/projects/:projectId/activities", loadPage: async () => ({ default: Activities }) },
                {
                    path: "/next",
                    loadPage: () => new Promise((resolve) => (loadNextPage = resolve)),
                },
            ]),
            { initialEntries: ["/workbench/projects/A/activities"] },
        );
        searchActivities.mockImplementation(async () => {
            const data: ISearchListResponse = { total: 0, facets: [], results: [], sortByProperties: [] };
            return new FetchResponse({ data } as AxiosResponse<ISearchListResponse>);
        });
        render(
            <Provider store={configureStore({}, routerNavigation(router))}>
                <RouterProvider router={router} />
            </Provider>,
        );
        await act(async () => {
            await jest.runOnlyPendingTimersAsync();
        });

        fireEvent.change(screen.getByRole("searchbox"), { target: { value: "typed on A" } });
        await act(async () => {
            void router.navigate("/workbench/next");
        });
        await act(async () => {
            await jest.advanceTimersByTimeAsync(1000);
        });
        await act(async () => loadNextPage({ default: () => <div>Next page</div> }));

        expect(await screen.findByText("Next page")).toBeInTheDocument();
        expect(router.state.location.pathname).toBe("/workbench/next");
        expect(router.state.location.search).toBe("");
    });
});
