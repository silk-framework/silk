import { Edge, NodeSelectionChange, ReactFlowInstance, XYPosition } from "@xyflow/react";
import React from "react";
import {
    IRuleOperator,
    IRuleOperatorNode,
    RuleEditorPatchableNodeProjection,
    RuleOperatorNodeParameters,
} from "../RuleEditor.typings";
import { ExternalRuleModelChangeCallbacks, RuleEditorElement, RuleEditorNode } from "../model/RuleEditorModel.typings";
import { NodeDimensions } from "@eccenca/gui-elements";

export interface RuleEditorSelection {
    node: ReadonlySet<string>;
    edge: ReadonlySet<string>;
}

export const emptySelection: RuleEditorSelection = { node: new Set(), edge: new Set() };

/**
 * The rule editor model context that contains objects and methods related to the rule model of the editor, i.e.
 * of the underlying nodes and edges that are displayed in the visual editor.
 *
 * @param ITEM_TYPE The interface of the rule based item that is being edited.
 * @param OPERATOR_TYPE The interface of the operators that can be placed in the editor.
 */
export interface RuleEditorModelContextProps {
    /** The rule nodes and edges. */
    elements: RuleEditorElement[];
    nodes: RuleEditorNode[];
    edges: Edge[];
    selection: RuleEditorSelection;
    applySelectionChanges: (changes: NodeSelectionChange[], kind: "node" | "edge") => void;
    /** Increases whenever the complete rule model has been rebuilt. */
    initializationGeneration: number;
    initializing: boolean;
    saving: boolean;
    /** An operator insertion is waiting for its default parameter labels. */
    operatorInsertionPending: boolean;
    /** If the model is set to read-only. */
    isReadOnly(): boolean;
    /** Same as above. Should be used where state change is pushed into the component. */
    readOnly: boolean;
    /** Sets the read-only mode of the model. If the function is not defined, read-only mode cannot be changed. */
    setIsReadOnly?: (readOnly: boolean) => any;
    reactFlowInstance?: ReactFlowInstance;
    setReactFlowInstance: (instance: ReactFlowInstance) => void;
    /** Save the current rule. */
    saveRule: () => Promise<boolean> | boolean;
    /** Non-blocking warnings returned by the last successful save. */
    saveWarningMessages: string[];
    /** If there are unsaved changes. */
    unsavedChanges: boolean;
    /** Number of selected nodes copied */
    copiedNodesCount: number;
    /** Executes an operation that will change the model. */
    executeModelEditOperation: IModelActions;
    /** Undo last changes. Return true if changes have been undone. */
    undo: () => boolean;
    /** If there are changes that can be undone. */
    canUndo: boolean;
    /** Redo last undone changes. Return true if changes have been redone. */
    redo: () => boolean;
    /** If there are changes that can be redone. */
    canRedo: boolean;
    /** Reset the editor to the currently saved state. */
    resetToSavedState: () => boolean;
    /** True if resetting to the saved state must clear undo/redo history. */
    resetToSavedStateClearsHistory: boolean;
    /** Where the current editor state is relative to the latest saved state. */
    savedStatePosition?: "before" | "current" | "after";
    /** Returns true if this is a valid edge, false otherwise. */
    isValidEdge: (
        sourceNodeId: string,
        targetNodeId: string,
        targetHandleId: string,
        reconnectingEdge?: Edge,
    ) => boolean;
    /** The input port positions of the target node before which the source node can be inserted as input.
     * Empty if inserting is not supported, e.g. for nodes with a fixed number of ports, or the connection is not valid.
     *
     * @param reconnectingEdge The existing edge if its end is moved.
     */
    insertPositions: (sourceNodeId: string, targetNodeId: string, reconnectingEdge?: Edge) => number[];
    /** Center the node having the given ID.
     * Returns true if the node has been found and centered, else false. */
    centerNode: (nodeId: string) => boolean;
    /** Get the current rule as IRuleOperatorNode objects. */
    ruleOperatorNodes: () => IRuleOperatorNode[];
    /** Executes an external non-canvas change and registers it in the current undo/redo transaction. */
    executeExternalRuleModelChange: (change: ExternalRuleModelChangeCallbacks) => void;
    /** Update specific current rule nodes' rendered metadata projection and record the change in model history. */
    updateRuleOperatorNodeMetaData: (
        nodeIds: string[],
        patch: (node: IRuleOperatorNode) => RuleEditorPatchableNodeProjection,
    ) => void;
    /** The ID of the rule editor canvas element. */
    canvasId: string;
    /** Notification that is shown below the canvas. */
    notification?: React.JSX.Element;
}

export interface IModelActions {
    /** Starts a new change transaction. All actions after this will be handled as a single transaction, e.g. can be undone/redone as on operation. */
    startChangeTransaction: () => void;
    /** Add sticky note node as new node */
    addStickyNode: (stickyNote: string, position: XYPosition, color: string) => void;
    /** Add a rule operator as new rule node. */
    addNode: (ruleOperator: IRuleOperator, position: XYPosition) => void;
    /** Add node by plugin type and ID. */
    addNodeByPlugin: (
        pluginType: string,
        pluginId: string,
        position: XYPosition,
        overwriteParameterValues?: RuleOperatorNodeParameters,
        overwriteNodeMetaData?: RuleEditorPatchableNodeProjection,
    ) => void;
    /** Delete a rule node. */
    deleteNode: (nodeId: string) => void;
    /** Delete multiple rules nodes at once. */
    deleteNodes: (nodeIds: string[]) => void;
    deleteSelection: (nodeIds: string[], edgeIds?: string[]) => void;
    /** Add an edge between two nodes. */
    addEdge: (
        sourceNodeId: string,
        targetNodeId: string,
        // If target handle is undefined, connect to the first free handle
        targetHandleId: string | undefined,
        previousTargetHandle?: string,
    ) => void;
    reconnectEdge: (edge: Edge, source: string, target: string, targetHandle?: string) => void;
    /** Insert the source node as input at the given position of the target node. The existing inputs keep their order.
     * An existing connection of the source node is moved. Does nothing if this is not one of the `insertPositions`. */
    insertEdge: (sourceNodeId: string, targetNodeId: string, position: number, reconnectingEdge?: Edge) => void;
    /** Copy and paste a selection of nodes. Move pasted selection by the defined offset. */
    copyAndPasteNodes: (nodeIds: string[], offset?: XYPosition) => void;
    /** Just copy a selection of nodes. */
    copyNodes: (nodeIds: string[]) => void;
    /** Move nodes to the given positions in one undoable edit. */
    moveNodePositions: (positions: ReadonlyMap<string, XYPosition>) => void;
    /** changes the size of a node to the given new dimensions */
    changeSize: (nodeId: string, newNodeDimension: NodeDimensions | undefined) => void;
    /** changes stickyNode properties such as style and content */
    changeStickyNodeProperties: (nodeId: string, color?: string, content?: string) => void;
    /** Change a single node parameter.
     *
     * @param nodeId Node affected by parameter change.
     * @param parameterId The parameter that is being changed.
     * @param newValue The new value of the parameter.
     * @param autoStartTransaction If this is true, new transactions are automatically started if the previous operation
     *                             was not changing the exact same parameter. Default is true.
     */
    changeNodeParameter: (
        nodeId: string,
        parameterId: string,
        newValue: string | undefined,
        autoStartTransaction?: boolean,
    ) => void;
    /** Automatically layout the rule nodes. */
    autoLayout: (startTransaction?: boolean) => void;
}

const NOP = () => {};

export const ruleEditorModelActionsDefaultValue: IModelActions = {
    startChangeTransaction: NOP,
    addStickyNode: NOP,
    deleteNode: NOP,
    deleteNodes: NOP,
    deleteSelection: NOP,
    addNode: NOP,
    copyAndPasteNodes: NOP,
    moveNodePositions: NOP,
    changeNodeParameter: NOP,
    addEdge: NOP,
    reconnectEdge: NOP,
    insertEdge: NOP,
    autoLayout: NOP,
    addNodeByPlugin: NOP,
    changeSize: NOP,
    copyNodes: NOP,
    changeStickyNodeProperties: NOP,
};

export const ruleEditorModelContextDefaultValue: RuleEditorModelContextProps = {
    /** The nodes and edges of the rules graph. */
    elements: [],
    nodes: [],
    edges: [],
    selection: emptySelection,
    applySelectionChanges: NOP,
    initializationGeneration: 0,
    initializing: false,
    saving: false,
    operatorInsertionPending: false,
    /** Set to true if the model is in read-only mode. */
    isReadOnly: () => false,
    readOnly: false,
    setReactFlowInstance: NOP,
    saveRule: () => {
        return false;
    },
    saveWarningMessages: [],
    unsavedChanges: false,
    copiedNodesCount: 0,
    executeModelEditOperation: ruleEditorModelActionsDefaultValue,
    undo: () => false,
    canUndo: false,
    redo: () => false,
    canRedo: false,
    resetToSavedState: () => false,
    resetToSavedStateClearsHistory: false,
    isValidEdge: () => true,
    insertPositions: () => [],
    centerNode: () => true,
    ruleOperatorNodes: () => [],
    executeExternalRuleModelChange: NOP,
    updateRuleOperatorNodeMetaData: () => {},
    canvasId: "canvasId",
};

/** Creates a rule editor model context that contains the actual rule model and low-level update functions. */
export const RuleEditorModelContext = React.createContext<RuleEditorModelContextProps>(
    ruleEditorModelContextDefaultValue,
);
