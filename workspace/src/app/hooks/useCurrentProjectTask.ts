import { useMemo } from "react";
import { useLocation } from "react-router";
import { matchWorkbenchRoute, WorkbenchRouteMatch } from "../appRoutes";

/** The project and task of the rendered Workbench route, read from the same location snapshot as the page. */
export function useCurrentProjectTask(): WorkbenchRouteMatch["params"] {
    const { pathname } = useLocation();
    return useMemo(() => matchWorkbenchRoute(pathname)?.params ?? {}, [pathname]);
}
