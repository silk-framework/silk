import { IWorkspaceState } from "@ducks/workspace/typings";
import { ICommonState } from "@ducks/common/typings";
import { IErrorState } from "@ducks/error/typings";

export interface IStore {
    common: ICommonState;
    workspace: IWorkspaceState;
    error: IErrorState;
}
