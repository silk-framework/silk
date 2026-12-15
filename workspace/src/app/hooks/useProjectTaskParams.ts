import { useParams } from "react-router";
import { ProjectTaskParams } from "../views/shared/typings";

/** The project and task IDs of a task page's route. Use only in pages under a task route; it throws without both IDs. */
export function useProjectTaskParams(): ProjectTaskParams {
    const { projectId, taskId } = useParams<keyof ProjectTaskParams>();
    if (!projectId || !taskId) {
        throw new Error("The task route requires a project ID and a task ID");
    }
    return { projectId, taskId };
}
