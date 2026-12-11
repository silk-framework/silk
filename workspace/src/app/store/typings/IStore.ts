import { IWorkspaceState } from "@ducks/workspace/typings";
import { ICommonState } from "@ducks/common/typings";
import { WorkbenchRouterState } from "@ducks/router/navigation";
import { IErrorState } from "@ducks/error/typings";

export interface IStore {
    common: ICommonState;
    workspace: IWorkspaceState;
    router: WorkbenchRouterState;
    error: IErrorState;
}
