import React, { useEffect } from "react";
import {
    Edge,
    Elements,
    Node,
    OnLoadParams,
    removeElements,
    useStoreActions,
    useStoreState,
    useUpdateNodeInternals,
    useZoomPanHelper,
} from "react-flow-renderer";
import { RuleEditorModelContext } from "../contexts/RuleEditorModelContext";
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
    RuleEditorNode,
    RuleEditorNodeParameterValue,
    RuleModelChanges,
    RuleModelChangesFactory,
    RuleModelChangeType,
    RuleNodeCopySerialization,
    StickyNodePropType,
} from "./RuleEditorModel.typings";
import { Connection, XYPosition } from "react-flow-renderer/dist/types";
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
import reactFlowUtils from "../../ReactFlow/ReactFlow.utils";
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
    /** react-flow instance used for fit-view (after init) and centering nodes from the model. */
    const [reactFlowInstance, setReactFlowInstance] = React.useState<OnLoadParams | undefined>(undefined);
    /** The nodes and edges of the rule editor. */
    const [elements, setElements] = React.useState<Elements>([]);
    /** Increases whenever all canvas elements are reconstructed from the rule model. */
    const [initializationGeneration, setInitializationGeneration] = React.useState(0);
    /** Track the current elements, since the API methods changing the elements when run subsequently will otherwise work with the same elements.
     * Use the function changeElementsInternal to modify the elements instead of directly changing them. */
    const [current] = React.useState<{ elements: Elements; evaluateQuickly: boolean }>({
        elements: [],
        evaluateQuickly: false,
    });
    current.elements = elements;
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
    /** react-flow function to update a node position in the canvas. Just changing the position of the elements is not enough. */
    const updateNodePos = useStoreActions((actions) => actions.updateNodePos);
    /** The current zoom factor. */
    const [, , zoom] = useStoreState((state) => state.transform);
    /** Manages the parameters of rule nodes. This is done for performance reasons. Only stores diffs to the original value. */
    const [nodeParameters] = React.useState<Map<string, Map<string, RuleEditorNodeParameterValue>>>(new Map());
    /** Update the internals of a node. This needs to be called in some cases in order to update the appearance of a node. */
    const updateNodeInternals = useUpdateNodeInternals();
    const resetSelectedElements = useStoreActions((a) => a.resetSelectedElements);
    const setSelectedElements = useStoreActions((a) => a.setSelectedElements);
    const unsetUserSelection = useStoreActions((actions) => actions.unsetUserSelection);
    const setInteractive = useStoreActions((a) => a.setInteractive);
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
    /** ID of the rule editor canvas. This is needed for the auto-layout operation. */
    const canvasId = `ruleEditor-react-flow-canvas-${ruleEditorContext.instanceId}`;
    /** when a node is clicked the selected nodes appears here */
    const [selectedElements, _setSelectedElements] = React.useState<Elements | null>(null);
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

    const updateSelectedElements = React.useCallback((newSelectedElements: Elements | null) => {
        clearTextSelection();
        _setSelectedElements(newSelectedElements);
    }, []);

    /** react-flow related functions */
    const { setCenter } = useZoomPanHelper();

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
        const handlePaste = async (e) => {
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
        const handleCopy = async (e) => {
            const tagName = e.target.tagName;
            const textSelection: Selection | null = document.getSelection();
            const selectedText =
                (textSelection?.rangeCount && textSelection.getRangeAt(0).toString()) || textSelection?.toString();
            if (tagName === "INPUT" || selectedText !== "") {
                // User tries to copy text from an input or from selected text somewhere else on the page, do not interfere
                return;
            }
            if (selectedElements) {
                await copyNodes(
                    selectedElements.map((n) => n.id),
                    e,
                );
                e.preventDefault();
            }
        };
        window.addEventListener("paste", handlePaste);
        window.addEventListener("copy", handleCopy);

        return () => {
            window.removeEventListener("paste", handlePaste);
            window.removeEventListener("copy", handleCopy);
        };
    }, [
        nodeParameters,
        ruleEditorContext.operatorList,
        reactFlowInstance,
        ruleEditorContext.readOnlyMode,
        selectedElements,
        hotkeyContext.hotKeysDisabled,
    ]);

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
        setElements([]);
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
        if (ruleEditorContext.readOnlyMode) {
            setIsReadOnly(true);
            setInteractive(false);
        }
    }, [ruleEditorContext.readOnlyMode]);

    /** Validates a connection before its creation. */
    const isValidConnection = (connection: Connection) => {
        if (connection.source && connection.target && connection.targetHandle) {
            return isValidEdge(connection.source, connection.target, connection.targetHandle);
        } else {
            return true;
        }
    };

    const isValidEdge = (sourceNodeId: string, targetNodeId: string, targetHandleId: string) => {
        // Convert rule tree nodes to a real (lazy) tree structure for validation convenience
        const convertNode = (ruleTreeNode: RuleTreeNode): RuleEditorValidationNode => {
            return {
                node: ruleTreeNode.node,
                inputs: () => {
                    return ruleTreeNode.inputs.map((input) => {
                        return input && nodeMap.has(input) ? convertNode(nodeMap.get(input)!!) : undefined;
                    });
                },
                output: () => {
                    return ruleTreeNode.output && nodeMap.has(ruleTreeNode.output)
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
     * @param fixNodeInputs Either false for not doing anything or an array of node IDs that should be checked if they need
     *                      a change of input handles.
     */
    const changeElementsInternal = (changeFn: (elements: Elements) => Elements, fixNodeInputs: boolean = false) => {
        current.elements = changeFn(current.elements);
        if (fixNodeInputs) {
            current.elements = fixNodeInputPortsInternal(current.elements);
        }
        setElements(current.elements);
    };

    /** Checks if there is the right amount of input handles per node and adjusts them if needed. */
    const fixNodeInputPortsInternal = (elements: Elements): Elements => {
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
                    // This need to be done every time the handles of a node have been changed, else the UI does not show the current state
                    // Looks like the FF/Gecko need 25m timeout to work like intended, see https://chat.eccenca.com/eccenca/pl/zifiwak4i3brbgo3r83aayy34h
                    // TODO: this timeout process looks like a workaround, maybe we can fix this by another method
                    const updateNodeInternalsTimeout =
                        !window.navigator.userAgent ||
                        (window.navigator.userAgent.includes("Gecko") &&
                            !window.navigator.userAgent.includes("like Gecko"))
                            ? 30
                            : 1;
                    setTimeout(() => {
                        updateNodeInternals(node.id);
                    }, updateNodeInternalsTimeout);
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

    const markSavedState = (ruleOperatorNodesToMark: IRuleOperatorNode[], stickyNotesToMark: StickyNote[]) => {
        savedStateVersion.current += 1;
        savedRuleState.current = {
            ruleOperatorNodes: JSON.parse(JSON.stringify(ruleOperatorNodesToMark)),
            stickyNotes: JSON.parse(JSON.stringify(stickyNotesToMark)),
            externalSavedState: ruleEditorContext.captureExternalSavedState?.(),
        };
        ruleUndoStack.push({ type: SAVED_STATE_MARKER, version: savedStateVersion.current });
        setSavedStatePosition("current");
    };

    /** Starts a new change transaction than can be undone/redone in one step. */
    const startChangeTransaction = () => {
        ruleUndoStack.push(TRANSACTION_BOUNDARY);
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
            resetSelectedElements();
        }
        updateCanUndo();
        updateCanRedo();
        syncSavedStatePosition();
        return changesToUndo.length > 0;
    };

    /** Redo the last change-transaction. */
    const redo = () => {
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
        if (readOnlyState.enabled) {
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
        currentElements: Elements,
        isUndoOrRedo: boolean = false,
        ignoreReadOnlyState: boolean = false,
    ): Elements => {
        if (readOnlyState.enabled && !ignoreReadOnlyState) {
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
                            setTimeout(() => {
                                updateNodeInternals(node.id);
                            }, 1);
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
        currentElements: Elements,
    ): Elements => {
        addRuleModelChange(ruleModelChange, true);
        return executeRuleModelChangeInternal(ruleModelChange, currentElements);
    };

    const executeExternalRuleModelChange = (change: ExternalRuleModelChangeCallbacks): void => {
        changeElementsInternal((els) =>
            addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.executeExternalRuleModelChange(change), els),
        );
    };

    const addEdgesToNodeMapInternal = (elementsToAdd: Elements) => {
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

    const deleteEdgesFromNodeMapInternal = (elementsToDelete: Elements) => {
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
    const addElementsInternal = (elementsToAdd: Elements, els: Elements): Elements => {
        addEdgesToNodeMapInternal(elementsToAdd);
        return [...els, ...elementsToAdd];
    };
    // Delete multiple elements and return updated elements array
    const deleteElementsInternal = (elementsToRemove: Elements, els: Elements): Elements => {
        deleteEdgesFromNodeMapInternal(elementsToRemove);
        return removeElements(elementsToRemove, els);
    };
    // Change the position of nodes
    const changeNodePositionsInternal = (nodesToMove: Map<string, XYPosition>, els: Elements): Elements => {
        return els.map((elem) => {
            if (utils.isNode(elem) && nodesToMove.has(elem.id)) {
                const node = utils.asNode(elem)!!;
                const newPosition = nodesToMove.get(node.id)!!;
                const movedNode: RuleEditorNode = {
                    ...node,
                    data: { ...node.data },
                    position: newPosition,
                };
                // This must be triggered, else the new position will not be rendered
                setTimeout(() => updateNodePos({ id: node.id, pos: newPosition }), 50);
                return movedNode;
            } else {
                return elem;
            }
        });
    };

    const changeNodeSizeInternal = (
        elementsWithSizeChanges: Map<string, NodeDimensions | undefined>,
        els: Elements,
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
        els: Elements,
    ): Elements => {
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
        els: Elements,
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
    ): Node => {
        const style = nodeDefaultUtils.generateStyleWithColor(color);
        const stickyId = id ?? utils.freshNodeId("sticky");
        return {
            id: stickyId,
            type: LINKING_NODE_TYPES.stickynote,
            position,
            data: {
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
    const deselectNodes = useStoreActions((actions) => actions.resetSelectedElements);

    const selectNodes = useStoreActions((actions) => actions.setSelectedElements);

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
        if (reactFlowInstance && ruleEditorContext.operatorSpec) {
            const stickyNoteNode = createStickyNodeInternal(color, stickyNote, position);
            changeElementsInternal((elements) => {
                deselectNodes(elements);
                selectNodes([stickyNoteNode]);
                const updatedElements = [...elements, stickyNoteNode];
                startChangeTransaction();
                addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.addNode(stickyNoteNode), elements);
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

    /** Add a new node from the rule operators list. */
    const addNode = async (
        ruleOperator: IRuleOperator,
        position: XYPosition,
        overwriteParameterValues?: RuleOperatorNodeParameters,
        overwriteNodeMetaData?: RuleEditorPatchableNodeProjection,
    ) => {
        const parametersNeedingALabel = Object.entries(ruleOperator.parameterSpecification).filter(
            ([paramId, paramSpec]) => {
                return (
                    paramSpec.autoCompletion?.autoCompleteValueWithLabels &&
                    !overwriteParameterValues?.[paramId] &&
                    paramSpec.defaultValue
                );
            },
        );
        const updatedOverwriteParameterValues = Object.create(null);
        Object.entries(overwriteParameterValues ?? {}).forEach(([p, v]) => (updatedOverwriteParameterValues[p] = v));
        if (parametersNeedingALabel.length) {
            // Fetch labels for default parameters
            try {
                const pluginDetailsWithLabel = (
                    await requestRuleOperatorPluginDetails(ruleOperator.pluginId, false, true)
                ).data;
                parametersNeedingALabel.forEach(([paramId]) => {
                    const labelledValue = pluginDetailsWithLabel.properties[paramId]?.value;
                    if (labelledValue) {
                        updatedOverwriteParameterValues[paramId] = labelledValue;
                    }
                });
            } catch (ex) {
                registerError(
                    "RuleEditorModel.requestRuleOperatorPluginDetails",
                    "Could not fetch rule operator plugin details. Human-readable labels for default values might be missing.",
                    ex,
                    { errorNotificationInstanceId: RULE_EDITOR_NOTIFICATION_INSTANCE },
                );
            }
        }
        const newNode = createNodeInternal(
            ruleOperator,
            position,
            updatedOverwriteParameterValues,
            overwriteNodeMetaData,
        );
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
     * @param isCanvasPosition If the given position is the position of the currently displayed canvas, else it is the node's real position.
     */
    const addNodeByPlugin = (
        pluginType: string,
        pluginId: string,
        position: XYPosition,
        overwriteParameterValues?: RuleOperatorNodeParameters,
        overwriteNodeMetaData?: RuleEditorPatchableNodeProjection,
        isCanvasPosition: boolean = false,
    ) => {
        // FIXME: Move position calculation into view code
        const realPosition = isCanvasPosition && reactFlowInstance ? reactFlowInstance.project(position) : position;
        const op = fetchRuleOperatorByPluginId(pluginId, pluginType);
        if (op) {
            addNode(op, realPosition, overwriteParameterValues, overwriteNodeMetaData);
        }
    };

    // Finds all edges that are connected to any of the given nodes.
    const findEdgesOfNodes = (nodeIds: Set<string>, elements: Elements): Edge[] => {
        return elements.filter((elem) => {
            const edge = utils.asEdge(elem);
            return edge && (nodeIds.has(edge.source) || nodeIds.has(edge.target));
        }) as Edge[];
    };

    /** Deletes a single rule node. */
    const deleteNode = (nodeId: string) => {
        changeElementsInternal((els) => {
            const node = utils.asNode(els.find((n) => utils.isNode(n) && n.id === nodeId));
            if (node) {
                // Need to record edge changes first
                const edges = findEdgesOfNodes(new Set([node.id]), els);
                const withoutEdges = addAndExecuteRuleModelChangeInternal(
                    RuleModelChangesFactory.deleteEdges(edges),
                    els,
                );
                return addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.deleteNode(node), withoutEdges);
            } else {
                return els;
            }
        }, true);
    };

    /** Delete multiple nodes, e.g. from a selection. */
    const deleteNodes = (nodeIds: string[]) => {
        changeElementsInternal((els) => {
            const nodes = utils.nodesById(els, nodeIds);
            if (nodes.length > 0) {
                // Need to record edge changes first
                const edges = findEdgesOfNodes(new Set(nodeIds), els);
                const withoutEdges = addAndExecuteRuleModelChangeInternal(
                    RuleModelChangesFactory.deleteEdges(edges),
                    els,
                );
                return addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.deleteNodes(nodes), withoutEdges);
            } else {
                return els;
            }
        }, true);
    };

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
    ) => {
        if (targetHandleId && !isValidEdge(sourceNodeId, targetNodeId, targetHandleId)) {
            return;
        }
        changeElementsInternal((els) => {
            let currentElements = els;
            let toTargetHandleId: HandleDefaultProps["id"] = targetHandleId;
            if (!targetHandleId) {
                // If the target handle is not defined, connect to the first empty handle
                const node = utils.nodeById(els, targetNodeId);
                if (!node) {
                    return currentElements;
                }
                const inputHandles = (node!!.data.handles ?? []).filter(
                    (handle) => handle.type === "target" && !handle.category,
                );
                const existingConnections = utils.findEdges({ elements: currentElements, target: targetNodeId });
                const occupiedHandles = new Set<string | null | undefined>(
                    existingConnections.map((edge) => edge.targetHandle),
                );
                const freeHandle = inputHandles.find(
                    (handle) =>
                        handle.id &&
                        !occupiedHandles.has(handle.id) &&
                        isValidEdge(sourceNodeId, targetNodeId, handle.id),
                );
                if (freeHandle) {
                    // Connect to free handle
                    toTargetHandleId = freeHandle.id ?? undefined;
                } else {
                    // No free handle exists, do nothing
                    return currentElements;
                }
            }
            // Remove existing edges to the same target port and from the same source node
            const existingEdgesToSameNodeHandle = targetHandleId
                ? utils.findEdges({
                      elements: currentElements,
                      target: targetNodeId,
                      targetHandle: targetHandleId,
                  })
                : [];
            const existingEdgesFromSameSource = utils
                .findEdges({
                    elements: currentElements,
                    source: sourceNodeId,
                })
                .filter((edge) => !existingEdgesToSameNodeHandle.find((otherEdge) => edge.id === otherEdge.id));
            const existingEdges = [...existingEdgesToSameNodeHandle, ...existingEdgesFromSameSource];
            if (existingEdges.length > 0) {
                currentElements = addAndExecuteRuleModelChangeInternal(
                    RuleModelChangesFactory.deleteEdges(existingEdges),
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

    /** Deletes a single edge. */
    const deleteEdge = (edgeId: string, updateHandles?: boolean) => {
        changeElementsInternal((els) => {
            const edge = utils.edgeById(els, edgeId);
            if (edge) {
                return addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.deleteEdge(edge), els);
            } else {
                return els;
            }
        }, updateHandles ?? true);
    };

    /** Delete multiple edges. */
    const deleteEdges = (edgeIds: string[]) => {
        changeElementsInternal((els) => {
            const edges = utils.edgesById(els, edgeIds);
            if (edges.length > 0) {
                return addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.deleteEdges(edges), els);
            } else {
                return els;
            }
        }, true);
    };

    const pasteNodes = async (e: any) => {
        try {
            const clipboardData = e.clipboardData?.getData("text/plain") || e.clipboardData?.getData("Text");
            const pasteInfo = JSON.parse(clipboardData); // Parse JSON
            if (pasteInfo.task) {
                const preparedPaste = ((await ruleEditorContext.prepareClipboardPaste?.(pasteInfo.task)) ?? {
                    taskData: pasteInfo.task.data,
                }) as PreparedClipboardPaste;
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
                    resetSelectedElements();
                    setTimeout(() => {
                        unsetUserSelection();
                        clearTextSelection();
                        setSelectedElements([...newNodes, ...newEdges]);
                    }, 100);
                    return addAndExecuteRuleModelChangeInternal(RuleModelChangesFactory.addEdges(newEdges), withNodes);
                });
            }
        } catch (err) {
            //todo handle errors
            const unExpectedTokenError = /Unexpected token/.exec(err?.message ?? "");
            if (unExpectedTokenError) {
                //that is, not the expected json format that contains nodes
                registerError(
                    "RuleEditorModel.pasteCopiedNodes",
                    "No operator has been found in the pasted data",
                    err,
                    { errorNotificationInstanceId: RULE_EDITOR_NOTIFICATION_INSTANCE, intent: "warning" },
                );
            } else {
                registerError("RuleEditorModel.pasteCopiedNodes", err?.message, err, {
                    errorNotificationInstanceId: RULE_EDITOR_NOTIFICATION_INSTANCE,
                    intent: "warning",
                });
            }
        }
    };

    const copyNodes = async (nodeIds: string[], event?: any) => {
        //Get nodes and related edges
        const nodeId2InputHandleMap = new Map<string, Set<string>>(nodeIds.map((id) => [id, new Set()]));
        const edges: Partial<Edge>[] = [];

        elements.forEach((elem) => {
            if (utils.isEdge(elem)) {
                const edge = utils.asEdge(elem)!!;
                if (nodeId2InputHandleMap.has(edge.source) && nodeId2InputHandleMap.has(edge.target)) {
                    //edges worthy of copying
                    edges.push({
                        source: edge.source,
                        target: edge.target,
                        targetHandle: edge.targetHandle,
                        type: edge.type ?? "step",
                    });
                    typeof edge.targetHandle === "string" &&
                        nodeId2InputHandleMap.get(edge.target)!.add(edge.targetHandle);
                }
            }
        });

        const originalNodes = utils.nodesById(current.elements, nodeIds);
        const nodes: RuleNodeCopySerialization[] = originalNodes.map((node) => {
            const ruleOperatorNode = node.data.businessData.originalRuleOperatorNode;
            return {
                nodeId: node.id,
                pluginId: ruleOperatorNode.pluginId,
                pluginType: ruleOperatorNode.pluginType,
                position: node.position,
                dimension: node.data.nodeDimensions,
                parameters: Object.fromEntries(nodeParameters.get(node.id) ?? new Map()),
                inputHandleIds: [...nodeId2InputHandleMap.get(node.id)!],
            };
        });

        //paste to clipboard.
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
        const editorData = ruleEditorContext.extendClipboardCopy?.(task, nodeIds);
        const data = JSON.stringify({
            task: {
                ...task,
                ...(editorData !== undefined ? { editorData } : {}),
            },
        });
        if (event) {
            event.clipboardData.setData("text/plain", data);
            event.preventDefault();
        } else {
            void copyToClipboard(data);
        }
        setCopiedNodesCount(nodes.length);
    };

    /** Copy and paste nodes with a given offset. */
    const copyAndPasteNodes = (nodeIds: string[], offset: XYPosition = { x: 100, y: 100 }) => {
        changeElementsInternal((els) => {
            const originalNodes = utils.nodesById(els, nodeIds);
            const nodeIdMap = new Map<string, string>();
            const newNodes: RuleEditorNode[] = [];
            originalNodes.forEach((node) => {
                const origRuleOperatorNode = node.data.businessData.originalRuleOperatorNode;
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
            resetSelectedElements();
            setTimeout(() => {
                unsetUserSelection();
                clearTextSelection();
                setSelectedElements([...newNodes, ...newEdges]);
            }, 100);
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

    /** Move a node to a new position. */
    const moveNode = (nodeId: string, newPosition: XYPosition) => {
        changeElementsInternal((els) => {
            const node = utils.nodeById(els, nodeId);
            if (node) {
                return addAndExecuteRuleModelChangeInternal(
                    RuleModelChangesFactory.changeNodePosition(nodeId, node.position, newPosition),
                    els,
                );
            } else {
                return els;
            }
        });
    };

    /** Moves multiple node sby a given offset. */
    const moveNodes = (nodeIds: string[], offset: XYPosition) => {
        changeElementsInternal((els) => {
            const nodes = utils.nodesById(els, nodeIds);
            if (nodes.length > 0) {
                const changes: ChangeNodePosition[] = nodes.map((node) => {
                    return {
                        type: "Change node position",
                        nodeId: node.id,
                        from: node.position,
                        to: { x: node.position.x + offset.x, y: node.position.y + offset.y },
                    };
                });
                return addAndExecuteRuleModelChangeInternal({ operations: changes }, els);
            } else {
                return els;
            }
        });
    };

    /**
     * centers a rule node in canvas
     */
    const centerNodeInCanvas = (node: RuleEditorNode) => {
        const instanceState = reactFlowInstance?.toObject();
        const x = node.position.x + 100;
        const y = node.position.y + 50;
        setCenter(x, y, instanceState?.zoom ?? 1);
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
        const currentHighlighting = (node: RuleEditorNode): HighlightState => {
            return {
                intent: node.data.intent,
                highlightColor: node.data.highlightColor,
            };
        };
        const nodeIdSet = new Set(nodeIds);
        changeElementsInternal((elements) =>
            elements.map((el) => {
                if (utils.isNode(el)) {
                    const node = utils.asNode(el)!!;
                    if (nodeIdSet.has(node.id)) {
                        const currentHighlightingState = currentHighlighting(node);
                        node.data = {
                            ...node.data,
                            intent: removeExistingHighlighting
                                ? highlightState.intent
                                : (highlightState.intent ?? currentHighlightingState.intent),
                            highlightColor: removeExistingHighlighting
                                ? highlightState.highlightColor
                                : (highlightState.highlightColor ?? currentHighlightingState.highlightColor),
                        };
                    } else if (removeExistingHighlighting) {
                        node.data = {
                            ...node.data,
                            intent: undefined,
                            highlightColor: undefined,
                        };
                    }
                }
                return el;
            }),
        );
    };

    const clearHighlighting = (nodeIds?: string[]) => {
        const ids = new Set(nodeIds ?? []);
        changeElementsInternal((elements) =>
            elements.map((el) => {
                if (utils.isNode(el) && (!nodeIds || ids.has(el.id))) {
                    const node = utils.asNode(el)!!;
                    node.data = {
                        ...node.data,
                        intent: undefined,
                        highlightColor: undefined,
                    };
                }
                return el;
            }),
        );
    };

    const fixNodeInputs = () => {
        changeElementsInternal((els) => {
            return els;
        }, true);
    };

    /** Layout the rule nodes, since this must be async it cannot return the new elements directly in the setElements function. */
    const autoLayoutInternal = async (
        elements: Elements,
        addChangeHistory: boolean,
        startTransaction: boolean,
    ): Promise<Elements> => {
        const newLayout = utils.autoLayout(elements, zoom, canvasId);
        const changeNodePositionOperations: ChangeNodePosition[] = [];
        utils.elementNodes(elements).forEach((node) => {
            const newPosition = newLayout.get(node.id);
            if (newPosition && (newPosition.x !== node.position.x || newPosition.y !== node.position.y)) {
                changeNodePositionOperations.push({
                    type: "Change node position",
                    nodeId: node.id,
                    from: node.position,
                    to: newPosition,
                });
            }
        });
        return new Promise<Elements>((resolve) => {
            if (changeNodePositionOperations.length > 0) {
                if (startTransaction) {
                    startChangeTransaction();
                }
                const changeNodePositions = { operations: changeNodePositionOperations };
                changeElementsInternal((elems) => {
                    const newElements = addChangeHistory
                        ? addAndExecuteRuleModelChangeInternal(changeNodePositions, elements)
                        : executeRuleModelChangeInternal(changeNodePositions, elements, false, true);
                    resolve(newElements);
                    return newElements;
                });
            } else {
                resolve(elements);
            }
        });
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
        isValidConnection,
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
        autoLayoutInternal(current.elements, true, startTransaction);
    };

    React.useEffect(() => {
        //make the current node id animated
        changeElementsInternal((els) => {
            const currentSubtreeNodeId = ruleEvaluationContext.evaluationRootNode();
            return els.map((el) => {
                if (el.id === currentSubtreeNodeId) {
                    el.data = {
                        ...el.data,
                        animated: ruleEvaluationContext.evaluationRunning,
                    };
                }
                return el;
            });
        });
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

        return nodes.map((node) => {
            const inputHandleIds = utils.inputHandles(node).map((h) => h.id!!);
            const inputEdges = nodeInputEdges.get(node.id) ?? [];
            const inputEdgeMap = new Map(inputEdges.map((e) => [e.targetHandle, e.source]));
            const inputs = inputHandleIds.map((handleId) => inputEdgeMap.get(handleId));
            const portSpec = node.data.businessData.originalRuleOperatorNode.portSpecification;
            // Remove undefined input ports above last defined input if spec allows it
            if (isDynamicPortSpecification(portSpec)) {
                while (
                    inputs.length > Math.max(minInputPortCount(portSpec) - 1, 0) &&
                    inputs[inputs.length - 1] == null
                ) {
                    inputs.pop();
                }
            }
            const originalNode = node.data?.businessData.originalRuleOperatorNode!!;
            const parameterDiff = nodeParameters.get(node.id);
            return {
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
                              return [parameterId, typeof value === "string" ? value : value ? value.value : undefined];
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
            };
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

    const centerAndFitView = () => {
        reactFlowInstance?.fitView({ maxZoom: 1 });
        ruleEditorContext.initialFitToViewZoomLevel &&
            reactFlowInstance?.zoomTo(ruleEditorContext.initialFitToViewZoomLevel);
    };

    /** Save the current rule. */
    const saveRule = async () => {
        setSaveWarningMessages([]);
        const stickyNodes = current.elements.reduce((stickyNodes, elem) => {
            if (utils.isNode(elem) && elem.type === LINKING_NODE_TYPES.stickynote) {
                const node = utils.asNode(elem)!;
                stickyNodes.push(reactFlowUtils.stickyNoteOfNode(node));
            }
            return stickyNodes;
        }, [] as StickyNote[]);

        const saveResult = await ruleEditorContext.saveRule(ruleOperatorNodes(), stickyNodes);
        setSaveWarningMessages(saveResult.warningMessages ?? []);
        if (saveResult.success) {
            markSavedState(ruleOperatorNodes(), stickyNodes);
            updateCanUndo();
            setSavedOnce(true);
        }
        if ((saveResult.nodeErrors ?? []).length > 0) {
            const firstNodeError = saveResult.nodeErrors!![0];
            const node = utils.nodeById(elements, firstNodeError.nodeId);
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
    };

    const initModelFrom = async (
        operatorsNodes: IRuleOperatorNode[],
        stickyNotes: StickyNote[],
        markAsSaved: boolean,
        resetHistory: boolean = true,
    ) => {
        setInitializing(true);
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

        let elems: Elements = [...nodes, ...edges, ...stickyNodeElements];
        if (needsLayout) {
            elems = await autoLayoutInternal(elems, false, false);
        }
        setElements(elems);
        setInitializationGeneration((generation) => generation + 1);
        utils.initNodeBaseIds([...nodes, ...stickyNodeElements]);
        if (resetHistory) {
            ruleUndoStack.splice(0);
            ruleRedoStack.splice(0);
            updateCanUndo();
            updateCanRedo();
            if (markAsSaved) {
                markSavedState(operatorsNodes, stickyNotes);
            } else {
                setSavedStatePosition(undefined);
            }
        }
        if (ruleEditorContext.initialHighlighting) {
            const h = ruleEditorContext.initialHighlighting;
            let closeFn = () => {};
            if (h.nodeIds.length) {
                highlightNodes(h.nodeIds, { intent: "info" }, false);
                centerNode(h.nodeIds[0]);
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

        // Center and then zoom not too far out
        setTimeout(async () => {
            if (needsLayout) {
                await autoLayoutInternal(elems, false, false);
            }
            setInitializing(false);
        }, 1);
    };

    const initModel = async () => {
        await initModelFrom(
            ruleEditorContext.initialRuleOperatorNodes!!,
            ruleEditorContext.stickyNotes,
            !ruleEditorContext.saveInitiallyEnabled,
        );
    };

    const resetToSavedState = (): boolean => {
        if (!savedRuleState.current) {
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
        if (!initializing) {
            centerAndFitView();
        }
    }, [initializing]);

    return (
        <RuleEditorModelContext.Provider
            value={{
                elements,
                initializationGeneration,
                isReadOnly: () => readOnlyState.enabled,
                readOnly,
                setIsReadOnly: ruleEditorContext.readOnlyMode ? undefined : setIsReadOnly,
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
                updateSelectedElements,
                copiedNodesCount,
                executeModelEditOperation: {
                    startChangeTransaction,
                    addNode,
                    addStickyNode,
                    addNodeByPlugin,
                    deleteNode,
                    deleteNodes,
                    copyAndPasteNodes,
                    moveNode,
                    changeNodeParameter,
                    addEdge,
                    deleteEdge,
                    autoLayout,
                    changeSize,
                    changeStickyNodeProperties: changeStickyNodeProps,
                    deleteEdges,
                    moveNodes,
                    fixNodeInputs,
                    copyNodes,
                },
                unsavedChanges,
                isValidEdge,
                centerNode,
                ruleOperatorNodes,
                executeExternalRuleModelChange,
                updateRuleOperatorNodeMetaData,
                notification,
            }}
        >
            <InteractionGate showSpinner={initializing} useParentPositioning>
                {children}
            </InteractionGate>
        </RuleEditorModelContext.Provider>
    );
};
