import { matchRoutes } from "react-router";
import { ComponentType } from "react";
import { matchableRoutes } from "./utils/routerUtils";

export interface IRouteProps {
    /** Path of the route. */
    path: string;
    /** Loads the page's code. The router keeps showing the current page until it has loaded. */
    loadPage: () => Promise<{ default: ComponentType }>;
    /** If true then only the component is shown without header etc. */
    componentOnly?: boolean;
}

export interface WorkbenchRouteMatch {
    pathname: string;
    params: { projectId?: string; taskId?: string };
}

const appRoutes: IRouteProps[] = [
    {
        path: "/",
        loadPage: () => import("./views/pages/Workspace"),
    },
    {
        path: "/projects/:projectId",
        loadPage: () => import("./views/pages/Project"),
    },
    {
        path: "/projects/:projectId/dataset/:taskId/:tab?",
        loadPage: () => import("./views/pages/Dataset"),
    },
    {
        path: "/projects/:projectId/workflow/:taskId/:tab?",
        loadPage: () => import("./views/pages/Workflow"),
    },
    {
        path: "/projects/:projectId/transform/:taskId/:tab?",
        loadPage: () => import("./views/pages/Transform"),
    },
    {
        path: "/projects/:projectId/linking/:taskId/:tab?",
        loadPage: () => import("./views/pages/Linking"),
    },
    {
        path: "/projects/:projectId/ruleBlock/:taskId/:tab?",
        loadPage: () => import("./views/pages/RuleBlock"),
    },
    {
        path: "/projects/:projectId/task/:taskId/:tab?",
        loadPage: () => import("./views/pages/Task"),
    },
    {
        path: "/projects/:projectId/activities",
        loadPage: () => import("./views/pages/Activities"),
    },
    {
        path: "/projects/:projectId/changes",
        loadPage: () => import("./views/pages/ProjectChanges"),
    },
    {
        path: "/activities",
        loadPage: () => import("./views/pages/Activities"),
    },
    {
        path: "/projects/:projectId/item/:pluginId/:taskId/view/:viewId",
        loadPage: () => import("./views/pages/TaskPluginView/TaskPluginView"),
        componentOnly: true,
    },
    {
        path: "/deprecatedPlugins",
        loadPage: () => import("./views/pages/DeprecatedPlugins"),
    },
    {
        path: "*",
        loadPage: () => import("./views/pages/NotFound"),
    },
];

const appRoutePatterns = matchableRoutes(appRoutes);

export function matchWorkbenchRoute(pathname: string): WorkbenchRouteMatch | undefined {
    const match = matchRoutes(appRoutePatterns, pathname)?.[0];
    if (match) {
        return { pathname, params: { projectId: match.params.projectId, taskId: match.params.taskId } };
    }
}

export default appRoutes;
