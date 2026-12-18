import qs from "qs";
import { WorkbenchThunk } from "./navigation";
import { SERVE_PATH } from "../../../constants/path";
import { matchWorkbenchRoute } from "../../../appRoutes";
import { IMetadata } from "@ducks/shared/typings";
import { ISearchResultsServer } from "@ducks/workspace/typings";

interface IQueryParams {
    [key: string]: any;
}

export interface IPageLabels {
    pageTitle?: string;
    projectLabel?: string;
    taskLabel?: string;
    itemType?: string;
}

export type ItemType = "dataset" | "transform" | "linking" | "ruleBlock" | "workflow" | "task" | "project";

const itemTypeToPathMap: Record<string, ItemType> = {
    Transform: "transform",
    Linking: "linking",
    RuleBlock: "ruleBlock",
    Workflow: "workflow",
    CustomTask: "task",
    Dataset: "dataset",
};

export const itemTypeToPath = (itemType: string): string => {
    const str = itemType[0].toUpperCase() + itemType.slice(1);
    if (itemTypeToPathMap[str]) {
        return itemTypeToPathMap[str];
    } else {
        return "task";
    }
};

/** Updates the query of the current page. Does nothing while the page is being left, which it would interrupt. */
const setQueryString = (
    queryParams: IQueryParams,
    options: { preserveKeys?: readonly string[] } = {},
): WorkbenchThunk => {
    return (_dispatch, _getState, navigation) => {
        if (navigation.isNavigating()) {
            return;
        }
        const location = navigation.location();
        const currentQuery = Object.create(null);
        const previousQuery = qs.parse(location.search, { ignoreQueryPrefix: true, comma: true });
        for (const key of options.preserveKeys ?? []) {
            if (previousQuery[key] !== undefined) {
                currentQuery[key] = previousQuery[key];
            }
        }

        Object.keys(queryParams).forEach((paramName) => {
            const value = queryParams[paramName];
            const validValue = Array.isArray(value) ? value : value.toString();

            if (validValue && validValue.length) {
                currentQuery[paramName] = validValue;
            } else {
                delete currentQuery[paramName];
            }
        });

        const qsStr = `${location.pathname}?${qs.stringify(currentQuery, {
            arrayFormat: "comma",
        })}`;
        void navigation.navigate(qsStr);
    };
};

/**
 * Navigates to a specific page of the application.
 * @param path       The path of the page. This may be an absolute or relative path. If it starts with a '/' it will
 *                   be considered an absolute path, else it will be considered as relative to the '/workspace' path.
 * @param pageLabels The labels of the target page, e.g. page title and labels for parts of the breadcrumb.
 */
const goToPage = (path: string, pageLabels: IPageLabels = {} as IPageLabels): WorkbenchThunk<void | Promise<void>> => {
    return (_dispatch, _getState, navigation) => {
        return navigation.navigate(absolutePageUrl(path), { state: { pageLabels } });
    };
};

export const absolutePageUrl = (path: string): string => {
    const isAbsolute = path.startsWith("/");
    return isAbsolute ? path : path ? SERVE_PATH + prependSlash(path) : SERVE_PATH;
};

// Prepend a "/" in front of the path if it is missing.
const prependSlash = function (path: string) {
    if (!path.startsWith("/") && !path.startsWith("?")) {
        return "/" + path;
    } else {
        return path;
    }
};

const goToTaskPage = (task: ISearchResultsServer): WorkbenchThunk => {
    const { projectId, type, id, label } = task;
    return (dispatch) => {
        dispatch(
            goToPage(`projects/${projectId}/${itemTypeToPath(type)}/${id}`, {
                taskLabel: label,
                itemType: itemTypeToPath(type),
            }),
        );
    };
};

export const taskUrl = (projectId: string, taskType: string, taskId: string): string => {
    return absolutePageUrl(`projects/${projectId}/${itemTypeToPath(taskType)}/${taskId}`);
};

const replacePage = (path: string, pageLabels: IPageLabels): WorkbenchThunk => {
    const to = path.startsWith("/") ? path : `${SERVE_PATH}/${path}`;
    return (_dispatch, _getState, navigation) => {
        void navigation.navigate(to, { replace: true, state: { pageLabels } });
    };
};

const updateLocationState = (
    forPath: string,
    projectId: string | undefined,
    metaData: IMetadata,
    taskId?: string,
): WorkbenchThunk => {
    return (_dispatch, _getState, navigation) => {
        const location = navigation.location();
        if (navigation.isNavigating() || location.pathname !== absolutePageUrl(forPath)) {
            return;
        }
        const params = matchWorkbenchRoute(location.pathname)?.params;
        if (
            !params?.projectId ||
            (projectId && projectId !== params.projectId) ||
            (taskId && taskId !== params.taskId)
        ) {
            return;
        }

        const label = params.taskId ? "taskLabel" : "projectLabel";
        const previousState = location.state as { pageLabels?: IPageLabels } | null;
        void navigation.navigate(
            { pathname: location.pathname, search: location.search, hash: location.hash },
            {
                replace: true,
                state: { ...previousState, pageLabels: { ...previousState?.pageLabels, [label]: metaData.label } },
            },
        );
    };
};

const routerOps = {
    setQueryString,
    goToPage,
    replacePage,
    updateLocationState,
    goToTaskPage,
    itemTypeToPath,
};

export default routerOps;
