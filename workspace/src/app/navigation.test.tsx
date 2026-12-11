import React, { useEffect } from "react";
import { act, render } from "@testing-library/react";
import { createMemoryRouter, NavigationType, Outlet, useLocation } from "react-router";
import { RouterProvider } from "react-router-dom";
import { Provider, useSelector } from "react-redux";
import { commonSel } from "@ducks/common";
import { routerOp, routerSel } from "@ducks/router";
import configureStore from "./store/configureStore";
import { locationChanged, synchronizeNavigation } from "@ducks/router/navigation";

it("gives a newly mounted destination the current route from Redux during its first render", async () => {
    const observed = jest.fn();
    const destination = "/workbench/projects/second";
    function Destination() {
        const pathname = useSelector(routerSel.pathnameSelector);
        const projectId = useSelector(commonSel.currentProjectIdSelector);
        useEffect(() => {
            observed(pathname, projectId);
        }, []);
        return null;
    }

    const router = createMemoryRouter(
        [
            {
                element: <Outlet />,
                children: [
                    { path: "/workbench/projects/first", element: <div>First project</div> },
                    { path: destination, element: <Destination /> },
                ],
            },
        ],
        { initialEntries: ["/workbench/projects/first"] },
    );
    const store = configureStore({}, (to, options) => router.navigate(to, options));
    synchronizeNavigation(router, store.dispatch);
    render(
        <Provider store={store}>
            <RouterProvider router={router} />
        </Provider>,
    );

    await act(() => router.navigate(destination));

    expect(observed.mock.calls).toEqual([[destination, "second"]]);
});

it("updates the Redux location and project context before a page starts its work", async () => {
    const observed = jest.fn();
    const firstPath = "/workbench/projects/first/task/example/report";
    const secondPath = "/workbench/projects/second";
    const router = createMemoryRouter(
        [
            {
                path: "*",
                element: <Page />,
            },
        ],
        {
            initialEntries: [
                {
                    pathname: firstPath,
                    search: "?context=chat",
                    hash: "#details",
                    state: { panel: "editor", pageLabels: { projectLabel: "First project", taskLabel: "Old name" } },
                },
            ],
        },
    );
    const store = configureStore({}, (to, options) => router.navigate(to, options));
    synchronizeNavigation(router, store.dispatch);

    function Page() {
        const { pathname } = useLocation();
        useEffect(() => {
            const state = store.getState();
            observed(
                pathname,
                routerSel.pathnameSelector(state),
                state.common.currentProjectId,
                state.common.currentTaskId,
            );
        }, [pathname]);
        return null;
    }

    render(
        <Provider store={store}>
            <RouterProvider router={router} />
        </Provider>,
    );

    expect(observed).toHaveBeenLastCalledWith(firstPath, firstPath, "first", "example");
    expect(routerSel.routerSearchSelector(store.getState())).toBe("?context=chat");
    expect(routerSel.hashSelector(store.getState())).toBe("#details");

    await act(async () => {
        store.dispatch(routerOp.updateLocationState(firstPath, "first", { label: "New name" }, "example"));
    });
    expect(store.getState().router.location).toMatchObject({
        pathname: firstPath,
        search: "?context=chat",
        hash: "#details",
        state: { panel: "editor", pageLabels: { projectLabel: "First project", taskLabel: "New name" } },
    });

    await act(async () => {
        await store.dispatch(routerOp.goToPage("projects/second", { projectLabel: "Second project" }));
    });
    expect(observed).toHaveBeenLastCalledWith(secondPath, secondPath, "second", undefined);
    expect(store.getState().router.location.state).toEqual({ pageLabels: { projectLabel: "Second project" } });

    await act(async () => {
        store.dispatch(routerOp.updateLocationState(secondPath, "second", { label: "Renamed project" }));
    });
    expect(store.getState().router.location.state).toEqual({ pageLabels: { projectLabel: "Renamed project" } });

    store.dispatch(routerOp.updateLocationState(secondPath, "second", { label: "Other task" }, "other"));
    store.dispatch(routerOp.updateLocationState(firstPath, "first", { label: "Late update" }, "example"));
    expect(routerSel.pathnameSelector(store.getState())).toBe(secondPath);
    expect(store.getState().router.location.state).toEqual({ pageLabels: { projectLabel: "Renamed project" } });
});

it("derives project and task IDs from the location in the navigation action", () => {
    const store = configureStore({}, jest.fn());
    const changeLocation = (pathname: string, action: NavigationType) =>
        store.dispatch(
            locationChanged({
                location: { pathname, search: "", hash: "", key: "test", state: null },
                action,
            }),
        );

    changeLocation("/workbench/projects/incoming/workflow/scheduled/report", NavigationType.Push);
    expect(store.getState().common.currentProjectId).toBe("incoming");
    expect(store.getState().common.currentTaskId).toBe("scheduled");

    changeLocation("/workbench/projects/next", NavigationType.Pop);
    expect(store.getState().common.currentProjectId).toBe("next");
    expect(store.getState().common.currentTaskId).toBeUndefined();
});
