import React, { useEffect } from "react";
import { Edge, NodeSelectionChange, ReactFlowInstance, useNodesInitialized, XYPosition } from "@xyflow/react";
import { emptySelection, RuleEditorModelContext, RuleEditorSelection } from "../contexts/RuleEditorModelContext";
import { RuleEditorContext, RuleEditorContextProps } from "../contexts/RuleEditorContext";
import { IOperatorCreateContext, IOperatorNodeOperations, ruleEditorModelUtilsFactory } from "./RuleEditorModel.utils";
import { useTranslation } from "react-i18next";
import {
    IParameterSpecification,
    IRuleOperator,
    IRuleOperatorNode,
    isDynamicPortSpecification,
    minInputPortCount,
    RULE_EDITOR_NOTIFICATION_INSTANCE,
    RuleEditorPatchableNodeProjection,
    RuleEditorValidationNode,
    RuleEditorValidationOperatorNode,
    RuleOperatorNodeParameters,
} from "../RuleEditor.typings";
import {
    AddEdge,
    AddNode,
    ChangeNodeMetaData,
    ChangeNodeParameter,
    ChangeNodePosition,
    ChangeNodeSize,
    ChangeNumberOfInputHandles,
    ChangeStickyNodeProperties,
    DeleteEdge,
    DeleteNode,
    ExecuteExternalRuleModelChange,
    ExternalRuleModelChangeCallbacks,
    PreparedClipboardPaste,
    RuleEditorElement,
    RuleEditorNode,
    RuleEditorNodeParameterValue,
    RuleModelChanges,
    RuleModelChangesFactory,
    RuleModelChangeType,
    RuleNodeCopySerialization,
    StickyNodePropType,
} from "./RuleEditorModel.typings";
import { parseRuleClipboardTask, RuleClipboardError } from "./ruleClipboard";
import reactFlowUtils from "../../ReactFlow/ReactFlow.utils";
import { NodeContent, RuleNodeContentProps } from "../view/ruleNode/NodeContent";
import { maxNumberValuePicker, setConditionalMap } from "../../../../utils/basicUtils";
import { RuleEditorEvaluationContext, RuleEditorEvaluationContextProps } from "../contexts/RuleEditorEvaluationContext";
import {
    InteractionGate,
    Markdown,
    HandleDefaultProps,
    NodeContentProps,
    nodeDefaultUtils,
    NodeDimensions,
    Notification,
    ReactFlowHotkeyContext,
    StickyNote,
} from "@eccenca/gui-elements";
import { LINKING_NODE_TYPES } from "@eccenca/gui-elements/src/cmem/react-flow/configuration/typing";
import StickyMenuButton from "../view/components/StickyMenuButton";
import { InputPathFunctions } from "../view/ruleNode/PathInputOperator";
import { RuleNodeMenu } from "../view/ruleNode/RuleNodeMenu";
import { requestRuleOperatorPluginDetails } from "@ducks/common/requests";
import useErrorHandler from "../../../../hooks/useErrorHandler";
import { PUBLIC_URL } from "../../../../constants/path";
import { copyToClipboard } from "../../../../utils/copyToClipboard";

export interface RuleEditorModelProps {
    /** The children that work on this rule model. */
    children: React.JSX.Element | React.JSX.Element[];
}

// Object to denote transaction boundaries between change operations
const TRANSACTION_BOUNDARY = "Transaction boundary";
const SAVED_STATE_MARKER = "Saved state marker";
type SavedStatePosition = "before" | "current" | "after";
interface SavedStateMarker {
    type: typeof SAVED_STATE_MARKER;
    version: number;
}
type ChangeStackType = RuleModelChanges | typeof TRANSACTION_BOUNDARY | SavedStateMarker;

/** Used for internal use. Allows to traverse the rule tree efficiently. */
interface RuleTreeNode {
    inputs: (string | undefined)[];
    output: string | undefined;
    node: RuleEditorValidationOperatorNode;
}
/** The actual rule model, i.e. the model that is displayed in the editor.
 *  All rule model changes must happen here.
 *  It contains the main (core) rule editor logic. */
export const RuleEditorModel = ({ children }: RuleEditorModelProps) => {
    const { t } = useTranslation();
    const { registerError } = useErrorHandler();
    /** If set, then the model cannot be modified. */
    const [readOnlyState] = React.useState<{ enabled: boolean }>({ enabled: false });
    const [saving, setSaving] = React.useState(false);
    const savePending = React.useRef(false);
    const pendingOperatorInsertions = React.useRef(0);
    const [operatorInsertionPending, setOperatorInsertionPending] = React.useState(false);
    const editGeneration = React.useRef(0);
    const isReadOnly = () => readOnlyState.enabled || savePending.current;
    const invalidatePendingEdits = () => {
        pendingOperatorInsertions.current = 0;
        setOperatorInsertionPending(false);
        return ++editGeneration.current;
    };
    /** react-flow instance used for fit-view (after init) and centering nodes from the model. */
    const [reactFlowInstance, setReactFlowInstance] = React.useState<ReactFlowInstance | undefined>(undefined);
    /** The nodes and edges of the rule editor. */
    const [elements, setElements] = React.useState<RuleEditorElement[]>([]);
    /** Increases whenever all canvas elements are reconstructed from the rule model. */
    const [initializationGeneration, setInitializationGeneration] = React.useState(0);
    /** Track the current elements, since the API methods changing the elements when run subsequently will otherwise work with the same elements.
     * Use the function changeElementsInternal to modify the elements instead of directly changing them. */
    const [current] = React.useState<{ elements: RuleEditorElement[]; evaluateQuickly: boolean }>({
        elements: [],
        evaluateQuickly: false,
    });
    /** Rule editor context. */
    const ruleEditorContext = React.useContext<RuleEditorContextProps>(RuleEditorContext);
    /** The rule editor change history that will be used to UNDO changes. The changes are in the order they have been executed. */
    const [ruleUndoStack] = React.useState<ChangeStackType[]>([]);
    /** If there are changes that can be undone. */
    const [canUndo, setCanUndo] = React.useState<boolean>(false);
    /** Stores the REDO history. The order is how the changes were executed by the corresponding UNDO operation. */
    const [ruleRedoStack] = React.useState<ChangeStackType[]>([]);
    /** If there are changes that can be redone, i.e. that have been previously undone. */
    const [canRedo, setCanRedo] = React.useState<boolean>(false);
    /** Manages the parameters of rule nodes. Only stores diffs to the original value. */
    const [nodeParameters] = React.useState<Map<string, Map<string, RuleEditorNodeParameterValue>>>(new Map());
    const nodesInitialized = useNodesInitialized();
    /** Map from node ID to (original) rule operator node. Used for validating connections. */
    const [nodeMap] = React.useState<Map<string, RuleTreeNode>>(new Map());
    // Stores the language filter config for each node, so the config object can be used in dependency lists.
    const inputPathFunctionsConfigs = React.useRef<Map<string, InputPathFunctions>>(new Map());
    const [evaluationCounter, setEvaluationCounter] = React.useState(0);
    const ruleEvaluationContext: RuleEditorEvaluationContextProps =
        React.useContext<RuleEditorEvaluationContextProps>(RuleEditorEvaluationContext);
    const [evaluateQuickly, setEvaluateQuickly] = React.useState(false);
    const [readOnly, _setIsReadOnly] = React.useState(false);
    /** True while the editor is initializing. */
    const [initializing, setInitializing] = React.useState(true);
    const [utils] = React.useState(ruleEditorModelUtilsFactory());
    const nodes = React.useMemo(() => utils.elementNodes(elements), [elements, utils]);
    const edges = React.useMemo(() => utils.elementEdges(elements), [elements, utils]);
    const pendingViewportSetup = React.useRef<{
        generation: number;
        needsLayout: boolean;
        highlightId?: string;
        started?: boolean;
    }>();
    /** ID of the rule editor canvas. This is needed for the auto-layout operation. */
    const canvasId = `ruleEditor-react-flow-canvas-${ruleEditorContext.instanceId}`;
    const [selection, setSelection] = React.useState(emptySelection);
    const currentSelection = React.useRef(selection);
    const [copiedNodesCount, setCopiedNodesCount] = React.useState<number>(0);
    // Flag if the rule has already been changed once
    const [savedOnce, setSavedOnce] = React.useState(false);
    const [saveWarningMessages, setSaveWarningMessages] = React.useState<string[]>([]);
    const [notification, setNotification] = React.useState<React.JSX.Element | undefined>();
    const savedStateVersion = React.useRef(0);
    const [savedStatePosition, setSavedStatePosition] = React.useState<SavedStatePosition | undefined>(undefined);
    const savedRuleState = React.useRef<{
        ruleOperatorNodes: IRuleOperatorNode[];
        stickyNotes: StickyNote[];
        externalSavedState?: unknown;
    }>();
    // Nothing can be unsaved before the editor has loaded; reporting it would arm the navigation prompts meanwhile.
    const unsavedChanges =
        !initializing && (savedStatePosition !== "current" || (!savedOnce && ruleEditorContext.saveInitiallyEnabled));
    const hotkeyContext = React.useContext(ReactFlowHotkeyContext);
    const onRuleOperatorNodesChangeRef = React.useRef(ruleEditorContext.onRuleOperatorNodesChange);
    onRuleOperatorNodesChangeRef.current = ruleEditorContext.onRuleOperatorNodesChange;

    const ruleTreeNodeData = (node: IRuleOperatorNode): RuleEditorValidationOperatorNode => ({
        nodeId: node.nodeId,
        pluginId: node.pluginId,
        pluginType: node.pluginType,
        inputsCanBeSwitched: node.inputsCanBeSwitched,
        label: node.label,
    });

    const clearTextSelection = React.useCallback(() => {
        if (document.getSelection) {
            if (document.getSelection()?.empty) {
                // Chrome
                document.getSelection()!.empty();
            } else if (document.getSelection()?.removeAllRanges) {
                // Firefox
                document.getSelection()!.removeAllRanges();
            }
        }
    }, []);

    const updateSelection = (next: RuleEditorSelection) => {
        currentSelection.current = next;
        setSelection(next);
    };

    const selectElements = (nodes: RuleEditorNode[], edges: Edge[] = []) => {
        clearTextSelection();
        updateSelection({ node: new Set(nodes.map(({ id }) => id)), edge: new Set(edges.map(({ id }) => id)) });
    };

    const updateElements = (nextElements: RuleEditorElement[]) => {
        current.elements = nextElements;
        const selected = currentSelection.current;
        if (selected.node.size || selected.edge.size) {
            const surviving = { node: new Set<string>(), edge: new Set<string>() };
            for (const element of nextElements) {
                const kind = utils.isNode(element) ? "node" : "edge";
                if (selected[kind].has(element.id)) {
                    surviving[kind].add(element.id);
                }
            }
            if (surviving.node.size !== selected.node.size || surviving.edge.size !== selected.edge.size) {
                updateSelection(surviving);
            }
        }
        setElements(nextElements);
    };

    const applySelectionChanges = (changes: NodeSelectionChange[], kind: keyof RuleEditorSelection) => {
        if (!changes.length) {
            return;
        }
        const selected = currentSelection.current;
        const ids = new Set(selected[kind]);
        const elements = kind === "node" ? utils.elementNodes(current.elements) : utils.elementEdges(current.elements);
        const existingIds = new Set(elements.map(({ id }) => id));
        for (const change of changes) {
            if (change.selected && existingIds.has(change.id)) {
                ids.add(change.id);
            } else {
                ids.delete(change.id);
            }
        }
        clearTextSelection();
        updateSelection({ ...selected, [kind]: ids });
    };

    React.useEffect(() => {
        if (copiedNodesCount) {
            setTimeout(() => {
                setCopiedNodesCount(0);
            }, 3000);
        }
    }, [copiedNodesCount]);

    React.useEffect(() => {
        if (ruleEditorContext.readOnlyMode || hotkeyContext.hotKeysDisabled) {
            return;
        }
        const handlePaste = async (e: ClipboardEvent) => {
            const target = e.target as HTMLElement | null;
            if (
                !target ||
                target.tagName === "INPUT" ||
                target.tagName === "TEXTAREA" ||
                // Covers CodeMirror editors: the paste target is inside a contenteditable element
                target.isContentEditable ||
                // Detached targets (e.g. CodeMirror internals) cannot be attributed to the canvas
                !target.isConnected
            ) {
                // The paste goes into a text input, not the canvas
                return;
            }
            await pasteNodes(e);
        };
        const handleCopy = (e: ClipboardEvent) => {
            const target = e.target;
            if (
                (target instanceof HTMLElement &&
                    (target.matches("input, textarea, select") || target.isContentEditable)) ||
                document.getSelection()?.toString()
            ) {
                return;
            }
            copyNodes([...currentSelection.current.node], e);
        };
        window.addEventListener("paste", handlePaste);
        window.addEventListener("copy", handleCopy);

        return () => {
            window.removeEventListener("paste", handlePaste);
            window.removeEventListener("copy", handleCopy);
        };
    }, [nodeParameters, ruleEditorContext, reactFlowInstance, hotkeyContext.hotKeysDisabled]);

    const edgeType = (ruleOperatorNode?: RuleEditorValidationOperatorNode) => {
        if (ruleOperatorNode) {
            switch (ruleOperatorNode.pluginType) {
                case "PathInputOperator":
                case "InputPortOperator":
                case "TransformOperator":
                case "RuleBlock":
                    return "value";
                case "ComparisonOperator":
                case "AggregationOperator":
                    return "score";
                default:
                    return "step";
            }
        }
        return "step";
    };

    const setIsReadOnly = (enabled: boolean) => {
        readOnlyState.enabled = enabled;
        _setIsReadOnly(enabled);
    };

    React.useEffect(() => {
        const unSavedChangesFunc = ruleEditorContext.viewActions?.unsavedChanges;
        unSavedChangesFunc && unSavedChangesFunc(unsavedChanges);
    }, [unsavedChanges]);

    React.useEffect(() => {
        // Reset model on ID changes
        setSaveWarningMessages([]);
        pendingViewportSetup.current = undefined;
        invalidatePendingEdits();
        setInitializing(true);
        updateElements([]);
        selectElements([]);
    }, [ruleEditorContext.projectId, ruleEditorContext.editedItemId]);

    React.useEffect(() => {
        onRuleOperatorNodesChangeRef.current?.(ruleOperatorNodes());
    }, [elements]);

    /** Convert initial operator nodes to react-flow model. */
    React.useEffect(() => {
        if (
            ruleEditorContext.initialRuleOperatorNodes &&
            ruleEditorContext.operatorSpec &&
            ruleEditorContext.operatorList &&
            reactFlowInstance
        ) {
            initModel();
        }
    }, [
        ruleEditorContext.projectId,
        ruleEditorContext.initialRuleOperatorNodes,
        ruleEditorContext.operatorSpec,
        ruleEditorContext.operatorList,
        reactFlowInstance,
    ]);

    React.useEffect(() => {
        setIsReadOnly(!!ruleEditorContext.readOnlyMode);
    }, [ruleEditorContext.readOnlyMode]);

    const isValidEdge = (
        sourceNodeId: string,
        targetNodeId: string,
        targetHandleId: string,
        reconnectingEdge?: Edge,
    ) => {
        // Convert rule tree nodes to a real (lazy) tree structure for validation convenience
        const convertNode = (ruleTreeNode: RuleTreeNode): RuleEditorValidationNode => {
            return {
                node: ruleTreeNode.node,
                inputs: () => {
                    return ruleTreeNode.inputs.map((input, index) => {
                        const isReconnectedInput =
                            reconnectingEdge?.target === ruleTreeNode.node.nodeId &&
                            reconnectingEdge.targetHandle === String(index) &&
                            reconnectingEdge.source === input;
                        return !isReconnectedInput && input && nodeMap.has(input)
                            ? convertNode(nodeMap.get(input)!)
                            : undefined;
                    });
                },
                output: () => {
                    const isReconnectedOutput =
                        reconnectingEdge?.source === ruleTreeNode.node.nodeId &&
                        reconnectingEdge.target === ruleTreeNode.output;
                    return !isReconnectedOutput && ruleTreeNode.output && nodeMap.has(ruleTreeNode.output)
                        ? convertNode(nodeMap.get(ruleTreeNode.output)!!)
                        : undefined;
                },
            };
        };
        if (sourceNodeId === targetNodeId) {
            return false;
        }
        const sourceNode = nodeMap.get(sourceNodeId);
        const targetNode = nodeMap.get(targetNodeId);
        const targetInputIdx = Number.parseInt(targetHandleId);
        return sourceNode && targetNode && Number.isInteger(targetInputIdx)
            ? ruleEditorContext.validateConnection(convertNode(sourceNode), convertNode(targetNode), targetInputIdx)
            : true;
    };

    // Start
    useEffect(() => {
        if (evaluateQuickly) {
            const timeout = setTimeout(
                () => ruleEvaluationContext.startEvaluation(ruleOperatorNodes(), ruleEditorContext.editedItem, true),
                500,
            );
            return () => clearTimeout(timeout);
        }
    }, [evaluationCounter, evaluateQuickly]);

    /** Inline rule evaluation */
    React.useEffect(() => {
        current.evaluateQuickly =
            ruleEvaluationContext.supportsEvaluation && ruleEvaluationContext.supportsQuickEvaluation;
        setEvaluateQuickly(current.evaluateQuickly);
    }, [ruleEvaluationContext.supportsEvaluation, ruleEvaluationContext.supportsQuickEvaluation]);

    React.useEffect(() => {
        const error = ruleEvaluationContext.ruleValidationError;
        if (error && error.nodeErrors.length > 0) {
            const nodeId = error.nodeErrors[0].nodeId;
            const node = utils.nodeById(elements, nodeId);
            if (node) {
                centerNodeInCanvas(node);
                highlightNodes([nodeId], { intent: "warning" }, true);
            }
        } else {
            clearHighlighting();
        }
    }, [ruleEvaluationContext.ruleValidationError]);

    // Sets the quick evaluation flag to signal that a new quick evaluation should be triggered.
    const triggerQuickEvaluation = () => {
        // Only trigger if it currently makes sense
        if (current.evaluateQuickly) {
            setEvaluationCounter((c) => c + 1);
        }
    };

    /** Elements should only be changed via this function when needing the current elements.
     *
     * @param changeFn      The function that changes the elements.
     * @param adjustInputPorts Whether to reconcile the nodes' input handles after the change.
     */
    const changeElementsInternal = (
        changeFn: (elements: RuleEditorElement[]) => RuleEditorElement[],
        adjustInputPorts: boolean = false,
    ) => {
        const nextElements = changeFn(current.elements);
        updateElements(adjustInputPorts && !isReadOnly() ? fixNodeInputPortsInternal(nextElements) : nextElements);
    };

    /** Checks if there is the right amount of input handles per node and adjusts them if needed. */
    const fixNodeInputPortsInternal = (elements: RuleEditorElement[]): RuleEditorElement[] => {
        const maxOccupiedHandle = new Map<string, number>();
        // Compute the larges handle index per node
        utils.elementEdges(elements).forEach((edge) => {
            const targetHandle = Number.parseInt(edge.targetHandle ?? "");
            if (!Number.isNaN(targetHandle)) {
                setConditionalMap(maxOccupiedHandle, edge.target, targetHandle, maxNumberValuePicker);
            }
        });
        const handleChangeOperations: ChangeNumberOfInputHandles[] = [];
        const changedElements = elements.map((elem) => {
            if (utils.isNode(elem)) {
                const node = utils.asNode(elem)!!;
                const dynamicPorts = node.data.businessData.dynamicPorts ?? false;
                const currentInputHandles = utils.inputHandles(node);
                const maxOccupiedHandleId = maxOccupiedHandle.get(node.id) ?? -1;
                // Only need to adjust nodes with dynamic input ports that have too many or not enough handles
                if (
                    dynamicPorts &&
                    (currentInputHandles.length > maxOccupiedHandleId + 2 ||
                        currentInputHandles.length <= maxOccupiedHandleId + 1)
                ) {
                    const newNumberOfHandles = maxOccupiedHandleId + 2;
                    handleChangeOperations.push({
                        type: "Change number of input handles",
                        nodeId: node.id,
                        from: currentInputHandles.length,
                        to: newNumberOfHandles,
                    });
                    const nodeWithNewHandles: RuleEditorNode = {
                        ...node,
                        data: {
                            ...node.data,
                            handles: [...utils.nonInputHandles(node), ...utils.createInputHandles(newNumberOfHandles)],
                        },
                    };
                    return nodeWithNewHandles;
                } else {
                    return node;
                }
            } else {
                return elem;
            }
        });
        // Add handle change actions to change stack
        if (handleChangeOperations.length > 0) {
            addRuleModelChange({ operations: handleChangeOperations }, false);
        }
        return changedElements;
    };

    /**
     * UNDO/REDO handling.
     **/

    const isSavedStateMarker = (change: ChangeStackType | undefined): change is SavedStateMarker => {
        return typeof change === "object" && "type" in change && change.type === SAVED_STATE_MARKER;
    };

    const isRuleModelChanges = (change: ChangeStackType | undefined): change is RuleModelChanges => {
        return typeof change === "object" && "operations" in change;
    };

    const hasRuleModelChanges = (changeStack: ChangeStackType[]) => {
        return changeStack.some(isRuleModelChanges);
    };

    const updateCanUndo = () => setCanUndo(hasRuleModelChanges(ruleUndoStack));
    const updateCanRedo = () => setCanRedo(hasRuleModelChanges(ruleRedoStack));

    const moveTopSavedStateMarkers = (fromStack: ChangeStackType[], toStack: ChangeStackType[]) => {
        while (isSavedStateMarker(fromStack[fromStack.length - 1])) {
            toStack.push(fromStack.pop()!);
        }
    };

    const isCurrentSavedStateMarker = (change: ChangeStackType | undefined): change is SavedStateMarker => {
        return isSavedStateMarker(change) && change.version === savedStateVersion.current;
    };

    const currentSavedStateMarkerIndex = (changeStack: ChangeStackType[]) => {
        return changeStack.findIndex(isCurrentSavedStateMarker);
    };

    const syncSavedStatePosition = () => {
        const currentVersion = savedStateVersion.current;
        if (!currentVersion) {
            setSavedStatePosition(undefined);
            return;
        }
        let undoStackMarkerIndex = -1;
        for (let idx = ruleUndoStack.length - 1; idx >= 0; idx--) {
            const change = ruleUndoStack[idx];
            if (isSavedStateMarker(change) && change.version === currentVersion) {
                undoStackMarkerIndex = idx;
                break;
            }
        }
        if (undoStackMarkerIndex >= 0) {
            setSavedStatePosition(undoStackMarkerIndex === ruleUndoStack.length - 1 ? "current" : "after");
            return;
        }
        const redoStackHasMarker = ruleRedoStack.some(
            (change) => isSavedStateMarker(change) && change.version === currentVersion,
        );
        setSavedStatePosition(redoStackHasMarker || savedStatePosition === "before" ? "before" : "after");
    };

    const markSavedState = (
        ruleOperatorNodesToMark: IRuleOperatorNode[],
        stickyNotesToMark: StickyNote[],
        externalSavedState: unknown,
    ) => {
        savedStateVersion.current += 1;
        savedRuleState.current = {
            ruleOperatorNodes: JSON.parse(JSON.stringify(ruleOperatorNodesToMark)),
            stickyNotes: JSON.parse(JSON.stringify(stickyNotesToMark)),
            externalSavedState,
        };
        ruleUndoStack.push({ type: SAVED_STATE_MARKER, version: savedStateVersion.current });
        setSavedStatePosition("current");
    };

    /** Starts a new change transaction than can be undone/redone in one step. */
    const startChangeTransaction = () => {
        if (!isReadOnly()) {
            ruleUndoStack.push(TRANSACTION_BOUNDARY);
        }
    };

    const startRedoChangeTransaction = (): void => {
        ruleRedoStack.push(TRANSACTION_BOUNDARY);
    };

    /** Returns inverted model change operations, i.e. that will revert the changes done by the provided changes. */
    const invertModelChanges = (ruleModelChange: RuleModelChanges): RuleModelChanges => {
        const invertedModelChanges = [...ruleModelChange.operations].reverse().map((op) => revertedModelChange(op));
        return { operations: invertedModelChanges };
    };

    /** Returns a reverted model change operation, i.e. that rolls back the change. */
    const revertedModelChange = (undoOp: RuleModelChangeType): RuleModelChangeType => {
        switch (undoOp.type) {
            case "Add node":
                return { type: "Delete node", node: undoOp.node };
            case "Delete node":
                return { type: "Add node", node: undoOp.node };
            case "Execute external rule model change":
                return {
                    type: "Execute external rule model change",
                    do: undoOp.undo,
                    undo: undoOp.do,
                };
            case "Change node parameter":
                return {
                    type: "Change node parameter",
                    nodeId: undoOp.nodeId,
                    parameterId: undoOp.parameterId,
                    from: undoOp.to,
                    to: undoOp.from,
                };
            case "Change node metadata":
                return {
                    type: "Change node metadata",
                    nodeId: undoOp.nodeId,
                    from: undoOp.to,
                    to: undoOp.from,
                };
            case "Change node position":
                return { type: "Change node position", nodeId: undoOp.nodeId, from: undoOp.to, to: undoOp.from };
            case "Add edge":
                return { type: "Delete edge", edge: undoOp.edge };
            case "Delete edge":
                return { type: "Add edge", edge: undoOp.edge };
            case "Change number of input handles":
                return {
                    type: "Change number of input handles",
                    nodeId: undoOp.nodeId,
                    from: undoOp.to,
                    to: undoOp.from,
                };
            case "Change node size":
                return {
                    type: "Change node size",
                    nodeId: undoOp.nodeId,
                    from: undoOp.to,
                    to: undoOp.from,
                };
            case "Change sticky node style or content":
                return {
                    type: "Change sticky node style or content",
                    nodeId: undoOp.nodeId,
                    from: undoOp.to,
                    to: undoOp.from,
                };
        }
    };

    /** Undo the last change-transaction. */
    const undo = (): boolean => {
        if (isReadOnly()) {
            return false;
        }
        const changesToUndo = changeTransactionOperations(ruleUndoStack, ruleRedoStack);
        if (changesToUndo.length > 0) {
            // Undo changes and create redo transaction
            startRedoChangeTransaction();
            // Changes must be undone in the reversed order
            const reversedChanges = [...changesToUndo].reverse().map((change) => invertModelChanges(change));
            reversedChanges.forEach((change) => addRedoRuleModelChange(change));
            // Execute it on the react-flow model
            changeElementsInternal((els) => {
                let currentElements = els;
                reversedChanges.forEach((change) => {
                    currentElements = executeRuleModelChangeInternal(change, currentElements, true);
                });
                return currentElements;
            });
            selectElements([]);
        }
        updateCanUndo();
        updateCanRedo();
        syncSavedStatePosition();
        return changesToUndo.length > 0;
    };

    /** Redo the last change-transaction. */
    const redo = () => {
        if (isReadOnly()) {
            return false;
        }
        const changesToRedo = changeTransactionOperations(ruleRedoStack, ruleUndoStack);
        if (changesToRedo.length > 0) {
            // Redo changes and create Undo transaction
            startChangeTransaction();
            // Changes must be redone in the reversed order
            const invertedChanges = [...changesToRedo].reverse().map((change) => invertModelChanges(change));
            invertedChanges.forEach((change) => addRuleModelChange(change, false));
            // Execute it on the react-flow model
            changeElementsInternal((els) => {
                let currentElements = els;
                invertedChanges.forEach((change) => {
                    currentElements = executeRuleModelChangeInternal(change, currentElements, true);
                });
                return currentElements;
            });
        }
        moveTopSavedStateMarkers(ruleRedoStack, ruleUndoStack);
        updateCanUndo();
        updateCanRedo();
        syncSavedStatePosition();
        return changesToRedo.length > 0;
    };

    /** Returns the last change transaction of the given change stack. */
    const changeTransactionOperations = (
        changeStack: ChangeStackType[],
        skippedMarkerTargetStack: ChangeStackType[],
    ) => {
        // Find first real operation
        let op = changeStack.pop();
        while (isSavedStateMarker(op)) {
            skippedMarkerTargetStack.push(op);
            op = changeStack.pop();
        }
        while (changeStack.length > 0 && op === TRANSACTION_BOUNDARY) {
            op = changeStack.pop();
            while (isSavedStateMarker(op)) {
                skippedMarkerTargetStack.push(op);
                op = changeStack.pop();
            }
        }
        // Add all operations until transaction boundary is hit
        const changesToUndo: RuleModelChanges[] = [];
        while (op != null && op !== TRANSACTION_BOUNDARY) {
            if (isSavedStateMarker(op)) {
                skippedMarkerTargetStack.push(op);
            } else {
                changesToUndo.push(op);
            }
            op = changeStack.pop();
        }
        return changesToUndo.reverse();
    };

    const moveUndoQueueToSavedState = (): boolean => {
        const savedStateIndex = currentSavedStateMarkerIndex(ruleUndoStack);
        if (savedStateIndex < 0) {
            return false;
        }
        while (!isCurrentSavedStateMarker(ruleUndoStack[ruleUndoStack.length - 1])) {
            const changesToUndo = changeTransactionOperations(ruleUndoStack, ruleRedoStack);
            if (changesToUndo.length === 0) {
                return false;
            }
            startRedoChangeTransaction();
            [...changesToUndo]
                .reverse()
                .map((change) => invertModelChanges(change))
                .forEach((change) => addRedoRuleModelChange(change));
        }
        return true;
    };

    const moveRedoQueueToSavedState = (): boolean => {
        if (currentSavedStateMarkerIndex(ruleRedoStack) < 0) {
            return false;
        }
        while (!isCurrentSavedStateMarker(ruleUndoStack[ruleUndoStack.length - 1])) {
            const changesToRedo = changeTransactionOperations(ruleRedoStack, ruleUndoStack);
            if (changesToRedo.length === 0) {
                moveTopSavedStateMarkers(ruleRedoStack, ruleUndoStack);
                break;
            }
            startChangeTransaction();
            [...changesToRedo]
                .reverse()
                .map((change) => invertModelChanges(change))
                .forEach((change) => addRuleModelChange(change, false));
            moveTopSavedStateMarkers(ruleRedoStack, ruleUndoStack);
        }
        return isCurrentSavedStateMarker(ruleUndoStack[ruleUndoStack.length - 1]);
    };

    const moveHistoryQueuesToSavedState = (): boolean => {
        if (isCurrentSavedStateMarker(ruleUndoStack[ruleUndoStack.length - 1])) {
            return true;
        }
        return moveUndoQueueToSavedState() || moveRedoQueueToSavedState();
    };

    const savedStateCanBeRestoredFromHistory = (): boolean => {
        return currentSavedStateMarkerIndex(ruleUndoStack) >= 0 || currentSavedStateMarkerIndex(ruleRedoStack) >= 0;
    };

    /** Adds a change action to the REDO stack. */
    const addRedoRuleModelChange = (ruleModelChange: RuleModelChanges) => {
        ruleRedoStack.push(ruleModelChange);
        setCanRedo(true);
    };

    /** Adds a change action to the history / UNDO stack. */
    const addRuleModelChange = (ruleModelChange: RuleModelChanges, resetRedoStack: boolean) => {
        if (isReadOnly()) {
            return;
        }
        // Clear redo stack, starting a new "branch", former redo operations might have become invalid
        addOrMergeRuleModelChange(ruleModelChange);
        if (resetRedoStack) {
            ruleRedoStack.splice(0);
            updateCanRedo();
        }
        updateCanUndo();
        setSavedStatePosition((position) =>
            position === "before" ? "before" : savedStateVersion.current ? "after" : undefined,
        );
    };

    /** Adds a rule model change and in some cases merges them. */
    const addOrMergeRuleModelChange = (ruleModelChanges: RuleModelChanges) => {
        const lastChange = asChangeNodeParameter(ruleUndoStack[ruleUndoStack.length - 1]);
        const parameterChange = asChangeNodeParameter(ruleModelChanges);

        if (
            parameterChange &&
            lastChange &&
            parameterChange.nodeId === lastChange.nodeId &&
            parameterChange.parameterId === lastChange.parameterId
        ) {
            ruleUndoStack.pop();
            ruleUndoStack.push(ruleModelChanges);
        } else {
            ruleUndoStack.push(ruleModelChanges);
        }
    };

    /** Groups rule model changes, so they can be executed more efficiently. */
    const groupedRuleModelChanges = (ruleModelChange: RuleModelChanges): RuleModelChangeType[][] => {
        const groupedChanges: RuleModelChangeType[][] = [];
        let currentType: string | undefined = undefined;
        let currentChanges: RuleModelChangeType[] = [];
        // Add changes if there are some
        const addChanges = () => {
            if (currentChanges.length > 0) {
                groupedChanges.push(currentChanges);
                currentChanges = [];
            }
        };
        ruleModelChange.operations.forEach((op) => {
            if (op.type !== currentType) {
                addChanges();
                currentType = op.type;
            }
            currentChanges.push(op);
        });
        addChanges();
        return groupedChanges;
    };

    /**
     * Execute functions for model changes.
     */

    /** Executes a rule mode change operation on the rule model.
     *
     * @param ruleModelChange The operations that are executed on the rule model.
     * @param currentElements The current rule tree.
     * @param isUndoOrRedo    If this is triggered by an undo/redo action. If true then some post-processing might be needed in some cases.
     * @param ignoreReadOnlyState When set the change will be executed even when the editor is in read-only mode.
     */
    const executeRuleModelChangeInternal = (
        ruleModelChange: RuleModelChanges,
        currentElements: RuleEditorElement[],
        isUndoOrRedo: boolean = false,
        ignoreReadOnlyState: boolean = false,
    ): RuleEditorElement[] => {
        if (isReadOnly() && !ignoreReadOnlyState) {
            return currentElements;
        }
        const groupedChanges = groupedRuleModelChanges(ruleModelChange);
        let changedElements = currentElements;
        groupedChanges.forEach((groupedChange) => {
            switch (groupedChange[0].type) {
                case "Add node":
                    changedElements = addElementsInternal(
                        groupedChange.map((change) => (change as AddNode).node),
                        changedElements,
                    );
                    break;
                case "Add edge":
                    changedElements = addElementsInternal(
                        groupedChange.map((change) => (change as AddEdge).edge),
                        changedElements,
                    );
                    triggerQuickEvaluation();
                    break;
                case "Delete node":
                    changedElements = deleteElementsInternal(
                        groupedChange.map((change) => (change as DeleteNode).node),
                        changedElements,
                    );
                    triggerQuickEvaluation();
                    break;
                case "Delete edge":
                    changedElements = deleteElementsInternal(
                        groupedChange.map((change) => (change as DeleteEdge).edge),
                        changedElements,
                    );
                    triggerQuickEvaluation();
                    break;
                case "Execute external rule model change":
                    groupedChange.forEach((change) => {
                        (change as ExecuteExternalRuleModelChange).do();
                    });
                    break;
                case "Change node position":
                    changedElements = changeNodePositionsInternal(
                        new Map(
                            groupedChange.map((change) => {
                                const nodeChange = change as ChangeNodePosition;
                                return [nodeChange.nodeId, nodeChange.to];
                            }),
                        ),
                        changedElements,
                    );
                    break;
                case "Change node size":
                    changedElements = changeNodeSizeInternal(
                        new Map(
                            groupedChange.map((change) => {
                                const nodeChange = change as ChangeNodeSize;
                                return [nodeChange.nodeId, nodeChange.to];
                            }),
                        ),
                        changedElements,
                    );
                    break;
                case "Change sticky node style or content":
                    changedElements = changeStickyNodePropertiesInternal(
                        new Map(
                            groupedChange.map((change) => {
                                const nodeChange = change as ChangeStickyNodeProperties;
                                return [nodeChange.nodeId, nodeChange.to];
                            }),
                        ),
                        changedElements,
                    );
                    break;
                case "Change number of input handles":
                    const nodesInputHandlesDiff: Map<string, number> = new Map();
                    groupedChange.forEach((change) => {
                        const inputHandlesChange = change as ChangeNumberOfInputHandles;
                        nodesInputHandlesDiff.set(inputHandlesChange.nodeId, inputHandlesChange.to);
                    });
                    changedElements = changedElements.map((elem) => {
                        if (utils.isNode(elem) && nodesInputHandlesDiff.has(elem.id)) {
                            const node = utils.asNode(elem)!!;
                            const withoutNormalInputHandles = utils.nonInputHandles(node);
                            // This need to be done every time the handles of a node have been changed, else the UI does not show the current state
                            return {
                                ...node,
                                data: {
                                    ...node.data,
                                    handles: [
                                        ...withoutNormalInputHandles,
                                        ...utils.createInputHandles(nodesInputHandlesDiff.get(node.id)!!),
                                    ],
                                },
                            };
                        } else {
                            return elem;
                        }
                    });
                    break;
                case "Change node parameter":
                    const nodesParameterDiff: Map<string, Map<string, RuleEditorNodeParameterValue>> = new Map();
                    groupedChange.forEach((change) => {
                        const nodeChange = change as ChangeNodeParameter;
                        const nodeParameterDiff =
                            nodesParameterDiff.get(nodeChange.nodeId) ??
                            new Map<string, RuleEditorNodeParameterValue>();
                        nodeParameterDiff.set(nodeChange.parameterId, nodeChange.to);
                        nodesParameterDiff.set(nodeChange.nodeId, nodeParameterDiff);
                    });
                    // Does not change the actual elements
                    changeNodeParametersInternal(nodesParameterDiff);
                    if (isUndoOrRedo) {
                        changedElements = currentElements.map((elem) => {
                            if (utils.isNode(elem) && nodesParameterDiff.has(elem.id)) {
                                const currentRuleNode = utils.asNode(elem)!!;
                                const businessData = currentRuleNode.data.businessData;
                                const op = businessData.originalRuleOperatorNode;
                                if (!op) {
                                    return currentRuleNode;
                                }
                                return {
                                    ...currentRuleNode,
                                    data: {
                                        ...currentRuleNode.data,
                                        businessData: {
                                            ...businessData,
                                            updateSwitch: (businessData.updateSwitch ?? 0) + 1,
                                        },
                                        content: (adjustedProps: Partial<RuleNodeContentProps>) => (
                                            <NodeContent
                                                nodeOperations={operatorNodeOperationsInternal}
                                                nodeId={currentRuleNode.id}
                                                nodeLabel={currentRuleNode.data.label}
                                                tags={op.tags}
                                                operatorContext={operatorNodeCreateContextInternal(
                                                    op.pluginId,
                                                    ruleEditorContext.operatorSpec!!,
                                                )}
                                                nodeParameters={{
                                                    ...op.parameters,
                                                    ...Object.fromEntries(nodeParameters.get(elem.id)!!.entries()),
                                                }}
                                                updateSwitch={(businessData.updateSwitch ?? 0) + 1}
                                                showEditModal={false}
                                                {...adjustedProps}
                                            />
                                        ),
                                    },
                                };
                            } else {
                                return elem;
                            }
                        });
                    }
                    triggerQuickEvaluation();
                    break;
                case "Change node metadata":
                    changedElements = changeNodeMetaDataInternal(
                        new Map(
                            groupedChange.map((change) => {
                                const nodeChange = change as ChangeNodeMetaData;
                                return [nodeChange.nodeId, nodeChange.to];
                            }),
                        ),
                        changedElements,
                    );
                    break;
            }
        });
        return changedElements;
    };

    /** Adds a rule model change action to the undo stack and executes the change on the model. */
    const addAndExecuteRuleModelChangeInternal = (
        ruleModelChange: RuleModelChanges,
        currentElements: RuleEditorElement[],
    ): RuleEditorElement[] => {
        addRuleModelChange(ruleModelChange, true);
        return executeRuleModelChangeInternal(ruleModelChange, currentElements);
    };

    const executeExternalRuleModelChange = (change: ExternalRuleModelChangeCallbacks): void => {
        changeElementsInternal((els) =>
            addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.executeExternalRuleModelChange(change), els),
        );
    };

    const addEdgesToNodeMapInternal = (elementsToAdd: RuleEditorElement[]) => {
        elementsToAdd.forEach((elem) => {
            if (utils.isEdge(elem)) {
                const edge = utils.asEdge(elem)!!;
                const targetIdx = Number.parseInt(edge.targetHandle ?? "");
                if (
                    Number.isInteger(targetIdx) &&
                    targetIdx >= 0 &&
                    nodeMap.has(edge.source) &&
                    nodeMap.has(edge.target)
                ) {
                    nodeMap.get(edge.source)!!.output = edge.target;
                    const inputArray = nodeMap.get(edge.target)!!.inputs;
                    inputArray[targetIdx] = edge.source;
                }
            }
        });
    };

    const deleteEdgesFromNodeMapInternal = (elementsToDelete: RuleEditorElement[]) => {
        elementsToDelete.forEach((elem) => {
            if (utils.isEdge(elem)) {
                const edge = utils.asEdge(elem)!!;
                const targetIdx = Number.parseInt(edge.targetHandle ?? "");
                if (
                    Number.isInteger(targetIdx) &&
                    targetIdx >= 0 &&
                    nodeMap.has(edge.source) &&
                    nodeMap.has(edge.target)
                ) {
                    nodeMap.get(edge.source)!!.output = undefined;
                    const inputArray = nodeMap.get(edge.target)!!.inputs;
                    inputArray[targetIdx] = undefined;
                    utils.adaptInputArray(inputArray);
                }
            }
        });
    };

    /**
     * Functions that change the react-flow model state.
     **/
    // Add new elements to react-flow model
    const addElementsInternal = (elementsToAdd: RuleEditorElement[], els: RuleEditorElement[]): RuleEditorElement[] => {
        addEdgesToNodeMapInternal(elementsToAdd);
        return [...els, ...elementsToAdd];
    };
    // Delete multiple elements and return updated elements array
    const deleteElementsInternal = (
        elementsToRemove: RuleEditorElement[],
        els: RuleEditorElement[],
    ): RuleEditorElement[] => {
        deleteEdgesFromNodeMapInternal(elementsToRemove);
        const remaining = reactFlowUtils.removeElements(elementsToRemove, {
            nodes: utils.elementNodes(els),
            edges: utils.elementEdges(els),
        });
        const remainingElements = new Set<RuleEditorElement>([...remaining.nodes, ...remaining.edges]);
        return els.filter((element) => remainingElements.has(element));
    };
    // Change the position of nodes
    const changeNodePositionsInternal = (
        nodesToMove: Map<string, XYPosition>,
        els: RuleEditorElement[],
    ): RuleEditorElement[] => {
        return els.map((elem) => {
            if (utils.isNode(elem) && nodesToMove.has(elem.id)) {
                const node = utils.asNode(elem)!!;
                const newPosition = nodesToMove.get(node.id)!!;
                const movedNode: RuleEditorNode = {
                    ...node,
                    data: { ...node.data },
                    position: newPosition,
                };
                return movedNode;
            } else {
                return elem;
            }
        });
    };

    const changeNodeSizeInternal = (
        elementsWithSizeChanges: Map<string, NodeDimensions | undefined>,
        els: RuleEditorElement[],
    ) => {
        return els.map((elem) => {
            if (utils.isNode(elem) && elementsWithSizeChanges.has(elem.id)) {
                const node = utils.asNode(elem)!!;
                const nodeDimensions = elementsWithSizeChanges.get(node.id);
                const changedSize: RuleEditorNode = {
                    ...node,
                    data: { ...node.data, nodeDimensions },
                };
                return changedSize;
            } else {
                return elem;
            }
        });
    };

    const updatedRuleEditorNodeMetaData = (
        currentNode: RuleEditorNode,
        patch: RuleEditorPatchableNodeProjection,
    ): RuleEditorNode => {
        const businessData = currentNode.data.businessData;
        const originalRuleOperatorNode = businessData.originalRuleOperatorNode;
        if (!originalRuleOperatorNode) {
            return currentNode;
        }
        const updatedOriginalRuleOperatorNode = {
            ...originalRuleOperatorNode,
            ...patch,
        };
        const updateSwitch = (businessData.updateSwitch ?? 0) + 1;

        return {
            ...currentNode,
            data: {
                ...currentNode.data,
                label: updatedOriginalRuleOperatorNode.label,
                businessData: {
                    ...businessData,
                    originalRuleOperatorNode: updatedOriginalRuleOperatorNode,
                    updateSwitch,
                },
                menuButtons: ruleEditorContext.readOnlyMode ? undefined : (
                    <RuleNodeMenu
                        nodeId={currentNode.id}
                        t={t}
                        nodeType={currentNode.type}
                        handleDeleteNode={operatorNodeOperationsInternal.handleDeleteNode}
                        ruleOperatorLabel={updatedOriginalRuleOperatorNode.label}
                        ruleOperatorDescription={updatedOriginalRuleOperatorNode.description}
                        ruleOperatorDocumentation={updatedOriginalRuleOperatorNode.markdownDocumentation}
                        handleCloneNode={operatorNodeOperationsInternal.handleCloneNode}
                    />
                ),
                content: (adjustedProps: Partial<RuleNodeContentProps>) => (
                    <NodeContent
                        nodeOperations={operatorNodeOperationsInternal}
                        nodeId={currentNode.id}
                        nodeLabel={updatedOriginalRuleOperatorNode.label}
                        tags={updatedOriginalRuleOperatorNode.tags}
                        operatorContext={operatorNodeCreateContextInternal(
                            updatedOriginalRuleOperatorNode.pluginId,
                            ruleEditorContext.operatorSpec!!,
                        )}
                        nodeParameters={updatedOriginalRuleOperatorNode.parameters}
                        updateSwitch={updateSwitch}
                        showEditModal={false}
                        {...adjustedProps}
                    />
                ),
            },
        };
    };

    const changeNodeMetaDataInternal = (
        nodeMetaDataChanges: Map<string, RuleEditorPatchableNodeProjection>,
        els: RuleEditorElement[],
    ): RuleEditorElement[] => {
        return els.map((elem) => {
            if (utils.isNode(elem) && elem.type !== "stickynote" && nodeMetaDataChanges.has(elem.id)) {
                return updatedRuleEditorNodeMetaData(utils.asNode(elem)!!, nodeMetaDataChanges.get(elem.id)!!);
            } else {
                return elem;
            }
        });
    };

    const changeStickyNodePropertiesInternal = (
        stickyNodesWithChanges: Map<string, StickyNodePropType>,
        els: RuleEditorElement[],
    ) => {
        return els.map((elem) => {
            if (utils.isNode(elem) && stickyNodesWithChanges.has(elem.id)) {
                const node = utils.asNode(elem)!!;
                const stickyProps = stickyNodesWithChanges.get(node.id);
                const { style, content } = {
                    style: stickyProps?.style ?? node.data.style,
                    content: stickyProps?.content ?? node.data.businessData.stickyNote,
                };

                const changedStyle = {
                    ...node,
                    data: {
                        ...node.data,
                        style,
                        content: <Markdown>{content!}</Markdown>,
                        menuButtons: ruleEditorContext.readOnlyMode ? undefined : (
                            <StickyMenuButton
                                stickyNodeId={node.id}
                                color={style?.borderColor!}
                                stickyNote={content!}
                            />
                        ),
                        businessData: {
                            ...node.data.businessData,
                            stickyNote: content,
                        },
                    },
                };
                return changedStyle;
            }
            return elem;
        });
    };

    // Changes the node parameters
    const changeNodeParametersInternal = (
        nodeParametersToChange: Map<string, Map<string, RuleEditorNodeParameterValue>>,
    ): void => {
        nodeParametersToChange.forEach((parameterChanges, nodeId) => {
            const parameterDiff = nodeParameters.get(nodeId) ?? new Map();
            nodeParameters.set(nodeId, new Map([...parameterDiff, ...parameterChanges]));
        });
    };

    /** Should be called every time a node is created. */
    const initNodeParametersInternal = (nodeId: string, parameters: RuleOperatorNodeParameters) => {
        const parameterMap = new Map(Object.entries(parameters));
        nodeParameters.set(nodeId, parameterMap);
    };

    // Creates a new node and setups all relevant helper data structures
    const createNodeInternal = (
        ruleOperator: IRuleOperator,
        position: XYPosition,
        overwriteParameterValues?: RuleOperatorNodeParameters,
        overwriteNodeMetaData?: RuleEditorPatchableNodeProjection,
    ): RuleEditorNode | undefined => {
        if (reactFlowInstance && ruleEditorContext.operatorSpec) {
            const ruleNode = ruleEditorContext.convertRuleOperatorToRuleNode(ruleOperator);
            ruleNode.position = position;
            ruleNode.parameters = { ...ruleNode.parameters, ...overwriteParameterValues };
            Object.assign(ruleNode, overwriteNodeMetaData);
            const newNode = utils.createNewOperatorNode(
                ruleNode,
                operatorNodeOperationsInternal,
                operatorNodeCreateContextInternal(ruleOperator.pluginId, ruleEditorContext.operatorSpec!!),
            );
            nodeMap.set(newNode.id, {
                node: ruleTreeNodeData({ ...ruleNode, nodeId: newNode.id }),
                inputs: [],
                output: undefined,
            });
            return newNode;
        } else {
            console.warn(
                "Could not create node since React flow and rule operator specifications are not initialized yet!",
                ruleOperator,
            );
        }
    };

    /**
     * update node dimensions in node data property
     * @param nodeId {string}
     * @param newNodeDimensions {Object}
     */
    const changeSize = (nodeId: string, newNodeDimensions: NodeDimensions) => {
        changeElementsInternal((els) => {
            const node = utils.nodeById(els, nodeId);
            if (node) {
                startChangeTransaction();
                return addAndExecuteRuleModelChangeInternal(
                    RuleModelChangesFactory.changeNodeSize(nodeId, node.data.nodeDimensions, newNodeDimensions),
                    els,
                );
            } else {
                return els;
            }
        });
    };

    const changeStickyNodeProps = (nodeId: string, color?: string, content?: string) => {
        changeElementsInternal((els) => {
            const node = utils.nodeById(els, nodeId);
            if (node) {
                const newStickyProps: StickyNodePropType = Object.create(null);
                const oldStickyProps = {
                    style: nodeDefaultUtils.generateStyleWithColor(node.data.style?.borderColor ?? "#000"),
                    content: node.data.businessData.stickyNote,
                };
                if (color) {
                    newStickyProps.style = nodeDefaultUtils.generateStyleWithColor(color);
                }
                if (content) {
                    newStickyProps.content = content;
                }
                startChangeTransaction();
                return addAndExecuteRuleModelChangeInternal(
                    RuleModelChangesFactory.changeStickyNodeProperties(nodeId, oldStickyProps, newStickyProps),
                    els,
                );
            }
            return els;
        });
    };

    const createStickyNodeInternal = (
        color: string,
        stickyNote: string,
        position: XYPosition,
        dimension?: NodeDimensions,
        id?: string,
    ): RuleEditorNode => {
        const style = nodeDefaultUtils.generateStyleWithColor(color);
        const stickyId = id ?? utils.freshNodeId("sticky");
        return {
            id: stickyId,
            type: LINKING_NODE_TYPES.stickynote,
            position,
            data: {
                label: "",
                size: "medium",
                handles: [],
                nodeDimensions: dimension,
                onNodeResize: (newNodeDimensions) => changeSize(stickyId, newNodeDimensions),
                resizeDirections: {
                    bottom: true,
                    right: true,
                },
                menuButtons: ruleEditorContext.readOnlyMode ? undefined : (
                    <StickyMenuButton stickyNodeId={stickyId} color={color} stickyNote={stickyNote} />
                ),
                content: <Markdown>{stickyNote}</Markdown>,
                style,
                businessData: {
                    stickyNote,
                },
            },
        };
    };
    /**
     *
     * @param stickyNote {string} markdown content
     * @param position {Object} position
     * @param {number} position.x horizontal offset
     * @param {number} position.y vertical offset
     * @param style {Object}
     * @param color {string}
     */
    const addStickyNode = (stickyNote: string, position: XYPosition, color: string) => {
        if (isReadOnly()) {
            return;
        }
        if (reactFlowInstance && ruleEditorContext.operatorSpec) {
            const stickyNoteNode = createStickyNodeInternal(color, stickyNote, position);
            changeElementsInternal((elements) => {
                startChangeTransaction();
                const updatedElements = addAndExecuteRuleModelChangeInternal(
                    RuleModelChangesFactory.addNode(stickyNoteNode),
                    elements,
                );
                if (updatedElements !== elements) {
                    selectElements([stickyNoteNode]);
                }
                return updatedElements;
            });
        } else {
            console.warn(
                "Could not create sticky note node since React flow and rule operator specifications are not initialized yet!",
                stickyNote,
            );
        }
    };

    /**
     * Public interface model change functions.
     *
     * All public change functions must call addAndExecuteRuleModelChangeInternal in order to register and execute the changes.
     * The must not change model elements directly.
     **/

    const resolveDefaultParameterLabels = async (
        pluginId: string,
        parameterIds: string[],
        parameterValues?: RuleOperatorNodeParameters,
    ): Promise<RuleOperatorNodeParameters> => {
        const values = { ...parameterValues };
        try {
            const { data } = await requestRuleOperatorPluginDetails(pluginId, false, true);
            const labelledDefaults = parameterIds.flatMap((id) => {
                const value = data.properties[id]?.value;
                return value ? [[id, value] as const] : [];
            });
            return { ...values, ...Object.fromEntries(labelledDefaults) };
        } catch (ex) {
            registerError(
                "RuleEditorModel.requestRuleOperatorPluginDetails",
                "Could not fetch rule operator plugin details. Human-readable labels for default values might be missing.",
                ex,
                { errorNotificationInstanceId: RULE_EDITOR_NOTIFICATION_INSTANCE },
            );
            return values;
        }
    };

    /** Add a new node from the rule operators list. */
    const addNode = async (
        ruleOperator: IRuleOperator,
        position: XYPosition,
        overwriteParameterValues?: RuleOperatorNodeParameters,
        overwriteNodeMetaData?: RuleEditorPatchableNodeProjection,
    ) => {
        const generation = editGeneration.current;
        if (isReadOnly()) {
            return;
        }
        const parametersNeedingALabel = Object.entries(ruleOperator.parameterSpecification)
            .filter(
                ([paramId, paramSpec]) =>
                    paramSpec.autoCompletion?.autoCompleteValueWithLabels &&
                    !overwriteParameterValues?.[paramId] &&
                    paramSpec.defaultValue,
            )
            .map(([paramId]) => paramId);
        const needsLabels = parametersNeedingALabel.length > 0;
        if (needsLabels) {
            pendingOperatorInsertions.current += 1;
            setOperatorInsertionPending(true);
        }
        try {
            const parameterValues = needsLabels
                ? await resolveDefaultParameterLabels(
                      ruleOperator.pluginId,
                      parametersNeedingALabel,
                      overwriteParameterValues,
                  )
                : overwriteParameterValues;
            if (isReadOnly() || generation !== editGeneration.current) {
                return;
            }
            const newNode = createNodeInternal(ruleOperator, position, parameterValues, overwriteNodeMetaData);
            if (newNode) {
                changeElementsInternal((els) => {
                    return addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.addNode(newNode), els);
                });
            } else {
                console.warn(
                    "No new node has been created.",
                    ruleOperator,
                    position,
                    overwriteParameterValues,
                    overwriteNodeMetaData,
                );
            }
        } finally {
            if (needsLabels && generation === editGeneration.current) {
                pendingOperatorInsertions.current -= 1;
                setOperatorInsertionPending(pendingOperatorInsertions.current > 0);
            }
        }
    };

    const fetchRuleOperatorByPluginId = (pluginId: string, pluginType: string): IRuleOperator | undefined => {
        const op = (ruleEditorContext.operatorList ?? []).find(
            (op) => op.pluginType === pluginType && op.pluginId === pluginId,
        );
        if (op) {
            return op;
        } else {
            console.warn(`Operator with plugin type '${pluginType}' and plugin ID '${pluginId}' does not exist!`);
        }
    };

    /** Create a new rule editor node of a specific operator plugin
     *
     * @param pluginType Type of the plugin
     * @param pluginId   ID of the plugin
     * @param position   Position on the canvas.
     * @param overwriteParameterValues If initial parameters should be overwritten by different values.
     */
    const addNodeByPlugin = (
        pluginType: string,
        pluginId: string,
        position: XYPosition,
        overwriteParameterValues?: RuleOperatorNodeParameters,
        overwriteNodeMetaData?: RuleEditorPatchableNodeProjection,
    ) => {
        const op = fetchRuleOperatorByPluginId(pluginId, pluginType);
        if (op) {
            addNode(op, position, overwriteParameterValues, overwriteNodeMetaData);
        }
    };

    /** Delete the selected nodes, explicit edges, and any edges incident to the nodes. */
    const deleteSelection = (nodeIds: string[], edgeIds: string[] = []) => {
        changeElementsInternal((elements) => {
            const nodes = utils.nodesById(elements, nodeIds);
            const selectedNodeIds = new Set(nodeIds);
            const selectedEdgeIds = new Set(edgeIds);
            const elementEdges = utils.elementEdges(elements);
            const edges = new Set([
                ...elementEdges.filter(
                    ({ source, target }) => selectedNodeIds.has(source) || selectedNodeIds.has(target),
                ),
                ...elementEdges.filter(({ id }) => selectedEdgeIds.has(id)),
            ]);
            if (!nodes.length && !edges.size) {
                return elements;
            }
            return addAndExecuteRuleModelChangeInternal(
                {
                    operations: [
                        ...RuleModelChangesFactory.deleteEdges([...edges]).operations,
                        ...RuleModelChangesFactory.deleteNodes(nodes).operations,
                    ],
                },
                elements,
            );
        }, true);
    };

    const deleteNode = (nodeId: string) => deleteSelection([nodeId]);
    const deleteNodes = (nodeIds: string[]) => deleteSelection(nodeIds);

    /** Add a new edge.
     *
     * @param sourceNodeId Connect from this node...
     * @param targetNodeId ...to this node.
     * @param targetHandleId The input port of the target node.
     * @param previousTargetHandle If this is a swap operation this is the previously used handle. If an existing edge was connected
     *                             to the target handle, it will be swapped  to the previous handle.
     */
    const addEdge = (
        sourceNodeId: string,
        targetNodeId: string,
        targetHandleId: HandleDefaultProps["id"],
        previousTargetHandle?: string,
        reconnectingEdge?: Edge,
    ) => {
        if (
            isReadOnly() ||
            (targetHandleId && !isValidEdge(sourceNodeId, targetNodeId, targetHandleId, reconnectingEdge))
        ) {
            return;
        }
        changeElementsInternal((els) => {
            const originalEdge = reconnectingEdge && utils.edgeById(els, reconnectingEdge.id);
            if (reconnectingEdge && !originalEdge) {
                return els;
            }
            let currentElements = els;
            let toTargetHandleId: HandleDefaultProps["id"] = targetHandleId;
            if (!targetHandleId) {
                // If the target handle is not defined, connect to the first empty handle
                const node = utils.nodeById(els, targetNodeId);
                if (!node) {
                    return currentElements;
                }
                const inputHandles = utils.inputHandles(node);
                const existingConnections = utils.findEdges({ elements: currentElements, target: targetNodeId });
                const occupiedHandles = new Set<string | null | undefined>(
                    existingConnections
                        .filter((edge) => edge.id !== reconnectingEdge?.id)
                        .map((edge) => edge.targetHandle),
                );
                const freeHandle = inputHandles.find(
                    (handle) =>
                        handle.id &&
                        !occupiedHandles.has(handle.id) &&
                        isValidEdge(sourceNodeId, targetNodeId, handle.id, reconnectingEdge),
                );
                if (freeHandle) {
                    // Connect to free handle
                    toTargetHandleId = freeHandle.id ?? undefined;
                } else {
                    // No free handle exists, do nothing
                    return currentElements;
                }
            }
            if (
                reconnectingEdge?.source === sourceNodeId &&
                reconnectingEdge.target === targetNodeId &&
                reconnectingEdge.targetHandle === toTargetHandleId
            ) {
                return els;
            }
            // Remove existing edges to the same target port and from the same source node.
            const existingEdgesToSameNodeHandle = toTargetHandleId
                ? utils
                      .findEdges({
                          elements: currentElements,
                          target: targetNodeId,
                          targetHandle: toTargetHandleId,
                      })
                      .filter((edge) => edge.id !== reconnectingEdge?.id)
                : [];
            const existingEdgesFromSameSource = utils
                .findEdges({
                    elements: currentElements,
                    source: sourceNodeId,
                })
                .filter((edge) => !existingEdgesToSameNodeHandle.find((otherEdge) => edge.id === otherEdge.id));
            const existingEdges = new Set([...existingEdgesToSameNodeHandle, ...existingEdgesFromSameSource]);
            if (originalEdge) {
                existingEdges.add(originalEdge);
            }
            if (existingEdges.size > 0) {
                currentElements = addAndExecuteRuleModelChangeInternal(
                    RuleModelChangesFactory.deleteEdges([...existingEdges]),
                    currentElements,
                );
            }
            // Swap existing edge if it was connected to the same target handle
            if (existingEdgesToSameNodeHandle.length > 0 && previousTargetHandle) {
                currentElements = addAndExecuteRuleModelChangeInternal(
                    RuleModelChangesFactory.addEdge({
                        ...existingEdgesToSameNodeHandle[0],
                        targetHandle: previousTargetHandle,
                    }),
                    currentElements,
                );
            }
            const edge = utils.createEdge(
                sourceNodeId,
                targetNodeId,
                toTargetHandleId!!,
                edgeType(nodeMap.get(sourceNodeId)?.node),
            );
            return addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.addEdge(edge), currentElements);
        }, true);
    };

    const reconnectEdge = (edge: Edge, source: string, target: string, targetHandle?: string) =>
        addEdge(
            source,
            target,
            targetHandle,
            edge.target === target ? (edge.targetHandle ?? undefined) : undefined,
            edge,
        );

    const insertPositions = (sourceNodeId: string, targetNodeId: string, reconnectingEdge?: Edge): number[] => {
        const targetNode = utils.nodeById(current.elements, targetNodeId);
        if (isReadOnly() || !targetNode?.data.businessData.dynamicPorts) {
            return [];
        }
        const inputHandles = utils.inputHandles(targetNode);
        const freeHandleId = inputHandles[inputHandles.length - 1]?.id;
        // It must be valid as an additional input, not only as a replacement of an existing one
        if (!freeHandleId || !isValidEdge(sourceNodeId, targetNodeId, freeHandleId, reconnectingEdge)) {
            return [];
        }
        const occupiedByOtherNode = new Set(
            utils
                .findEdges({ elements: current.elements, target: targetNodeId })
                // The positions next to the current port of the source node would not change anything
                .filter((edge) => edge.source !== sourceNodeId)
                .map((edge) => Number(edge.targetHandle)),
        );
        return inputHandles
            .map((_, position) => position)
            .filter(
                (position) =>
                    occupiedByOtherNode.has(position) && (position === 0 || occupiedByOtherNode.has(position - 1)),
            );
    };

    const insertEdge = (sourceNodeId: string, targetNodeId: string, position: number, reconnectingEdge?: Edge) => {
        // The inputs might have been changed while the connection was dragged
        if (!insertPositions(sourceNodeId, targetNodeId, reconnectingEdge).includes(position)) {
            return;
        }
        changeElementsInternal((els) => {
            if (reconnectingEdge && !utils.edgeById(els, reconnectingEdge.id)) {
                return els;
            }
            // Every node has at most one output connection
            const movedEdges = utils.findEdges({ elements: els, source: sourceNodeId });
            const closedPort = movedEdges
                .filter((edge) => edge.target === targetNodeId)
                .map((edge) => Number(edge.targetHandle))[0];
            const withoutClosedPort = (port: number) =>
                closedPort !== undefined && port > closedPort ? port - 1 : port;
            const newPort = withoutClosedPort(position);
            // The port ID is the position, so all inputs that change their position need to be connected again
            const shiftedEdges = utils
                .findEdges({ elements: els, target: targetNodeId })
                .filter((edge) => edge.source !== sourceNodeId)
                .map((edge) => {
                    const port = withoutClosedPort(Number(edge.targetHandle));
                    return { edge, targetHandle: String(port >= newPort ? port + 1 : port) };
                })
                .filter(({ edge, targetHandle }) => edge.targetHandle !== targetHandle);
            // Delete all edges first, because there can only be one edge per port
            const withoutChangedEdges = addAndExecuteRuleModelChangeInternal(
                RuleModelChangesFactory.deleteEdges([...movedEdges, ...shiftedEdges.map(({ edge }) => edge)]),
                els,
            );
            const newEdge = utils.createEdge(
                sourceNodeId,
                targetNodeId,
                String(newPort),
                edgeType(nodeMap.get(sourceNodeId)?.node),
            );
            return addAndExecuteRuleModelChangeInternal(
                RuleModelChangesFactory.addEdges([
                    ...shiftedEdges.map(({ edge, targetHandle }) => ({ ...edge, targetHandle })),
                    newEdge,
                ]),
                withoutChangedEdges,
            );
        }, true);
    };

    const pasteNodes = async (e: ClipboardEvent) => {
        const generation = editGeneration.current;
        if (isReadOnly()) {
            return;
        }
        const clipboardData = e.clipboardData?.getData("text/plain") || e.clipboardData?.getData("Text");
        if (!clipboardData) {
            return;
        }
        try {
            const task = parseRuleClipboardTask(clipboardData);
            const preparedPaste: PreparedClipboardPaste = (await ruleEditorContext.prepareClipboardPaste?.(task)) ?? {
                taskData: task.data,
            };
            if (isReadOnly() || generation !== editGeneration.current) {
                return;
            }
            const { taskData: preparedTaskData, externalChange } = preparedPaste;
            changeElementsInternal((els) => {
                const nodes: RuleNodeCopySerialization[] = preparedTaskData.nodes ?? [];
                const nodeIdMap = new Map<string, string>();
                const newNodes: RuleEditorNode[] = [];
                nodes.forEach((node) => {
                    const position = { x: node.position.x + 100, y: node.position.y + 100 };
                    const op = fetchRuleOperatorByPluginId(node.pluginId, node.pluginType);
                    if (!op) throw new Error(`Missing plugins for operator plugin ${node.pluginId}`);
                    const newNode = createNodeInternal(op, position, node.parameters, node.nodeMetaData);
                    if (newNode) {
                        const existingInputHandleIds = new Set(utils.inputHandles(newNode).map((h) => h.id));
                        const missingInputHandleIds = node.inputHandleIds.filter(
                            (id) => !existingInputHandleIds.has(id) && Number.isInteger(Number.parseInt(id)),
                        );
                        if (missingInputHandleIds.length > 0) {
                            const missingInputHandles = missingInputHandleIds.map((id) =>
                                utils.createInputHandle(Number.parseInt(id)),
                            );
                            newNode.data.handles?.push(...missingInputHandles);
                        }
                        newNode.data.nodeDimensions = node.dimension;
                        nodeIdMap.set(node.nodeId, newNode.id);
                        newNodes.push({
                            ...newNode,
                            data: {
                                ...newNode.data,
                                introductionTime: {
                                    run: 1800,
                                    delay: 300,
                                },
                            },
                        });
                    }
                });
                if (!newNodes.length) {
                    return els;
                }
                const newEdges: Edge[] = [];
                preparedTaskData.edges.forEach((edge) => {
                    if (
                        typeof edge.source === "string" &&
                        typeof edge.target === "string" &&
                        typeof edge.targetHandle === "string" &&
                        nodeIdMap.has(edge.source) &&
                        nodeIdMap.has(edge.target)
                    ) {
                        const newEdge = utils.createEdge(
                            nodeIdMap.get(edge.source)!!,
                            nodeIdMap.get(edge.target)!!,
                            edge.targetHandle,
                            edge.type ?? "step",
                        );
                        newEdges.push(newEdge);
                    }
                });
                startChangeTransaction();
                const withExternalChange = externalChange
                    ? addAndExecuteRuleModelChangeInternal(
                          RuleModelChangesFactory.executeExternalRuleModelChange(externalChange),
                          els,
                      )
                    : els;
                const withNodes = addAndExecuteRuleModelChangeInternal(
                    RuleModelChangesFactory.addNodes(newNodes),
                    withExternalChange,
                );
                selectElements(newNodes, newEdges);
                return addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.addEdges(newEdges), withNodes);
            });
        } catch (err) {
            const message =
                err instanceof RuleClipboardError
                    ? err.code === "noRuleData"
                        ? t("RuleEditor.clipboard.noRuleData")
                        : t("RuleEditor.clipboard.invalidRuleData", {
                              path: err.path,
                              reason: t(`RuleEditor.clipboard.reasons.${err.reason}`, { id: err.id }),
                          })
                    : err?.message;
            registerError("RuleEditorModel.pasteCopiedNodes", message, err instanceof RuleClipboardError ? null : err, {
                errorNotificationInstanceId: RULE_EDITOR_NOTIFICATION_INSTANCE,
                intent: "warning",
            });
        }
    };

    const copyNodes = (nodeIds: string[], event?: ClipboardEvent) => {
        if (!nodeIds.length || (event && !event.clipboardData)) {
            return;
        }
        const sourceNodes = utils.nodesById(current.elements, nodeIds).flatMap((node) => {
            const operator = node.data.businessData.originalRuleOperatorNode;
            return operator ? [{ node, operator }] : [];
        });
        if (!sourceNodes.length) {
            return;
        }
        const copiedNodeIds = sourceNodes.map(({ node }) => node.id);
        const nodeId2InputHandleMap = new Map<string, Set<string>>(copiedNodeIds.map((id) => [id, new Set()]));
        const edges: Partial<Edge>[] = [];

        for (const edge of utils.elementEdges(current.elements)) {
            const targetHandles = nodeId2InputHandleMap.get(edge.target);
            if (nodeId2InputHandleMap.has(edge.source) && targetHandles) {
                edges.push({
                    source: edge.source,
                    target: edge.target,
                    targetHandle: edge.targetHandle,
                    type: edge.type ?? "step",
                });
                if (typeof edge.targetHandle === "string") {
                    targetHandles.add(edge.targetHandle);
                }
            }
        }

        const nodes: RuleNodeCopySerialization[] = sourceNodes.map(({ node, operator }) => ({
            nodeId: node.id,
            pluginId: operator.pluginId,
            pluginType: operator.pluginType,
            position: node.position,
            dimension: node.data.nodeDimensions,
            parameters: Object.fromEntries(nodeParameters.get(node.id) ?? new Map()),
            inputHandleIds: [...nodeId2InputHandleMap.get(node.id)!],
        }));

        const { projectId, editedItemId } = ruleEditorContext;
        const task = {
            data: {
                nodes,
                edges,
            },
            metaData: {
                domain: PUBLIC_URL,
                project: projectId,
                task: editedItemId,
            },
        };
        const editorData = ruleEditorContext.extendClipboardCopy?.(task, copiedNodeIds);
        const data = JSON.stringify({
            task: {
                ...task,
                ...(editorData !== undefined ? { editorData } : {}),
            },
        });
        if (event) {
            event.clipboardData?.setData("text/plain", data);
            event.preventDefault();
        } else {
            void copyToClipboard(data);
        }
        setCopiedNodesCount(nodes.length);
    };

    /** Copy and paste nodes with a given offset. */
    const copyAndPasteNodes = (nodeIds: string[], offset: XYPosition = { x: 100, y: 100 }) => {
        if (isReadOnly()) {
            return;
        }
        changeElementsInternal((els) => {
            const originalNodes = utils.nodesById(els, nodeIds);
            const nodeIdMap = new Map<string, string>();
            const newNodes: RuleEditorNode[] = [];
            originalNodes.forEach((node) => {
                const origRuleOperatorNode = node.data.businessData.originalRuleOperatorNode;
                if (!origRuleOperatorNode) {
                    return;
                }
                const position = { x: node.position.x + offset.x, y: node.position.y + offset.y };
                const op = fetchRuleOperatorByPluginId(origRuleOperatorNode.pluginId, origRuleOperatorNode.pluginType);
                if (op) {
                    const newNode = createNodeInternal(
                        op,
                        position,
                        Object.fromEntries(nodeParameters.get(node.id) ?? new Map()),
                    );
                    if (newNode) {
                        nodeIdMap.set(node.id, newNode.id);
                        newNodes.push(newNode);
                    }
                }
            });
            if (!newNodes.length) {
                return els;
            }
            const newEdges: Edge[] = [];
            els.forEach((elem) => {
                if (utils.isEdge(elem)) {
                    const edge = utils.asEdge(elem)!!;
                    if (nodeIdMap.has(edge.source) && nodeIdMap.has(edge.target)) {
                        const newEdge = utils.createEdge(
                            nodeIdMap.get(edge.source)!!,
                            nodeIdMap.get(edge.target)!!,
                            edge.targetHandle!!,
                            edge.type ?? "step",
                        );
                        newEdges.push(newEdge);
                    }
                }
            });
            const withNodes = addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.addNodes(newNodes), els);
            selectElements(newNodes, newEdges);
            return addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.addEdges(newEdges), withNodes);
        });
    };

    /** Converts this rule change to a single 'change node parameter' action if possible, else returns undefined. */
    const asChangeNodeParameter = (ruleModelChanges: ChangeStackType | undefined): ChangeNodeParameter | undefined => {
        return isRuleModelChanges(ruleModelChanges) &&
            ruleModelChanges.operations.length === 1 &&
            ruleModelChanges.operations[0].type === "Change node parameter"
            ? (ruleModelChanges.operations[0] as ChangeNodeParameter)
            : undefined;
    };

    /** Return the last rule parameter change if no other actions was done after it and it affected only a single parameter. */
    const lastRuleParameterChange = (): ChangeNodeParameter | undefined => {
        const lastChange = ruleUndoStack[ruleUndoStack.length - 1];
        return asChangeNodeParameter(lastChange);
    };

    const lastChangeIsTransactionStart = () => {
        return ruleUndoStack[ruleUndoStack.length - 1] === TRANSACTION_BOUNDARY;
    };

    const currentParameterValue = (nodeId: string, parameterId: string): RuleEditorNodeParameterValue => {
        const nodeDiff = nodeParameters.get(nodeId);
        if (nodeDiff) {
            return nodeDiff.get(parameterId);
        } else {
            // Node parameters must be initialized at this point
            console.warn("No parameters for node " + nodeId + " exist!");
        }
    };

    /** Change multiple node parameters in one transaction */
    const changeNodeParametersSingleTransaction = (nodeId: string, parameterValues: Map<string, string>) => {
        startChangeTransaction();
        const nodeParameterValues = nodeParameters.get(nodeId);
        if (nodeParameterValues) {
            const actions: RuleModelChanges = {
                operations: [...parameterValues.entries()].map(([paramId, value]) => {
                    return {
                        type: "Change node parameter",
                        nodeId,
                        parameterId: paramId,
                        from: nodeParameterValues.get(paramId),
                        to: value,
                    };
                }),
            };
            addAndExecuteRuleModelChangeInternal(actions, []);
        }
    };

    /** Changes a single node parameter to a new value. */
    const changeNodeParameter = (
        nodeId: string,
        parameterId: string,
        newValue: RuleEditorNodeParameterValue,
        autoStartTransaction: boolean = true,
    ) => {
        if (isReadOnly()) {
            return;
        }
        const changeValue = (from: RuleEditorNodeParameterValue, to: RuleEditorNodeParameterValue) => {
            // This does not change the actual elements, so we provide dummy elements
            addAndExecuteRuleModelChangeInternal(
                RuleModelChangesFactory.changeNodeParameter(nodeId, parameterId, from, to),
                [],
            );
        };
        // Merge parameter changes done to the same node/parameter subsequently, so it becomes a single undo operation
        const recentParameterChange = lastRuleParameterChange();
        const sameParameterChanged =
            recentParameterChange &&
            recentParameterChange.nodeId === nodeId &&
            recentParameterChange.parameterId === parameterId;
        if (sameParameterChanged) {
            ruleUndoStack.pop();
        }
        // Start a new transaction when previous action was a non-parameter change or another node/parameter was changed
        if (autoStartTransaction && !lastChangeIsTransactionStart() && !sameParameterChanged) {
            startChangeTransaction();
        }
        if (sameParameterChanged) {
            changeValue(recentParameterChange!!.from, newValue);
        } else {
            changeValue(currentParameterValue(nodeId, parameterId), newValue);
        }
    };

    const collectNodePositionChanges = (
        elements: RuleEditorElement[],
        positions: ReadonlyMap<string, XYPosition>,
    ): ChangeNodePosition[] => {
        const operations: ChangeNodePosition[] = [];
        for (const element of elements) {
            if (!utils.isNode(element)) {
                continue;
            }
            const position = positions.get(element.id);
            if (position && (element.position.x !== position.x || element.position.y !== position.y)) {
                operations.push({
                    type: "Change node position",
                    nodeId: element.id,
                    from: element.position,
                    to: position,
                });
            }
        }
        return operations;
    };

    const moveNodePositions = (positions: ReadonlyMap<string, XYPosition>) => {
        changeElementsInternal((elements) => {
            if (isReadOnly() || !positions.size) {
                return elements;
            }
            const operations = collectNodePositionChanges(elements, positions);
            if (!operations.length) {
                return elements;
            }
            startChangeTransaction();
            return addAndExecuteRuleModelChangeInternal({ operations }, elements);
        });
    };

    /**
     * centers a rule node in canvas
     */
    const centerNodeInCanvas = (node: RuleEditorNode, zoom?: number) => {
        if (!reactFlowInstance) {
            return;
        }
        const measured = reactFlowInstance.getNode(node.id)?.measured;
        const width = measured?.width ?? node.data.nodeDimensions?.width ?? 0;
        const height = measured?.height ?? node.data.nodeDimensions?.height ?? 0;
        return reactFlowInstance.setCenter(node.position.x + width / 2, node.position.y + height / 2, {
            zoom: zoom ?? reactFlowInstance.getZoom(),
        });
    };

    /** Center the node by ID. */
    const centerNode = (nodeId: string): boolean => {
        const node = utils.nodeById(current.elements, nodeId);
        if (node) {
            centerNodeInCanvas(node);
            return true;
        } else {
            return false;
        }
    };

    /**
     * Adds highlighting for all matching nodes in the canvas and optionally removed existing highlighting.
     */
    type HighlightState = {
        intent?: NodeContentProps<any>["intent"];
        highlightColor?: NodeContentProps<any>["highlightColor"];
    };
    const highlightNodes = (nodeIds: string[], highlightState: HighlightState, removeExistingHighlighting: boolean) => {
        const nodeIdSet = new Set(nodeIds);
        changeElementsInternal((elements) =>
            elements.map((element) => {
                const node = utils.asNode(element);
                if (!node) {
                    return element;
                }
                const highlighted = nodeIdSet.has(node.id);
                if (!highlighted && !removeExistingHighlighting) {
                    return node;
                }
                const nextHighlight: HighlightState = highlighted ? highlightState : {};
                const { intent, highlightColor } = nextHighlight;
                return {
                    ...node,
                    data: {
                        ...node.data,
                        intent: removeExistingHighlighting ? intent : (intent ?? node.data.intent),
                        highlightColor: removeExistingHighlighting
                            ? highlightColor
                            : (highlightColor ?? node.data.highlightColor),
                    },
                };
            }),
        );
    };

    const clearHighlighting = (nodeIds?: string[]) => {
        const ids = new Set(nodeIds ?? []);
        changeElementsInternal((elements) =>
            elements.map((element) => {
                const node = utils.asNode(element);
                if (node && (!nodeIds || ids.has(node.id))) {
                    return {
                        ...node,
                        data: { ...node.data, intent: undefined, highlightColor: undefined },
                    };
                }
                return element;
            }),
        );
    };

    const autoLayoutInternal = (addChangeHistory: boolean, startTransaction: boolean): void => {
        const elements = current.elements;
        const newLayout = utils.autoLayout(elements, reactFlowInstance?.getZoom() ?? 1, canvasId);
        const operations = collectNodePositionChanges(elements, newLayout);
        if (!operations.length) {
            return;
        }
        if (startTransaction) {
            startChangeTransaction();
        }
        const changes = { operations };
        changeElementsInternal((elements) =>
            addChangeHistory
                ? addAndExecuteRuleModelChangeInternal(changes, elements)
                : executeRuleModelChangeInternal(changes, elements, false, true),
        );
    };

    const operatorNodeOperationsInternal: IOperatorNodeOperations = {
        handleDeleteNode: deleteNode,
        handleParameterChange: changeNodeParameter,
        handleCloneNode: (nodeId) => copyAndPasteNodes([nodeId]),
    };

    const nodePluginId = (nodeId: string) => nodeMap.get(nodeId)?.node.pluginId;

    const inputPathFunctions = (nodeId: string): InputPathFunctions => {
        const node = nodeMap.get(nodeId);
        if (node) {
            const existingLanguageFilterConfig = inputPathFunctionsConfigs.current.get(nodeId);
            if (existingLanguageFilterConfig) {
                return existingLanguageFilterConfig;
            } else {
                const { pluginId, pluginType } = node.node;
                const enabled =
                    node.node.pluginType === "PathInputOperator" &&
                    !!ruleEditorContext.datasetCharacteristics.get(pluginId)?.supportedPathExpressions.languageFilter;
                const inputPathLabel =
                    pluginType === "PathInputOperator"
                        ? (path: string) => {
                              return ruleEditorContext.pathMetaData?.inputPathLabel?.(pluginId, path);
                          }
                        : undefined;
                const newConfig: InputPathFunctions = {
                    languageFilter: {
                        enabled,
                        pathType: (path: string) =>
                            ruleEditorContext.pathMetaData?.inputPathPluginPathType?.(pluginId, path),
                    },
                    inputPathLabel,
                };
                inputPathFunctionsConfigs.current.set(nodeId, newConfig);
                return newConfig;
            }
        }
        return {};
    };

    // Context for creating new nodes
    const operatorNodeCreateContextInternal = (
        operatorPluginId: string,
        operatorSpec: Map<string, Map<string, IParameterSpecification>>,
    ): IOperatorCreateContext => ({
        operatorParameterSpecification: operatorSpec.get(operatorPluginId) ?? new Map(),
        t,
        currentValue: currentParameterValue,
        initParameters: initNodeParametersInternal,
        nodePluginId,
        ruleEvaluationContext,
        updateNodeParameters: changeNodeParametersSingleTransaction,
        readOnlyMode: ruleEditorContext.readOnlyMode ?? false,
        showNodeMenu: !ruleEditorContext.readOnlyMode,
        inputPathFunctions,
        changeNodeSize: changeSize,
    });

    /** Auto-layout the rule nodes.
     */
    const autoLayout = (startTransaction: boolean = true) => {
        autoLayoutInternal(true, startTransaction);
    };

    React.useEffect(() => {
        const evaluationRootNodeId = ruleEvaluationContext.evaluationRootNode();
        changeElementsInternal((elements) =>
            elements.map((element) =>
                utils.isNode(element) && element.id === evaluationRootNodeId
                    ? {
                          ...element,
                          data: { ...element.data, animated: ruleEvaluationContext.evaluationRunning },
                      }
                    : element,
            ),
        );
    }, [ruleEvaluationContext.evaluationRunning]);

    /** Convert to rule operator nodes. Only this representation should be handed outside of this component. */
    const ruleOperatorNodes = (): IRuleOperatorNode[] => {
        const nodes: RuleEditorNode[] = [];
        const nodeInputEdges: Map<string, Edge[]> = new Map();
        const inputEdgesByNodeId = (nodeId: string): Edge[] => {
            if (nodeInputEdges.has(nodeId)) {
                return nodeInputEdges.get(nodeId)!!;
            } else {
                const newArray = [];
                nodeInputEdges.set(nodeId, newArray);
                return newArray;
            }
        };
        current.elements.forEach((elem) => {
            if (utils.isNode(elem)) {
                elem.type !== "stickynote" && nodes.push(utils.asNode(elem)!!);
            } else {
                const edge = utils.asEdge(elem)!!;
                inputEdgesByNodeId(edge.target).push(edge);
            }
        });

        return nodes.flatMap((node) => {
            const originalNode = node.data.businessData.originalRuleOperatorNode;
            if (!originalNode) {
                return [];
            }
            const inputHandleIds = utils.inputHandles(node).map((h) => h.id!!);
            const inputEdges = nodeInputEdges.get(node.id) ?? [];
            const inputEdgeMap = new Map(inputEdges.map((e) => [e.targetHandle, e.source]));
            const inputs = inputHandleIds.map((handleId) => inputEdgeMap.get(handleId));
            const portSpec = originalNode.portSpecification;
            // Remove undefined input ports above last defined input if spec allows it
            if (isDynamicPortSpecification(portSpec)) {
                while (
                    inputs.length > Math.max(minInputPortCount(portSpec) - 1, 0) &&
                    inputs[inputs.length - 1] == null
                ) {
                    inputs.pop();
                }
            }
            const parameterDiff = nodeParameters.get(node.id);
            return [
                {
                    inputs,
                    label: originalNode.label,
                    nodeId: node.id,
                    parameters: parameterDiff
                        ? Object.fromEntries(
                              Object.entries(originalNode.parameters).map(([parameterId, parameterValue]) => {
                                  const value =
                                      parameterDiff && parameterDiff.has(parameterId)
                                          ? parameterDiff.get(parameterId)
                                          : parameterValue;
                                  return [
                                      parameterId,
                                      typeof value === "string" ? value : value ? value.value : undefined,
                                  ];
                              }),
                          )
                        : originalNode.parameters,
                    pluginId: originalNode.pluginId,
                    pluginType: originalNode.pluginType,
                    portSpecification: originalNode.portSpecification,
                    position: node.position,
                    dimension: node.data.nodeDimensions,
                    description: originalNode.description,
                    tags: originalNode.tags,
                    inputsCanBeSwitched: originalNode.inputsCanBeSwitched,
                },
            ];
        });
    };

    /** Update current rule nodes' rendered metadata projection on the canvas and record the change in model history. */
    const updateRuleOperatorNodeMetaData = (
        nodeIds: string[],
        patch: (node: IRuleOperatorNode) => RuleEditorPatchableNodeProjection,
    ): void => {
        if (nodeIds.length === 0 || !ruleEditorContext.operatorSpec) {
            return;
        }
        const nodeIdsToPatch = new Set(nodeIds);
        changeElementsInternal((els) => {
            const currentCanvasNodesById = new Map(
                utils.nodesById(els, [...nodeIdsToPatch]).map((node) => [node.id, node] as const),
            );
            const changes = [...nodeIdsToPatch].reduce<ChangeNodeMetaData[]>((acc, nodeId) => {
                const currentCanvasNode = currentCanvasNodesById.get(nodeId);
                if (!currentCanvasNode || currentCanvasNode.type === "stickynote") {
                    return acc;
                }
                const currentRuleNode = currentCanvasNode.data.businessData.originalRuleOperatorNode;
                if (!currentRuleNode) {
                    return acc;
                }
                acc.push({
                    type: "Change node metadata" as const,
                    nodeId,
                    from: {
                        label: currentRuleNode.label,
                        description: currentRuleNode.description,
                        tags: currentRuleNode.tags,
                    },
                    to: patch(currentRuleNode),
                });
                return acc;
            }, []);
            if (changes.length === 0) {
                return els;
            }
            return addAndExecuteRuleModelChangeInternal({ operations: changes }, els);
        });
    };

    /** Save the current rule. */
    const saveRule = async () => {
        if (isReadOnly() || pendingOperatorInsertions.current > 0) {
            return false;
        }
        const submittedNodes = ruleOperatorNodes();
        const externalSavedState = ruleEditorContext.captureExternalSavedState?.();
        setSaveWarningMessages([]);
        const stickyNodes = current.elements.reduce((stickyNodes, elem) => {
            if (utils.isNode(elem) && elem.type === LINKING_NODE_TYPES.stickynote) {
                const node = utils.asNode(elem)!;
                stickyNodes.push(nodeDefaultUtils.transformNodeToStickyNode(node) as StickyNote);
            }
            return stickyNodes;
        }, [] as StickyNote[]);

        savePending.current = true;
        editGeneration.current += 1;
        setSaving(true);
        try {
            const saveResult = await ruleEditorContext.saveRule(submittedNodes, stickyNodes);
            setSaveWarningMessages(saveResult.warningMessages ?? []);
            if (saveResult.success) {
                markSavedState(submittedNodes, stickyNodes, externalSavedState);
                updateCanUndo();
                setSavedOnce(true);
            }
            if ((saveResult.nodeErrors ?? []).length > 0) {
                const firstNodeError = saveResult.nodeErrors!![0];
                const node = utils.nodeById(current.elements, firstNodeError.nodeId);
                if (node) {
                    centerNodeInCanvas(node);
                    highlightNodes(
                        saveResult.nodeErrors!!.map((err) => err.nodeId),
                        { intent: "danger" },
                        true,
                    );
                }
            } else {
                clearHighlighting();
            }
            ruleEvaluationContext.clearRuleValidationError();
            return saveResult.success;
        } finally {
            savePending.current = false;
            setSaving(false);
        }
    };

    const initModelFrom = async (
        operatorsNodes: IRuleOperatorNode[],
        stickyNotes: StickyNote[],
        markAsSaved: boolean,
        resetHistory: boolean = true,
    ) => {
        setInitializing(true);
        const generation = invalidatePendingEdits();
        const handleDeleteNode = (nodeId: string) => {
            startChangeTransaction();
            deleteNode(nodeId);
        };
        nodeMap.clear();
        nodeParameters.clear();
        // Create nodes
        let needsLayout = false;
        const nodes = operatorsNodes.map((operatorNode) => {
            needsLayout = needsLayout || !operatorNode.position;
            return utils.createOperatorNode(
                operatorNode,
                { ...operatorNodeOperationsInternal, handleDeleteNode },
                operatorNodeCreateContextInternal(operatorNode.pluginId, ruleEditorContext.operatorSpec!!),
            );
        });
        // Init node map for edgeType, set inputs and output further below
        operatorsNodes.forEach((opNode) =>
            nodeMap.set(opNode.nodeId, { node: ruleTreeNodeData(opNode), inputs: [], output: undefined }),
        );
        // Create edges
        const edges: Edge[] = [];
        // Mapping from source to target node. Each source node can only have on connection to a target node.
        const targetNode = new Map<string, string>();
        operatorsNodes.forEach((node) => {
            node.inputs.forEach((inputNodeId, idx) => {
                if (inputNodeId) {
                    // Edge IDs do not currently matter
                    edges.push(
                        utils.createEdge(inputNodeId, node.nodeId, `${idx}`, edgeType(nodeMap.get(inputNodeId)?.node)),
                    );
                    targetNode.set(inputNodeId, node.nodeId);
                }
            });
        });

        // Set helper data-structures for fast access to operator data
        operatorsNodes.forEach((opNode) =>
            nodeMap.set(opNode.nodeId, {
                node: ruleTreeNodeData(opNode),
                inputs: opNode.inputs,
                output: targetNode.get(opNode.nodeId),
            }),
        );

        const stickyNodeElements = stickyNotes.map(({ color, content, position, id }) => {
            const { x, y, width, height } = position;
            return createStickyNodeInternal(color, content, { x, y }, { width, height }, id);
        });

        pendingViewportSetup.current = {
            generation,
            needsLayout,
            highlightId: ruleEditorContext.initialHighlighting?.nodeIds[0],
        };
        updateElements([...nodes, ...edges, ...stickyNodeElements]);
        selectElements([]);
        setNotification(undefined);
        setInitializationGeneration(generation);
        utils.initNodeBaseIds([...nodes, ...stickyNodeElements]);
        if (resetHistory) {
            ruleUndoStack.splice(0);
            ruleRedoStack.splice(0);
            updateCanUndo();
            updateCanRedo();
            if (markAsSaved) {
                markSavedState(operatorsNodes, stickyNotes, ruleEditorContext.captureExternalSavedState?.());
            } else {
                setSavedStatePosition(undefined);
            }
        }
        if (ruleEditorContext.initialHighlighting) {
            const h = ruleEditorContext.initialHighlighting;
            let closeFn = () => {};
            if (h.nodeIds.length) {
                highlightNodes(h.nodeIds, { intent: "info" }, false);
                closeFn = () => clearHighlighting(h.nodeIds);
            }
            setNotification(
                <Notification
                    intent={"info"}
                    onDismiss={() => {
                        setNotification(undefined);
                        closeFn();
                    }}
                >
                    {h.message}
                </Notification>,
            );
        }
    };

    const initModel = async () => {
        await initModelFrom(
            ruleEditorContext.initialRuleOperatorNodes!!,
            ruleEditorContext.stickyNotes,
            !ruleEditorContext.saveInitiallyEnabled,
        );
    };

    const resetToSavedState = (): boolean => {
        if (isReadOnly() || !savedRuleState.current) {
            return false;
        }
        const keepHistory = moveHistoryQueuesToSavedState();
        ruleEditorContext.restoreExternalSavedState?.(savedRuleState.current.externalSavedState);
        initModelFrom(
            savedRuleState.current.ruleOperatorNodes,
            savedRuleState.current.stickyNotes,
            !keepHistory,
            !keepHistory,
        );
        setSavedOnce(true);
        if (keepHistory) {
            updateCanUndo();
            updateCanRedo();
            syncSavedStatePosition();
        }
        return true;
    };

    React.useEffect(() => {
        const setup = pendingViewportSetup.current;
        if (
            !setup ||
            setup.generation !== initializationGeneration ||
            setup.started ||
            !reactFlowInstance ||
            (nodes.length > 0 && !nodesInitialized)
        ) {
            return;
        }
        if (!nodes.length) {
            pendingViewportSetup.current = undefined;
            setInitializing(false);
            return;
        }
        setup.started = true;
        const initializeViewport = async () => {
            try {
                if (setup.needsLayout) {
                    autoLayoutInternal(false, false);
                }
                await reactFlowInstance.fitView({ maxZoom: 1 });
                if (pendingViewportSetup.current !== setup) {
                    return;
                }
                const initialZoom = ruleEditorContext.initialFitToViewZoomLevel;
                if (initialZoom) {
                    await reactFlowInstance.zoomTo(initialZoom);
                }
                if (pendingViewportSetup.current === setup && setup.highlightId) {
                    const highlightedNode = utils.nodeById(current.elements, setup.highlightId);
                    if (highlightedNode) {
                        await centerNodeInCanvas(highlightedNode, initialZoom);
                    }
                }
            } catch (error) {
                if (pendingViewportSetup.current === setup) {
                    registerError(
                        "RuleEditorModel.initializeViewport",
                        "Could not initialize the rule viewport",
                        error,
                        {
                            errorNotificationInstanceId: RULE_EDITOR_NOTIFICATION_INSTANCE,
                        },
                    );
                }
            } finally {
                if (pendingViewportSetup.current === setup) {
                    pendingViewportSetup.current = undefined;
                    setInitializing(false);
                }
            }
        };
        void initializeViewport();
    }, [initializationGeneration, nodesInitialized, reactFlowInstance]);

    return (
        <RuleEditorModelContext.Provider
            value={{
                elements,
                nodes,
                edges,
                selection,
                applySelectionChanges,
                initializationGeneration,
                isReadOnly,
                readOnly,
                initializing,
                saving,
                operatorInsertionPending,
                setIsReadOnly: ruleEditorContext.readOnlyMode ? undefined : setIsReadOnly,
                reactFlowInstance,
                setReactFlowInstance,
                saveRule,
                saveWarningMessages,
                undo,
                canUndo,
                redo,
                canRedo,
                resetToSavedState,
                resetToSavedStateClearsHistory: !!savedRuleState.current && !savedStateCanBeRestoredFromHistory(),
                savedStatePosition,
                canvasId,
                copiedNodesCount,
                executeModelEditOperation: {
                    startChangeTransaction,
                    addNode,
                    addStickyNode,
                    addNodeByPlugin,
                    deleteNode,
                    deleteNodes,
                    deleteSelection,
                    copyAndPasteNodes,
                    moveNodePositions,
                    changeNodeParameter,
                    addEdge,
                    reconnectEdge,
                    insertEdge,
                    autoLayout,
                    changeSize,
                    changeStickyNodeProperties: changeStickyNodeProps,
                    copyNodes,
                },
                unsavedChanges,
                isValidEdge,
                insertPositions,
                centerNode,
                ruleOperatorNodes,
                executeExternalRuleModelChange,
                updateRuleOperatorNodeMetaData,
                notification,
            }}
        >
            <InteractionGate inert={saving || initializing} showSpinner={initializing} useParentPositioning>
                {children}
            </InteractionGate>
        </RuleEditorModelContext.Provider>
    );
};
