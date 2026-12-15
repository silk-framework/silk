import { useMemo } from "react";
import { useLocation } from "react-router";
import { matchWorkbenchRoute, WorkbenchRouteMatch } from "../appRoutes";

/**
 * The project and task of the rendered Workbench route, read from the same location snapshot as the page.
 * Re-renders its component on every location change, including query changes; in a heavy component, read it in a
 * small wrapper that passes the IDs to a memoized child.
 */
export function useCurrentProjectTask(): WorkbenchRouteMatch["params"] {
    const { pathname } = useLocation();
    return useMemo(() => matchWorkbenchRoute(pathname)?.params ?? {}, [pathname]);
}
