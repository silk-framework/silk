import { Edge, Node } from "@xyflow/react";
import { nodeDefaultUtils, StickyNote } from "@eccenca/gui-elements";
import { ReactFlowElement } from "./typing";

/** The elements separated into nodes and edges as its usual starting from react-flow-renderer v10.x */
interface ReactFlowElements<T extends Record<string, unknown>> {
    nodes: Node<T>[];
    edges: Edge[];
}

const isNode = (element: ReactFlowElement & { source?: string }): boolean => !element.source;

/** Remove elements from another set of elements. All edges of removed nodes are also removed. */
const removeElements = <T extends Record<string, unknown>>(
    elementsToRemove: ReactFlowElement[],
    elements: ReactFlowElements<T>,
): ReactFlowElements<T> => {
    const newElements = { ...elements };
    const nodesToRemove = new Set<string>();
    const edgesToRemove = new Set<string>();
    elementsToRemove.forEach((elem) => {
        if (isNode(elem)) {
            nodesToRemove.add(elem.id);
        } else {
            edgesToRemove.add(elem.id);
        }
    });
    if (nodesToRemove.size) {
        newElements.nodes = elements.nodes.filter((node) => !nodesToRemove.has(node.id));
    }
    if (edgesToRemove.size || nodesToRemove.size) {
        newElements.edges = elements.edges.filter(
            (edge) => !edgesToRemove.has(edge.id) && !nodesToRemove.has(edge.source) && !nodesToRemove.has(edge.target),
        );
    }
    return newElements;
};

/** Remove a list of edges from another list of edges. */
const removeEdges = (edgesToRemove: Edge[], edges: Edge[]): Edge[] => {
    const edgesToRemoveSet = new Set<string>();
    edgesToRemove.forEach((edge) => edgesToRemoveSet.add(edge.id));
    if (edgesToRemoveSet.size) {
        return edges.filter((edge) => !edgesToRemoveSet.has(edge.id));
    } else {
        return [...edges];
    }
};

/** The sticky note of a node as it is saved. The backend accepts integer positions and sizes only. */
const stickyNoteOfNode = (node: Parameters<typeof nodeDefaultUtils.transformNodeToStickyNode>[0]): StickyNote => {
    const stickyNote = nodeDefaultUtils.transformNodeToStickyNode(node);
    const { x, y, width, height } = stickyNote.position;
    return {
        ...stickyNote,
        position: {
            x: Math.round(x),
            y: Math.round(y),
            width: width == null ? undefined : Math.round(width),
            height: height == null ? undefined : Math.round(height),
        },
    };
};

const utils = {
    isNode,
    removeElements,
    removeEdges,
    stickyNoteOfNode,
};

export default utils;
