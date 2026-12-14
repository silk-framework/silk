import { matchRoutes } from "react-router";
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
    },
    {
        path: "/projects/:projectId",
        component: ProjectPage,
    },
    {
        path: "/projects/:projectId/dataset/:taskId/:tab?",
        component: DatasetPage,
    },
    {
        path: "/projects/:projectId/workflow/:taskId/:tab?",
        component: WorkflowPage,
    },
    {
        path: "/projects/:projectId/transform/:taskId/:tab?",
        component: TransformPage,
    },
    {
        path: "/projects/:projectId/linking/:taskId/:tab?",
        component: LinkingPage,
    },
    {
        path: "/projects/:projectId/ruleBlock/:taskId/:tab?",
        component: RuleBlockPage,
    },
    {
        path: "/projects/:projectId/task/:taskId/:tab?",
        component: TaskPage,
    },
    {
        path: "/projects/:projectId/activities",
        component: Activities,
    },
    {
        path: "/projects/:projectId/changes",
        component: ProjectChanges,
    },
    {
        path: "/activities",
        component: Activities,
    },
    {
        path: "/projects/:projectId/item/:pluginId/:taskId/view/:viewId",
        component: TaskPluginView,
        componentOnly: true,
    },
    {
        path: "/deprecatedPlugins",
        component: DeprecatedPlugins,
    },
    {
        path: "*",
        component: NotFoundPage,
    },
];

const matchableRoutes = appRoutes.map(({ path }) => ({ path: getFullRoutePath(path === "*" ? "/*" : path) }));

export function matchWorkbenchRoute(pathname: string): WorkbenchRouteMatch | undefined {
    const match = matchRoutes(matchableRoutes, pathname)?.[0];
    if (match) {
        return { pathname, params: { projectId: match.params.projectId, taskId: match.params.taskId } };
    }
}

export default appRoutes;
