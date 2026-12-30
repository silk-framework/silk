import React from "react";
import { Edge, MarkerType, Position, XYPosition } from "@xyflow/react";
import { rangeArray } from "../../../../utils/basicUtils";
import {
    INamedInputPortSpecification,
    IParameterSpecification,
    IRuleNodeData,
    IRuleOperatorNode,
    isDynamicPortSpecification,
    isNamedPortSpecification,
    maxInputPortCount,
    NodeContentPropsWithBusinessData,
    RuleOperatorNodeParameters,
    RuleOperatorPluginType,
} from "../RuleEditor.typings";
import { RuleNodeMenu } from "../view/ruleNode/RuleNodeMenu";
import { RuleEditorElement, RuleEditorNode, RuleEditorNodeParameterValue } from "./RuleEditorModel.typings";
import dagre from "dagre";
import { NodeContent, RuleNodeContentProps } from "../view/ruleNode/NodeContent";
import { HandleDefaultProps, IconButton, Markdown, NodeDimensions } from "@eccenca/gui-elements";
import { RuleEditorEvaluationContextProps } from "../contexts/RuleEditorEvaluationContext";
import { InputPathFunctions } from "../view/ruleNode/PathInputOperator";
import { InternalRuleBlockEvaluationButton } from "../view/ruleNode/InternalRuleBlockEvaluationButton";

/** Constants */

export const DEFAULT_NODE_HEIGHT = 70;
export const DEFAULT_NODE_WIDTH = 240;

// Source handle type
export const SOURCE_HANDLE_TYPE = "source";
// Target handle types
export const TARGET_HANDLE_TYPE = "target";

/** Creates a new input handle. Handle IDs need to be numbers that are unique for the same node. */
function createInputHandle(handleId: number): HandleDefaultProps {
    return {
        id: `${handleId}`,
        type: TARGET_HANDLE_TYPE,
        position: Position.Left,
    };
}

const namedInputPortTooltip = (port: INamedInputPortSpecification): React.JSX.Element | string => {
    const label = port.label?.trim() || port.id;
    const description = port.description?.trim();
    if (!description) {
        return label;
    }
    return (
        <>
            <div>{label}</div>
            <div style={{ marginTop: 8 }}>
                <Markdown>{description}</Markdown>
            </div>
        </>
    );
};

function createNamedInputHandle(port: INamedInputPortSpecification, handleId: number): HandleDefaultProps {
    return {
        id: `${handleId}`,
        type: TARGET_HANDLE_TYPE,
        position: Position.Left,
        data: {
            extendedTooltip: namedInputPortTooltip(port),
        },
    };
}

/** Creates a number of new input handles numbered through by index, i.e. starting with 0. */
function createInputHandles(numberOfInputPorts: number) {
    return rangeArray(numberOfInputPorts).map((nr) => createInputHandle(nr));
}

/** The operations on a node. */
export interface IOperatorNodeOperations {
    handleDeleteNode: (nodeId: string) => any;
    handleCloneNode: (nodeId: string) => any;
    handleParameterChange: (nodeId: string, parameterId: string, value: RuleEditorNodeParameterValue) => any;
}

/** Contains all additional items needed for creating an operator. */
export interface IOperatorCreateContext {
    // Operator specification map
    operatorParameterSpecification: Map<string, IParameterSpecification>;
    // Translation function
    t: (string) => string;
    // Fetches the current value of a node parameter
    currentValue: (nodeId: string, parameterId: string) => RuleEditorNodeParameterValue;
    // Initialize node parameters
    initParameters: (nodeId: string, parameters: RuleOperatorNodeParameters) => any;
    // The plugin ID of a node
    nodePluginId: (nodeId: string) => string | undefined;
    // Rule evaluation context
    ruleEvaluationContext: RuleEditorEvaluationContextProps;
    // Updates several node parameters in a single transaction
    updateNodeParameters: (nodeId: string, parameterValues: Map<string, RuleEditorNodeParameterValue>) => any;
    // If the operator is in permanent read-only mode
    readOnlyMode: boolean;
    // If true, the node action menu must not be rendered at all.
    showNodeMenu: boolean;
    /** Fetch the input path functions for the given node. This will be an empty object for non-pah operators. */
    inputPathFunctions: (nodeId: string) => InputPathFunctions;
    /** change node size */
    changeNodeSize: (nodeId: string, newNodeDimensions: NodeDimensions) => void;
}

/** Creates a new react-flow rule operator node. */
function createOperatorNode(
    node: IRuleOperatorNode,
    nodeOperations: IOperatorNodeOperations,
    operatorContext: IOperatorCreateContext,
): RuleEditorNode {
    operatorContext.initParameters(node.nodeId, node.parameters);
    const position = {
        x: node.position?.x ?? 0,
        y: node.position?.y ?? 0,
    };
    const usedInputs = node.inputs.length;
    const numberOfInputPorts = maxInputPortCount(node.portSpecification, usedInputs);

    const handles: HandleDefaultProps[] = [
        ...(isNamedPortSpecification(node.portSpecification)
            ? node.portSpecification.inputPorts.map((port, idx) => createNamedInputHandle(port, idx))
            : createInputHandles(numberOfInputPorts)),
        { type: SOURCE_HANDLE_TYPE, position: Position.Right },
    ];
    const editableParameterCount = Object.keys(node.parameters).filter((parameterId) =>
        operatorContext.operatorParameterSpecification.has(parameterId),
    ).length;

    const editBtn = (setAdjustedContentProps: React.Dispatch<React.SetStateAction<Partial<RuleNodeContentProps>>>) => (
        <IconButton
            name={operatorContext.readOnlyMode ? "item-viewdetails" : "item-edit"}
            className="nopan"
            onClick={() => {
                setAdjustedContentProps({
                    showEditModal: true,
                    onCloseEditModal: () =>
                        setAdjustedContentProps((adjustedProps) => {
                            // Remove adjusted props again
                            const { showEditModal, onCloseEditModal, ...otherProps } = adjustedProps;
                            return {
                                ...otherProps,
                            };
                        }),
                });
            }}
            text={operatorContext.t("RuleEditor.node.executionButtons.edit.tooltip")}
        />
    );
    const type = nodeType(node.pluginType, node.pluginId);

    let data: NodeContentPropsWithBusinessData<IRuleNodeData> = {
        size: "medium",
        label: node.label,
        minimalShape: "none",
        handles,
        // The node height always follows the number of ports
        adaptHeightForHandleMinCount: 1,
        iconName: node.icon,
        businessData: {
            originalRuleOperatorNode: node,
            dynamicPorts: isDynamicPortSpecification(node.portSpecification),
        },
        menuButtons: operatorContext.showNodeMenu ? (
            <RuleNodeMenu
                nodeId={node.nodeId}
                t={operatorContext.t}
                nodeType={type}
                handleDeleteNode={nodeOperations.handleDeleteNode}
                ruleOperatorLabel={node.label}
                ruleOperatorDescription={node.description}
                ruleOperatorDocumentation={node.markdownDocumentation}
                handleCloneNode={nodeOperations.handleCloneNode}
            />
        ) : undefined,
        executionButtons:
            editableParameterCount > 0 || node.pluginType === "RuleBlock"
                ? (adjustedContentProps, setAdjustedContentProps) => {
                      const editButton = editableParameterCount > 0 ? editBtn(setAdjustedContentProps) : null;
                      return (
                          <>
                              {editButton}
                              <InternalRuleBlockEvaluationButton nodeId={node.nodeId} t={operatorContext.t} />
                          </>
                      );
                  }
                : undefined,
        content: (adjustedProps: Partial<RuleNodeContentProps>) => (
            <NodeContent
                nodeId={node.nodeId}
                nodeLabel={node.label}
                tags={node.tags}
                operatorContext={operatorContext}
                nodeOperations={nodeOperations}
                nodeParameters={node.parameters}
                showEditModal={false}
                {...adjustedProps}
            />
        ),
        contentExtension: operatorContext.ruleEvaluationContext.supportsEvaluation
            ? operatorContext.ruleEvaluationContext.createRuleEditorEvaluationComponent(node.nodeId)
            : undefined,
        onNodeResize: (data) => operatorContext.changeNodeSize(node.nodeId, data),
        resizeDirections: { right: true },
        resizeMaxDimensions: { width: 1400 },
        nodeDimensions: node.dimension ? (node.dimension as NodeDimensions) : undefined,
    };

    return {
        id: node.nodeId,
        type,
        position,
        data,
    };
}

const nodeType = (pluginType: RuleOperatorPluginType | string, pluginId: string) => {
    switch (pluginType) {
        case "AggregationOperator":
            return "aggregator";
        case "ComparisonOperator":
            return "comparator";
        case "TransformOperator":
            return "transformation";
        case "RuleBlock":
            return "ruleblock";
        case "InputPortOperator":
            // TODO: CMEM-1590: Add node type and use it for styling?
            return "default";
        case "PathInputOperator":
            return pluginId === "targetPathInput" ? "targetpath" : "sourcepath";
        default:
            return "default";
    }
};

/**
 * Returns the createNewOperatorNode, initNodeBaseIds and freshNodeId functions.
 */
function initNodeBaseIdsFactory() {
    const nodeBaseIdCounter: Map<string, number | undefined> = new Map();

    /** Init the node base IDs based on the provided elements. */
    const initNodeBaseIds = (elements: RuleEditorElement[]): void => {
        nodeBaseIdCounter.clear();
        elements.forEach((elem) => {
            if (isNode(elem)) {
                const separatorIdx = elem.id.lastIndexOf("_");
                const parseSuffix = (): number => parseInt(elem.id.substr(separatorIdx + 1));
                if (separatorIdx > 0 && !isNaN(parseSuffix())) {
                    const suffix = parseSuffix();
                    const base = elem.id.substr(0, separatorIdx);
                    const currentSuffix = nodeBaseIdCounter.get(base) ?? 0;
                    if (suffix > currentSuffix) {
                        nodeBaseIdCounter.set(base, suffix);
                    }
                } else {
                    // Only set if no other entry exists, since this must be already at least as high
                    if (!nodeBaseIdCounter.has(elem.id)) {
                        nodeBaseIdCounter.set(elem.id, 1);
                    }
                }
            }
        });
    };
    /** Generates an unused node ID based on a base ID */
    const freshNodeId = (baseId: string): string => {
        const currentCount = nodeBaseIdCounter.get(baseId);
        const newCount = (currentCount ?? 0) + 1;
        nodeBaseIdCounter.set(baseId, newCount);
        // Only add number suffix if base ID already exists
        return currentCount !== undefined ? `${baseId}_${newCount}` : baseId;
    };
    const createNewOperatorNode = (
        newNode: Omit<IRuleOperatorNode, "nodeId">,
        nodeOperations: IOperatorNodeOperations,
        operatorContext: IOperatorCreateContext,
    ): RuleEditorNode => {
        return createOperatorNode(
            { ...newNode, nodeId: freshNodeId(newNode.pluginId) },
            nodeOperations,
            operatorContext,
        );
    };
    return { createNewOperatorNode, initNodeBaseIds, freshNodeId };
}

/** Factory for the createEdge function, since it depends on the edgeCounter state. */
function createEdgeFactory() {
    // At the moment edge IDs are not important for us and can always be re-computed
    let edgeCounter = 0;

    /** Creates a new edge. */
    return function createEdge(
        sourceNodeId: string,
        targetNodeId: string,
        targetHandleId: string,
        edgeType: string,
    ): Edge {
        edgeCounter += 1;
        return {
            id: `${edgeCounter}`,
            source: sourceNodeId,
            target: targetNodeId,
            type: edgeType,
            targetHandle: targetHandleId,
            markerEnd: edgeType === "step" ? { type: MarkerType.ArrowClosed } : undefined,
        };
    };
}

// Helper methods for nodes and edges
const isNode = (element: RuleEditorElement): element is RuleEditorNode => !("source" in element);
const asNode = (element?: RuleEditorElement): RuleEditorNode | undefined =>
    element && isNode(element) ? element : undefined;
const isEdge = (element: RuleEditorElement): element is Edge => "source" in element;
const asEdge = (element?: RuleEditorElement): Edge | undefined => (element && isEdge(element) ? element : undefined);

/** Return input handles. */
const inputHandles = (node: RuleEditorNode) => {
    const handles = node.data?.handles ?? [];
    return handles.filter((h) => h.type === TARGET_HANDLE_TYPE && !h.category);
};

/** Return input handles. */
const outputHandles = (node: RuleEditorNode) => {
    const handles = node.data?.handles ?? [];
    return handles.filter((h) => h.type === SOURCE_HANDLE_TYPE);
};

/** Return all other handles than the normal input handles. */
const nonInputHandles = (node: RuleEditorNode) => {
    const handles = node.data?.handles ?? [];
    const nonInputHandles = handles.filter((h) => h.type !== TARGET_HANDLE_TYPE || h.category);
    return nonInputHandles;
};

/** Find the rule node by ID. */
const nodeById = (elements: RuleEditorElement[], nodeId: string): RuleEditorNode | undefined => {
    return elements.find((element): element is RuleEditorNode => isNode(element) && element.id === nodeId);
};

/** Return all nodes with one of the given IDs. */
const nodesById = (elements: RuleEditorElement[], nodeIds: string[]): RuleEditorNode[] => {
    const nodeIdSet = new Set(nodeIds);
    return elements.filter((element): element is RuleEditorNode => isNode(element) && nodeIdSet.has(element.id));
};

const edgeById = (elements: RuleEditorElement[], edgeId: string): Edge | undefined => {
    return elements.find((element): element is Edge => isEdge(element) && element.id === edgeId);
};

/** Returns all nodes. */
const elementNodes = (elements: RuleEditorElement[]): RuleEditorNode[] => {
    return elements.filter(isNode);
};

/** Returns all edges. */
const elementEdges = (elements: RuleEditorElement[]): Edge[] => {
    return elements.filter(isEdge);
};

// Layouts the nodes and returns a map with the new coordinates for the nodes
const layoutGraph = (elements: RuleEditorElement[], zoomFactor: number, canvasId: string): Map<string, XYPosition> => {
    const g = new dagre.graphlib.Graph();
    // Init defaults
    g.setGraph({});
    g.setDefaultEdgeLabel(function () {
        return {};
    });
    g.graph().rankDir = "LR";
    g.graph().nodesep = 80;
    g.graph().ranksep = 120;
    const nodes = elementNodes(elements);
    const edges = elementEdges(elements);
    // Sort edges to maintain input order of edges
    edges.sort((a, b) => {
        const aHandle = Number.parseInt(a.targetHandle ?? "-1");
        const bHandle = Number.parseInt(b.targetHandle ?? "-1");
        const smaller = a.target === b.target ? aHandle < bHandle : a.target < b.target;
        return smaller ? -1 : 1;
    });
    const sizes = nodeSizes(zoomFactor, canvasId);
    const addNode = (node: RuleEditorNode) => {
        const defaultHeight = (): number => {
            const parameterCount = Object.values(
                node.data.businessData.originalRuleOperatorNode?.parameters ?? {},
            ).length;
            return 100 + parameterCount * 75;
        };
        g.setNode(node.id, {
            label: node.id,
            height: sizes.get(node.id)?.height ?? defaultHeight(),
            width: sizes.get(node.id)?.width ?? 250,
        });
    };
    // Add all nodes to the dagre graph
    nodes.forEach((node) => addNode(node));
    // Add edges to the dagre graph
    edges.forEach((edge, idx) => {
        g.setEdge(edge.source, edge.target);
    });
    dagre.layout(g);
    const nodeMap = new Map<string, XYPosition>();
    g.nodes().forEach((nodeId) => {
        const node = g.node(nodeId);
        // dagre computes the position to be the vertical center of the node, react-flow uses the upper-left point, so we need to translate
        nodeMap.set(nodeId, { x: node?.x, y: node?.y - (sizes.get(nodeId)?.height ?? 0) / 2 });
    });
    return nodeMap;
};

type Size = { width: number; height: number };

const reactFlowNodeClass = "react-flow__node";
const reactFlowNodeId = "data-id";

/** Get the actual sizes of the nodes in the DOM corrected by the zoom-factor. */
const nodeSizes = (zoomFactor: number, canvasId: string): Map<string, Size> => {
    const canvas = document.getElementById(canvasId);
    const htmlNodes = canvas ? canvas.getElementsByClassName(reactFlowNodeClass) : [];
    const sizes = new Map<string, Size>();
    for (let i = 0; i < htmlNodes.length; i++) {
        const node = htmlNodes[i];
        if (node && node.getAttribute(reactFlowNodeId)) {
            const nodeId = node.getAttribute(reactFlowNodeId);
            const { width, height } = node.getBoundingClientRect();
            sizes.set(nodeId!!, { width: width / zoomFactor, height: height / zoomFactor });
        }
    }
    return sizes;
};

interface FindEdgeParameters {
    elements: RuleEditorElement[];
    source?: string;
    target?: string;
    targetHandle?: string;
}
/** Finds all edges matching the given parameters. */
const findEdges = ({ elements, source, target, targetHandle }: FindEdgeParameters): Edge[] => {
    const matchingEdges = elements.filter((elem) => {
        if (isEdge(elem)) {
            const edge = asEdge(elem)!!;
            return (
                (!source || edge.source === source) &&
                (!target || edge.target === target) &&
                (!targetHandle || edge.targetHandle === targetHandle)
            );
        } else {
            return false;
        }
    });
    return matchingEdges as Edge[];
};

/** Layouts the nodes of the rule graph.
 *
 * Returns a map of the new node positions. */
const autoLayout = (elements: RuleEditorElement[], zoomFactor: number, canvasId: string): Map<string, XYPosition> => {
    const nodes = elementNodes(elements);
    const center = graphCenter(nodes.filter((n) => n.position).map((n) => n.position));
    const newPositions = layoutGraph(elements, zoomFactor, canvasId);
    // Adapt positions so the graph is not rendered somewhere else, keep the original center
    const newCenter = graphCenter([...newPositions.values()]);
    if (center.x !== newCenter.x || center.y !== newCenter.y) {
        const xOffset = newCenter.x - center.x;
        const yOffset = newCenter.y - center.y;
        [...newPositions.keys()].forEach((nodeId) => {
            const nodePosition = newPositions.get(nodeId)!!;
            newPositions.set(nodeId, { x: nodePosition.x - xOffset, y: nodePosition.y - yOffset });
        });
    }
    return newPositions;
};

/** Returns the weighted center of the nodes.
 */
const graphCenter = (nodePositions: XYPosition[]): XYPosition => {
    if (nodePositions.length === 0) {
        return { x: 0, y: 0 };
    }
    let xSum = 0;
    let ySum = 0;
    nodePositions.forEach((pos) => {
        xSum += pos.x;
        ySum += pos.y;
    });
    return {
        x: Math.floor(xSum / nodePositions.length),
        y: Math.floor(ySum / nodePositions.length),
    };
};

/** Removes trailing undefined inputs from the array inline. */
const adaptInputArray = (inputArray: (string | undefined)[]) => {
    if (inputArray.length > 0 && inputArray[inputArray.length - 1] == null) {
        // Need to adapt array
        let idx = inputArray.length - 1;
        while (idx > 0 && inputArray[idx - 1] == null) {
            idx -= 1;
        }
        inputArray.splice(idx, inputArray.length - idx);
    }
};

export function ruleEditorModelUtilsFactory() {
    const { createNewOperatorNode, initNodeBaseIds, freshNodeId } = initNodeBaseIdsFactory();
    return {
        adaptInputArray,
        asEdge,
        asNode,
        autoLayout,
        createEdge: createEdgeFactory(),
        createInputHandle,
        createInputHandles,
        createNewOperatorNode,
        createOperatorNode,
        edgeById,
        elementNodes,
        elementEdges,
        findEdges,
        initNodeBaseIds,
        inputHandles,
        outputHandles,
        nonInputHandles,
        isNode,
        isEdge,
        freshNodeId,
        nodeById,
        nodesById,
    };
}

const defaultUtils = ruleEditorModelUtilsFactory();

export default defaultUtils;
