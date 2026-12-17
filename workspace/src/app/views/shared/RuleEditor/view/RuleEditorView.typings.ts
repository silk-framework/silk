import type { OnConnectStartParams } from "@xyflow/react";

/** State that is maintained during creation of a new edge. */
export interface IRuleEditorViewConnectState {
    // If there is an active connect operation going on, i.e. the user is currently creating a new connection
    connectOperationActive: boolean;
    // If the edge has already been connected to a handle
    edgeConnected: boolean;
    // The parameters of the current connection action
    connectParams?: OnConnectStartParams;
}
