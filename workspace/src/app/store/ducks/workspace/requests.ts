import {
    IAppliedFacetState,
    IDetailedProjectPrefixes,
    IFacetState,
    IProjectExecutionStatus,
    IProjectImportDetails,
    IRecentlyViewedItem,
    ISearchResultsServer,
    ISorterListItemState,
    ITaskLink,
    Keywords,
    TaskContextResponse,
} from "@ducks/workspace/typings";
import fetch from "../../../services/fetch";
import { coreApi, legacyApiEndpoint, projectApi, workspaceApi } from "../../../utils/getApiEndpoint";
import { FetchResponse } from "../../../services/fetch/responseInterceptor";
import { IAutocompleteDefaultResponse, IProjectTask } from "@ducks/shared/typings";
import { TaskContext } from "../../../views/shared/projectTaskTabView/projectTaskTabView.typing";
import { CodeAutocompleteFieldValidationResult } from "@eccenca/gui-elements/src/components/AutoSuggestion/AutoSuggestion";
import { ItemType } from "@ducks/router/operations";
import qs from "qs";

export interface ISearchListRequest {
    limit?: number;
    offset?: number;
    sortBy?: string;
    sortOrder?: string;
    project?: string;
    facets?: IAppliedFacetState[];
    textQuery?: string;
    itemType?: ItemType;
}

export interface ISearchListResponse {
    total: number;
    facets: IFacetState[];
    results: ISearchResultsServer[];
    sortByProperties: ISorterListItemState[];
}

export interface ICreateProjectPayload {
    id?: string;
    metaData: {
        label: string;
        description?: string;
    };
    groups?: string[];
}

const handleError = (e) => {
    return e.errorResponse;
};

export const requestSearchList = async (
    payload: ISearchListRequest,
    signal?: AbortSignal,
): Promise<ISearchListResponse | never> => {
    try {
        const { data } = await fetch({
            url: workspaceApi("/searchItems"),
            method: "post",
            body: payload,
            signal,
        });
        return data;
    } catch (e) {
        throw handleError(e);
    }
};

export const requestRemoveProject = async (itemId: string): Promise<FetchResponse<void>> => {
    return await fetch({
        url: legacyApiEndpoint(`/projects/${itemId}`),
        method: "DELETE",
    });
};

export const requestRemoveTask = async (
    itemId: string,
    projectId?: string,
    removeDependentTasks: boolean = false,
): Promise<FetchResponse<void>> => {
    return await fetch({
        url:
            legacyApiEndpoint(`/projects/${projectId}/tasks/${itemId}`) +
            (removeDependentTasks ? "?removeDependentTasks=true" : ""),
        method: "DELETE",
    });
};

interface CloneProjectRequestData {
    metaData: ItemMetaData;
    newTaskId?: string;
    groups?: string[];
}

export interface ItemMetaData {
    label: string;
    description?: string;
    tags?: string[];
}

interface IClonedItem {
    id: string;
    detailsPage: string;
}

/** Properties required for access control. In general access control is currently only decided on group membership. */
export interface AccessControlConfig {
    groups: string[];
}

export interface UserData extends AccessControlConfig {
    uri: string;
    label: string;
    /** An admin always has access to all projects. */
    isAccessControlAdmin: boolean;
}

const accessControlEndpoint = (projectId: string) => projectApi(`${projectId}/accessControl`);

/** Fetches project access control information. */
export const fetchProjectAccessControl = (projectId: string): Promise<FetchResponse<AccessControlConfig>> =>
    fetch({ url: accessControlEndpoint(projectId), method: "GET" });

export const updateProjectAccessControl = (
    projectId: string,
    projectAcl: AccessControlConfig,
): Promise<FetchResponse<AccessControlConfig>> =>
    fetch({ url: accessControlEndpoint(projectId), method: "PUT", body: projectAcl });

/** Fetches data about the logged-in user. */
export const fetchUserData = (): Promise<FetchResponse<UserData>> => fetch({ url: coreApi("/user"), method: "GET" });

/** Fetches the list of known access control groups. */
export const fetchAccessControlGroups = (): Promise<FetchResponse<AccessControlGroup[]>> =>
    fetch({ url: coreApi("/accessControl/groups"), method: "GET" });

export interface AccessControlGroup {
    id: string;
}

export const requestCopyProject = async (projectId: string, payload: any) => {
    return fetch({
        url: legacyApiEndpoint(`/projects/${projectId}/copy`),
        method: "POST",
        body: payload,
    });
};

export const requestCopyTask = async (projectId: string, taskId: string, payload: any) => {
    return fetch({
        url: legacyApiEndpoint(`/projects/${projectId}/tasks/${taskId}/copy`),
        method: "POST",
        body: payload,
    });
};

/** Clone a task in the same project.
 *
 * @param taskId Task that should be cloned
 * @param projectId Clone inside this project.
 * @param payload Additional parameters.
 * @param newTaskId Optional ID for the new task.
 */
export const requestCloneTask = async (
    taskId: string,
    projectId: string,
    payload: any,
    newTaskId?: string,
): Promise<FetchResponse<IClonedItem>> => {
    let body = { ...payload };
    if (newTaskId) {
        body.newTaskId = newTaskId;
    }
    return fetch({
        url: workspaceApi(`/projects/${projectId}/tasks/${taskId}/clone`),
        method: "POST",
        body,
    });
};

/** Clones an existing project. */
export const requestCloneProject = async (
    projectId: string,
    payload: CloneProjectRequestData,
): Promise<FetchResponse<IClonedItem>> => {
    return fetch({
        url: workspaceApi(`/projects/${projectId}/clone`),
        method: "POST",
        body: payload,
    });
};

//missing-type
export const requestCreateTask = async (payload, projectId): Promise<FetchResponse<IProjectTask>> => {
    return fetch({
        url: legacyApiEndpoint(`/projects/${projectId}/tasks`),
        method: "POST",
        body: payload,
    });
};

// Update project task
export const requestUpdateProjectTask = async (projectId: string, itemId: string, payload): Promise<void> => {
    try {
        const { data } = await fetch({
            url: legacyApiEndpoint(`/projects/${projectId}/tasks/${itemId}`),
            method: "PATCH",
            body: payload,
        });
        return data;
    } catch (e) {
        throw handleError(e);
    }
};

//missing-type
export const requestCreateProject = async (payload: ICreateProjectPayload): Promise<any | never> => {
    try {
        const { data } = await fetch({
            url: workspaceApi(`/projects`),
            method: "POST",
            body: payload,
        });
        return data;
    } catch (e) {
        throw handleError(e);
    }
};

/** Fetch effective project prefixes. */
export const requestProjectPrefixes = async (projectId: string): Promise<FetchResponse<Record<string, string>>> => {
    return fetch({
        url: workspaceApi(`/projects/${projectId}/prefixes`),
    });
};

/** Fetch project and workspace prefixes separately. */
export const requestDetailedProjectPrefixes = async (
    projectId: string,
): Promise<FetchResponse<IDetailedProjectPrefixes>> => {
    return fetch({
        url: workspaceApi(`/projects/${projectId}/prefixes/detailed`),
    });
};

//missing-type
export const requestChangePrefixes = async (
    prefixName: string,
    prefixUri: string,
    projectId: string,
): Promise<any | never> => {
    const { data } = await fetch({
        url: workspaceApi(`/projects/${projectId}/prefixes/${prefixName}`),
        method: "PUT",
        body: prefixUri,
    });
    return data;
};

//missing-type
export const requestRemoveProjectPrefix = async (prefixName: string, projectId: string): Promise<any | never> => {
    const { data } = await fetch({
        url: workspaceApi(`/projects/${projectId}/prefixes/${prefixName}`),
        method: "DELETE",
    });
    return data;
};

//missing-type
export const requestIfResourceExists = async (projectId: string, resourceName: string): Promise<boolean> => {
    try {
        const { data } = await fetch({
            url: legacyApiEndpoint(`/projects/${projectId}/files/metadata`),
            query: {
                path: resourceName,
            },
        });
        return "size" in data;
    } catch (e) {
        if (e.isHttpError && e.httpStatus === 404) {
            return false;
        }
        throw e;
    }
};

/** Remove a project file resource. */
export const requestRemoveProjectResource = async (projectId: string, resourceName: string): Promise<void> => {
    try {
        await fetch({
            url: legacyApiEndpoint(`/projects/${projectId}/files`),
            query: {
                path: resourceName,
            },
            method: "DELETE",
        });
    } catch (e) {
        throw handleError(e);
    }
};

/** Returns all tasks that depend on a specific resource. */
export const projectFileResourceDependents = async (
    projectId: string,
    resourceName: string,
): Promise<FetchResponse<ITaskLink[]>> => {
    return fetch({
        url: legacyApiEndpoint(`/projects/${projectId}/files/usage`),
        query: {
            path: resourceName,
        },
    });
};

//missing-type
export const requestWarningList = async (projectId: string): Promise<any | never> => {
    try {
        const { data } = await fetch({
            url: workspaceApi(`/projects/${projectId}/failedTasksReport`),
        });
        return data;
    } catch (e) {
        throw handleError(e);
    }
};

//missing-type
export const requestWarningMarkdown = async (taskId: string, projectId: string): Promise<any | never> => {
    try {
        const { data } = await fetch({
            url: workspaceApi(`/projects/${projectId}/failedTasksReport/${taskId}`),
            headers: {
                Accept: "text/markdown",
                "Content-Type": "text/markdown",
            },
        });
        return data;
    } catch (e) {
        throw handleError(e);
    }
};

const projectImportEndpoint = (projectImportId: string) => workspaceApi(`/projectImport/${projectImportId}`);

/** Fetch the project import details for the previously uploaded project file. */
export const requestProjectImportDetails = async (
    projectImportId: string,
): Promise<FetchResponse<IProjectImportDetails>> => {
    return fetch({
        url: projectImportEndpoint(projectImportId),
    });
};

/** Deletes the project import resource and the uploaded file in the backend. */
export const requestDeleteProjectImport = async (projectImportId: string): Promise<FetchResponse<void>> => {
    return fetch({
        url: projectImportEndpoint(projectImportId),
        method: "DELETE",
    });
};

/** Start the actual project import for the previously uploaded project file.
 *
 * @param projectImportId The project import ID.
 * @param generateNewId   If the project should be imported under a freshly generated ID. E.g. when there already exists a project with the same ID.
 * @param overwriteExistingProject If set to true, then a project with the same ID will be overwritten, else the request would fail.
 * @param groups Groups for the ACL.
 * @param newProjectId Custom destination ID; cannot be combined with generateNewId.
 */
export const requestStartProjectImport = async (
    projectImportId: string,
    generateNewId: boolean,
    overwriteExistingProject: boolean,
    groups?: string[],
    newProjectId?: string,
): Promise<FetchResponse<void>> => {
    const params: { generateNewId: boolean; overwriteExisting: boolean; groups?: string[]; newProjectId?: string } = {
        generateNewId,
        newProjectId,
        overwriteExisting: overwriteExistingProject,
    };
    if (groups) {
        params.groups = groups;
    }
    const url = projectImportEndpoint(projectImportId) + "?" + qs.stringify(params, { arrayFormat: "repeat" });
    return fetch({
        url,
        method: "POST",
    });
};

/** When the actual project import has been started, this endpoint will inform about the progress. */
export const requestProjectImportExecutionStatus = async (
    projectImportId: string,
): Promise<FetchResponse<IProjectExecutionStatus>> => {
    return fetch({
        url: projectImportEndpoint(projectImportId) + "/status",
    });
};

/** Fetch the recently viewed items of the current user. */
export const recentlyViewedItems = async (): Promise<FetchResponse<IRecentlyViewedItem[]>> => {
    return fetch({
        url: workspaceApi("/recentlyViewedItems"),
    });
};

//get all tags for a project
export const requestProjectTags = async (projectId: string): Promise<FetchResponse<{ tags: Keywords }>> =>
    fetch({
        url: workspaceApi(`/projects/${projectId}/tags`),
    });

/** Import the "movies" example project. */
export const importExampleProjectRequest = async (): Promise<FetchResponse<void>> => {
    return fetch({
        url: legacyApiEndpoint("movies/importExample"),
        method: "POST",
    });
};

/** Fetch the project URI of a project. */
export const requestProjectUri = async (projectId: string): Promise<FetchResponse<{ uri: string }>> => {
    return fetch({
        url: projectApi(`${projectId}/uri`),
    });
};

/** Searches for properties in the global vocabulary cache. */
export const requestSearchForGlobalVocabularyProperties = async (
    textQuery: string,
    limit: number,
    projectId?: string,
): Promise<FetchResponse<IAutocompleteDefaultResponse[]>> => {
    return fetch({
        url: workspaceApi("vocabularies/property/search"),
        query: {
            textQuery,
            limit,
            projectId,
        },
    });
};

/** Fetches additional information for the given task context. */
export const requestTaskContextInfo = async (
    projectId: string,
    taskId: string,
    taskContext: TaskContext,
): Promise<FetchResponse<TaskContextResponse>> => {
    return fetch({
        url: projectApi(`/${projectId}/taskContext`),
        method: "POST",
        body: {
            taskId,
            taskContext,
        },
    });
};

/** Validates a YAML string.
 * @param yaml The YAML string that should be validated.
 * @param nestingAllowed If the YAML can be nested, else each value has to be atomic.
 * @param expectMap If the root element must be a Map. */
export const validateYaml = async (
    yaml: string,
    nestingAllowed: boolean,
    expectMap: boolean,
): Promise<FetchResponse<CodeAutocompleteFieldValidationResult>> => {
    return fetch({
        url: workspaceApi("/validation/yaml"),
        method: "POST",
        body: {
            yaml,
            nestingAllowed,
            expectMap,
        },
    });
};

/** Clears (the content of) a dataset. */
export const clearDataset = async (projectId: string, datasetId: string): Promise<FetchResponse<void>> => {
    const url = projectApi(`${projectId}/datasets/${datasetId}/content`);
    return fetch({
        url,
        method: "DELETE",
    });
};
