import { createAction, createReducer, Middleware } from "@reduxjs/toolkit";
import { DataRouter, Location, NavigateOptions, To } from "react-router";

export interface WorkbenchRouterState {
    location: Location<unknown>;
    action: "POP" | "PUSH" | "REPLACE";
}

export const locationChanged = createAction<WorkbenchRouterState>("router/locationChanged");
export const navigateRequested = createAction<{ to: To; options?: NavigateOptions }>("router/navigateRequested");

const initialState: WorkbenchRouterState = {
    location: { pathname: "/", search: "", hash: "", key: "default", state: null },
    action: "POP",
};

export const routerReducer = createReducer(initialState, (builder) => {
    builder.addCase(locationChanged, (_, { payload }) => payload);
});

/** Subscribe before RouterProvider so a destination's first render sees its own Redux location. */
export function synchronizeNavigation(
    router: Pick<DataRouter, "state" | "subscribe">,
    dispatch: (action: ReturnType<typeof locationChanged>) => void,
): () => void {
    let previous: WorkbenchRouterState | undefined;
    const publish = ({ location, historyAction }: DataRouter["state"]) => {
        if (previous?.location === location && previous.action === historyAction) {
            return;
        }
        previous = { location, action: historyAction };
        dispatch(locationChanged(previous));
    };

    const unsubscribe = router.subscribe(publish);
    publish(router.state);
    return unsubscribe;
}

export function navigationMiddleware(
    navigate: (to: To, options?: NavigateOptions) => void | Promise<void>,
): Middleware {
    return () => (next) => (action) => {
        if (navigateRequested.match(action)) {
            return navigate(action.payload.to, action.payload.options);
        }
        return next(action);
    };
}
