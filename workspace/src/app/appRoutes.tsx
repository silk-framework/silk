import { matchPath } from "react-router";
import { ComponentType, lazy } from "react";
import { getFullRoutePath } from "./utils/routerUtils";

const DashboardPage = lazy(() => import("./views/pages/Workspace"));
const ProjectPage = lazy(() => import("./views/pages/Project"));
const DatasetPage = lazy(() => import("./views/pages/Dataset"));
const WorkflowPage = lazy(() => import("./views/pages/Workflow"));
const TransformPage = lazy(() => import("./views/pages/Transform"));
const LinkingPage = lazy(() => import("./views/pages/Linking"));
const RuleBlockPage = lazy(() => import("./views/pages/RuleBlock"));
const TaskPage = lazy(() => import("./views/pages/Task"));
const TaskPluginView = lazy(() => import("./views/pages/TaskPluginView/TaskPluginView"));
const NotFoundPage = lazy(() => import("./views/pages/NotFound"));
const Activities = lazy(() => import("./views/pages/Activities"));
const ProjectChanges = lazy(() => import("./views/pages/ProjectChanges"));
const DeprecatedPlugins = lazy(() => import("./views/pages/DeprecatedPlugins"));

export interface IRouteProps {
    /** Path of the route. */
    path: string;
    component?: ComponentType;
    exact?: boolean;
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
        component: DashboardPage,
        exact: true,
    },
    {
        path: "/projects/:projectId",
        component: ProjectPage,
        exact: true,
    },
    {
        path: "/projects/:projectId/dataset/:taskId/:tab?",
        component: DatasetPage,
        exact: true,
    },
    {
        path: "/projects/:projectId/workflow/:taskId/:tab?",
        component: WorkflowPage,
        exact: true,
    },
    {
        path: "/projects/:projectId/transform/:taskId/:tab?",
        component: TransformPage,
        exact: true,
    },
    {
        path: "/projects/:projectId/linking/:taskId/:tab?",
        component: LinkingPage,
        exact: true,
    },
    {
        path: "/projects/:projectId/ruleBlock/:taskId/:tab?",
        component: RuleBlockPage,
        exact: true,
    },
    {
        path: "/projects/:projectId/task/:taskId/:tab?",
        component: TaskPage,
        exact: true,
    },
    {
        path: "/projects/:projectId/activities",
        component: Activities,
        exact: true,
    },
    {
        path: "/projects/:projectId/changes",
        component: ProjectChanges,
        exact: true,
    },
    {
        path: "/activities",
        component: Activities,
        exact: true,
    },
    {
        path: "/projects/:projectId/item/:pluginId/:taskId/view/:viewId",
        component: TaskPluginView,
        exact: true,
        componentOnly: true,
    },
    {
        path: "/deprecatedPlugins",
        component: DeprecatedPlugins,
        exact: true,
    },
    {
        path: "*",
        component: NotFoundPage,
        exact: false,
    },
];

export function matchWorkbenchRoute(pathname: string): WorkbenchRouteMatch | undefined {
    for (const route of appRoutes) {
        const match = matchPath<WorkbenchRouteMatch["params"]>(pathname, {
            path: getFullRoutePath(route.path),
            exact: route.exact,
        });
        if (match) {
            return { pathname: match.url, params: match.params };
        }
    }
}

export default appRoutes;
