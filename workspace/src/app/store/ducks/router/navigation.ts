import type { ThunkAction, UnknownAction } from "@reduxjs/toolkit";
import type { DataRouter, Location, NavigateOptions, To } from "react-router";
import type { IStore } from "../../typings/IStore";

/** The router as Redux thunks see it: its location at the time of the call and its navigation command. */
export interface WorkbenchNavigation {
    location(): Location;
    navigate(to: To, options?: NavigateOptions): void | Promise<void>;
}

export type WorkbenchThunk<Result = void> = ThunkAction<Result, IStore, WorkbenchNavigation, UnknownAction>;

export function routerNavigation(router: Pick<DataRouter, "state" | "navigate">): WorkbenchNavigation {
    return {
        location: () => router.state.location,
        navigate: (to, options) => router.navigate(to, options),
    };
}
