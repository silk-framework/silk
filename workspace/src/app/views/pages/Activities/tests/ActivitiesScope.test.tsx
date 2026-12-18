import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { Provider } from "react-redux";
import { AxiosResponse } from "axios";
import { ISearchListRequest, ISearchListResponse } from "@ducks/workspace/requests";
import { FetchResponse } from "../../../../services/fetch/responseInterceptor";
import { routerNavigation } from "@ducks/router/navigation";
import configureStore from "../../../../store/configureStore";
import { workbenchRoutes } from "../../../../RouterOutlet";
import { requestSearchConfig } from "@ducks/common/requests";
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
    requestSearchConfig: jest.fn(() => new Promise(() => {})),
}));
jest.mock("../ActivityList", () => () => null);
jest.mock("../../Workspace/Filterbar", () => () => null);
jest.mock("../../../shared/SearchBar", () => {
    const react = jest.requireActual("react") as typeof React;
    return {
        __esModule: true,
        default: ({ onSearch }: { onSearch: (textQuery: string) => void }) =>
            react.createElement("button", { onClick: () => onSearch("etl") }, "Search"),
    };
});
jest.mock("../../../shared/PageHeader/PageHeader", () => ({
    usePageHeader: () => ({ pageHeader: null, updatePageHeader: jest.fn() }),
}));
jest.mock("../../../layout/AppLayout/AppLayout", () => ({
    AppLayout: ({ children }: React.PropsWithChildren) => children,
}));

const searchActivities = jest.mocked(utils.searchActivities);
const searchConfigRequest = jest.mocked(requestSearchConfig);

it("scopes every activity request to the rendered project and keeps the global list unscoped", async () => {
    const router = createMemoryRouter(
        workbenchRoutes([
            { path: "/projects/:projectId/activities", loadPage: async () => ({ default: Activities }) },
            { path: "/activities", loadPage: async () => ({ default: Activities }) },
        ]),
        { initialEntries: ["/workbench/projects/A/activities?textQuery=etl"] },
    );
    const requests: { pathname: string; body: ISearchListRequest }[] = [];
    searchActivities.mockImplementation(async (body) => {
        requests.push({ pathname: router.state.location.pathname, body });
        const data: ISearchListResponse = { total: 0, facets: [], results: [], sortByProperties: [] };
        return new FetchResponse({ data } as AxiosResponse<ISearchListResponse>);
    });
    render(
        <Provider store={configureStore({}, routerNavigation(router))}>
            <RouterProvider router={router} />
        </Provider>,
    );
    const requestsFor = (pathname: string) => requests.filter((request) => request.pathname === pathname);

    await waitFor(() => expect(requestsFor("/workbench/projects/A/activities")).not.toHaveLength(0));
    const requestsBeforeSearch = requests.length;
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(requests.length).toBeGreaterThan(requestsBeforeSearch));
    expect(router.state.location.search).not.toContain("project");

    await act(() => router.navigate("/workbench/projects/B/activities?textQuery=etl"));
    await waitFor(() => expect(requestsFor("/workbench/projects/B/activities")).not.toHaveLength(0));
    await act(() => router.navigate("/workbench/activities?textQuery=etl"));
    await waitFor(() => expect(requestsFor("/workbench/activities")).not.toHaveLength(0));

    for (const { body } of requestsFor("/workbench/projects/A/activities")) {
        expect(body).toMatchObject({ project: "A", textQuery: "etl" });
    }
    for (const { body } of requestsFor("/workbench/projects/B/activities")) {
        expect(body).toMatchObject({ project: "B", textQuery: "etl" });
    }
    for (const { body } of requestsFor("/workbench/activities")) {
        expect(body).toMatchObject({ textQuery: "etl" });
        expect(body).not.toHaveProperty("project");
    }
    expect(searchConfigRequest.mock.calls).toEqual([["A"], ["B"], [undefined]]);
});

it("cancels the activity search of a project that is left", async () => {
    const router = createMemoryRouter(
        workbenchRoutes([{ path: "/projects/:projectId/activities", loadPage: async () => ({ default: Activities }) }]),
        { initialEntries: ["/workbench/projects/A/activities"] },
    );
    const signals: { project?: string; signal?: AbortSignal }[] = [];
    searchActivities.mockImplementation(async (body, signal) => {
        signals.push({ project: body.project, signal });
        const data: ISearchListResponse = { total: 0, facets: [], results: [], sortByProperties: [] };
        return new FetchResponse({ data } as AxiosResponse<ISearchListResponse>);
    });
    render(
        <Provider store={configureStore({}, routerNavigation(router))}>
            <RouterProvider router={router} />
        </Provider>,
    );
    await waitFor(() => expect(signals).not.toHaveLength(0));
    expect(signals.every(({ signal }) => signal?.aborted === false)).toBe(true);

    await act(() => router.navigate("/workbench/projects/B/activities"));
    await waitFor(() => expect(signals.some(({ project }) => project === "B")).toBe(true));

    for (const { project, signal } of signals) {
        expect(signal?.aborted).toBe(project === "A");
    }
});

it("keeps the list's page size when searching", async () => {
    const router = createMemoryRouter(
        workbenchRoutes([{ path: "/activities", loadPage: async () => ({ default: Activities }) }]),
        { initialEntries: ["/workbench/activities"] },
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
    await waitFor(() => expect(requests).not.toHaveLength(0));

    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(requests.some((body) => body.textQuery === "etl")).toBe(true));

    expect(requests.filter((body) => body.textQuery === "etl").map((body) => body.limit)).toEqual([25]);
    expect(router.state.location.search).not.toContain("limit");
});
