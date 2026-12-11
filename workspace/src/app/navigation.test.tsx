import React, { useEffect } from "react";
import { act, render } from "@testing-library/react";
import { ConnectedRouter, onLocationChanged } from "connected-react-router";
import { createLocation } from "history";
import { Provider } from "react-redux";
import { useLocation } from "react-router";
import { routerOp, routerSel } from "@ducks/router";
import configureStore, { getHistory } from "./store/configureStore";

it("updates the Redux location and project context before a page starts its work", () => {
    const history = getHistory();
    const originalLocation = history.location;
    history.replace("/workbench/projects/first/task/example/report?context=chat#details");
    const store = configureStore();
    const observed = jest.fn();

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

    const view = render(
        <Provider store={store}>
            <ConnectedRouter history={history}>
                <Page />
            </ConnectedRouter>
        </Provider>,
    );

    try {
        const firstPath = "/workbench/projects/first/task/example/report";
        expect(observed).toHaveBeenLastCalledWith(firstPath, firstPath, "first", "example");
        expect(routerSel.routerSearchSelector(store.getState())).toBe("?context=chat");
        expect(routerSel.hashSelector(store.getState())).toBe("#details");

        act(() => store.dispatch(routerOp.goToPage("projects/second", { projectLabel: "Second project" })));
        const secondPath = "/workbench/projects/second";
        expect(observed).toHaveBeenLastCalledWith(secondPath, secondPath, "second", undefined);
        expect(history.location.state).toEqual({ pageLabels: { projectLabel: "Second project" } });
    } finally {
        view.unmount();
        history.replace(originalLocation);
    }
});

it("derives project and task IDs from the location in the navigation action", () => {
    const store = configureStore();
    const taskLocation = createLocation("/workbench/projects/incoming/workflow/scheduled/report");
    store.dispatch(onLocationChanged(taskLocation, "PUSH"));
    const taskState = store.getState().common;
    expect(taskState.currentProjectId).toBe("incoming");
    expect(taskState.currentTaskId).toBe("scheduled");

    const projectLocation = createLocation("/workbench/projects/next");
    store.dispatch(onLocationChanged(projectLocation, "POP"));
    const projectState = store.getState().common;
    expect(projectState.currentProjectId).toBe("next");
    expect(projectState.currentTaskId).toBeUndefined();
});
