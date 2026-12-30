import {
    Background,
    BackgroundVariant,
    Connection,
    ConnectionLineType,
    Controls,
    Edge,
    EdgeChange,
    FinalConnectionState,
    HandleType,
    Node,
    NodeChange,
    OnConnectStartParams,
    useUpdateNodeInternals,
    XYPosition,
} from "@xyflow/react";
import React, { MouseEvent as ReactMouseEvent } from "react";
import {
    GridColumn,
    HandleDefaultProps,
    HandleInsertionContext,
    HandleInsertionRequest,
    MiniMap,
    ReactFlowExtended,
    ReactFlowHotkeyContext,
    ReactFlowVersions,
    useHandleInsertion,
} from "@eccenca/gui-elements";
import { SelectionMenu } from "./ruleNode/SelectionMenu";
import { RuleEditorModelContext } from "../contexts/RuleEditorModelContext";
import { RuleEditorContext } from "../contexts/RuleEditorContext";
import { EdgeMenu } from "./ruleEdge/EdgeMenu";
import { ruleEditorModelUtilsFactory, SOURCE_HANDLE_TYPE, TARGET_HANDLE_TYPE } from "../model/RuleEditorModel.utils";
import { RuleEditorNode } from "../model/RuleEditorModel.typings";
import useHotKey from "../../HotKeyHandler/HotKeyHandler";
import { RuleEditorUiContext } from "../contexts/RuleEditorUiContext";
import { useSelector } from "react-redux";
import { commonSel } from "@ducks/common";
import { RuleEditorSidebarDragPayload, RuleEditorSidebarOperatorDragPayload } from "../RuleEditor.typings";

//snap grid
const snapGrid: [number, number] = [15, 15];

const modelUtils = ruleEditorModelUtilsFactory();

interface NodePreview {
    measured?: Node["measured"];
    position?: XYPosition;
}

interface ConnectionGesture {
    start?: OnConnectStartParams;
    reconnectingEdge?: Edge;
    hoveredNode?: RuleEditorNode;
}

const isEditableTarget = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));

const releaseTarget = (event: MouseEvent | TouchEvent): Element | null => {
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    return point ? document.elementFromPoint(point.clientX, point.clientY) : null;
};

const parseSidebarDragPayload = (data: string): RuleEditorSidebarDragPayload | undefined => {
    let payload: unknown;
    try {
        payload = JSON.parse(data);
    } catch {
        return;
    }
    if (!payload || typeof payload !== "object") {
        return;
    }
    if ("type" in payload && payload.type === "createInputPort") {
        return { type: "createInputPort" };
    }
    if (
        ("type" in payload && payload.type !== "operator") ||
        !("pluginType" in payload && typeof payload.pluginType === "string" && payload.pluginType) ||
        !("pluginId" in payload && typeof payload.pluginId === "string" && payload.pluginId)
    ) {
        return;
    }
    const { parameterValues, nodeMetaDataOverwrites } = payload as Pick<
        RuleEditorSidebarOperatorDragPayload,
        "parameterValues" | "nodeMetaDataOverwrites"
    >;
    return {
        type: "operator",
        pluginId: payload.pluginId,
        pluginType: payload.pluginType,
        parameterValues,
        nodeMetaDataOverwrites,
    };
};

/** The shared controlled canvas for editing rules. */
export const RuleEditorCanvas = () => {
    const modelContext = React.useContext(RuleEditorModelContext);
    const ruleEditorContext = React.useContext(RuleEditorContext);
    const ruleEditorUiContext = React.useContext(RuleEditorUiContext);
    const [contextMenu, setContextMenu] = React.useState<React.JSX.Element | null>(null);
    const [previews, setPreviews] = React.useState<{ generation: number; nodes: Map<string, NodePreview> }>();
    const dragSession = React.useRef<{ generation: number }>();
    const connectionGesture = React.useRef<ConnectionGesture>({});
    const previousHandles = React.useRef(new Map<string, HandleDefaultProps[] | undefined>());
    const updateNodeInternals = useUpdateNodeInternals();
    const { isOpen } = useSelector(commonSel.artefactModalSelector);
    const { hotKeysDisabled } = React.useContext(ReactFlowHotkeyContext);
    const editingDisabled =
        ruleEditorUiContext.readOnly || modelContext.readOnly || modelContext.initializing || modelContext.saving;
    const disableHotkeys = hotKeysDisabled || isOpen || ruleEditorUiContext.modalShown || editingDisabled;

    const { node: selectedNodeIds, edge: selectedEdgeIds } = modelContext.selection;
    const nodes = React.useMemo(
        () =>
            modelContext.nodes.map((node) => {
                const preview =
                    previews?.generation === modelContext.initializationGeneration
                        ? previews.nodes.get(node.id)
                        : undefined;
                return {
                    ...node,
                    measured: preview?.measured ?? node.measured,
                    position: preview?.position ?? node.position,
                    dragging: !!preview?.position,
                    selected: selectedNodeIds.has(node.id),
                };
            }),
        [modelContext.initializationGeneration, modelContext.nodes, previews, selectedNodeIds],
    );
    const edges = React.useMemo(
        () => modelContext.edges.map((edge) => ({ ...edge, selected: selectedEdgeIds.has(edge.id) })),
        [modelContext.edges, selectedEdgeIds],
    );

    React.useLayoutEffect(() => {
        const refreshIds = modelContext.nodes
            .filter(
                ({ id, data }) => previousHandles.current.has(id) && previousHandles.current.get(id) !== data.handles,
            )
            .map(({ id }) => id);
        previousHandles.current = new Map(modelContext.nodes.map(({ id, data }) => [id, data.handles]));
        if (refreshIds.length) {
            updateNodeInternals(refreshIds);
        }
    }, [modelContext.nodes, updateNodeInternals]);

    const activeDrag = () => {
        const session = dragSession.current;
        return session?.generation === modelContext.initializationGeneration ? session : undefined;
    };

    const onNodesChange = (changes: NodeChange[]) => {
        modelContext.applySelectionChanges(
            changes.filter((change) => change.type === "select"),
            "node",
        );
        const session = activeDrag();
        const previewChanges = changes.filter(
            (change) =>
                change.type === "dimensions" ||
                change.type === "remove" ||
                (change.type === "position" && (session || change.dragging)),
        );
        if (previewChanges.length) {
            const generation = modelContext.initializationGeneration;
            setPreviews((previous) => {
                const next = new Map(previous?.generation === generation ? previous.nodes : undefined);
                previewChanges.forEach((change) => {
                    if (change.type === "dimensions") {
                        next.set(change.id, { ...next.get(change.id), measured: change.dimensions });
                    } else if (change.type === "position") {
                        next.set(change.id, {
                            ...next.get(change.id),
                            position: change.dragging ? change.position : undefined,
                        });
                    } else if (change.type === "remove") {
                        next.delete(change.id);
                    }
                });
                return { generation, nodes: next };
            });
        }
        if (session && changes.some((change) => change.type === "position" && change.dragging === false)) {
            // React Flow emits this batch even on abort, when it skips the synchronous drag-stop callback.
            queueMicrotask(() => {
                if (dragSession.current === session) {
                    dragSession.current = undefined;
                }
            });
        }
        const keyboardPositions = new Map<string, XYPosition>();
        changes.forEach((change) => {
            if (change.type === "position" && !session && !change.dragging && change.position) {
                keyboardPositions.set(change.id, change.position);
            }
        });
        if (!disableHotkeys && keyboardPositions.size) {
            modelContext.executeModelEditOperation.moveNodePositions(keyboardPositions);
        }
    };

    const onEdgesChange = (changes: EdgeChange[]) => {
        modelContext.applySelectionChanges(
            changes.filter((change) => change.type === "select"),
            "edge",
        );
    };

    const onNodeDragStop = (_event: MouseEvent | TouchEvent, _node: Node, movedNodes: Node[]) => {
        const session = activeDrag();
        dragSession.current = undefined;
        if (!editingDisabled && session) {
            modelContext.executeModelEditOperation.moveNodePositions(
                new Map(movedNodes.map(({ id, position }) => [id, position])),
            );
        }
    };

    /** Clones the given nodes with a small offset. */
    const cloneNodes = (nodeIds: string[]) => {
        modelContext.executeModelEditOperation.startChangeTransaction();
        modelContext.executeModelEditOperation.copyAndPasteNodes(nodeIds);
    };
    useHotKey({
        hotkey: "mod+d",
        handler: (e) => {
            e.preventDefault && e.preventDefault();
            const nodeIds = [...selectedNodeIds];
            if (nodeIds.length > 0) {
                cloneNodes(nodeIds);
            }
        },
        enabled: !disableHotkeys,
    });

    const canConnect = (connection: Connection | Edge) => {
        const { source, target, targetHandle } = connection;
        return (
            !!targetHandle &&
            modelContext.isValidEdge(source, target, targetHandle, connectionGesture.current.reconnectingEdge)
        );
    };

    const getInsertPositions = ({ nodeId, fromNodeId }: HandleInsertionRequest) =>
        editingDisabled
            ? []
            : modelContext.insertPositions(fromNodeId, nodeId, connectionGesture.current.reconnectingEdge);
    // A drop on an insert position is only handled in onConnectEnd, all other callbacks must ignore it
    const { store: handleInsertionStore, getInsertionDrop } = useHandleInsertion({ getInsertPositions });

    const onConnectStart = (_event: MouseEvent | TouchEvent, start: OnConnectStartParams) => {
        connectionGesture.current.start = start;
    };

    const onConnect = (connection: Connection) => {
        if (getInsertionDrop()) {
            return;
        }
        if (!editingDisabled && connection.targetHandle && canConnect(connection)) {
            modelContext.executeModelEditOperation.startChangeTransaction();
            modelContext.executeModelEditOperation.addEdge(
                connection.source,
                connection.target,
                connection.targetHandle,
            );
        }
    };

    const onReconnect = (edge: Edge, connection: Connection) => {
        if (getInsertionDrop()) {
            return;
        }
        if (!editingDisabled && connection.targetHandle && canConnect(connection)) {
            modelContext.executeModelEditOperation.startChangeTransaction();
            modelContext.executeModelEditOperation.reconnectEdge(
                edge,
                connection.source,
                connection.target,
                connection.targetHandle,
            );
        }
    };

    const dropOnNodeBody = (event: MouseEvent | TouchEvent, connection: FinalConnectionState): string | undefined => {
        const target = releaseTarget(event);
        if (connection.toHandle || target?.closest(".react-flow__handle")) {
            return undefined;
        }
        return target?.closest<HTMLElement>(".react-flow__node")?.dataset.id;
    };

    const finishConnection = () => {
        if (connectionGesture.current.hoveredNode) {
            disableNodeInputValidation(connectionGesture.current.hoveredNode);
        }
        connectionGesture.current = {};
    };

    const onConnectEnd = (event: MouseEvent | TouchEvent, connection: FinalConnectionState) => {
        const { start, reconnectingEdge } = connectionGesture.current;
        const insertionDrop = getInsertionDrop();
        if (insertionDrop) {
            if (!editingDisabled && insertionDrop.type === "insert" && start?.nodeId) {
                modelContext.executeModelEditOperation.startChangeTransaction();
                modelContext.executeModelEditOperation.insertEdge(
                    start.nodeId,
                    insertionDrop.nodeId,
                    insertionDrop.position,
                    reconnectingEdge,
                );
            }
            // Also prevents that onReconnectEnd changes the moved edge
            finishConnection();
            return;
        }
        if (reconnectingEdge) {
            // v12 also emits onConnectEnd for reconnections.
            return;
        }
        const target = !connection.isValid && dropOnNodeBody(event, connection);
        if (
            !editingDisabled &&
            start?.handleType === SOURCE_HANDLE_TYPE &&
            start.nodeId &&
            target &&
            target !== start.nodeId
        ) {
            modelContext.executeModelEditOperation.startChangeTransaction();
            modelContext.executeModelEditOperation.addEdge(start.nodeId, target, undefined);
        }
        finishConnection();
    };

    const onReconnectEnd = (
        event: MouseEvent | TouchEvent,
        edge: Edge,
        _handleType: HandleType,
        connection: FinalConnectionState,
    ) => {
        const { start } = connectionGesture.current;
        if (!editingDisabled && !connection.isValid) {
            const target = dropOnNodeBody(event, connection);
            if (target && start?.handleType === SOURCE_HANDLE_TYPE && target !== start.nodeId) {
                modelContext.executeModelEditOperation.startChangeTransaction();
                modelContext.executeModelEditOperation.reconnectEdge(edge, edge.source, target);
            } else if (
                start &&
                (event.type === "mouseup" || event.type === "touchend") &&
                !connection.toHandle &&
                releaseTarget(event)?.classList.contains("react-flow__pane")
            ) {
                modelContext.executeModelEditOperation.startChangeTransaction();
                modelContext.executeModelEditOperation.deleteSelection([], [edge.id]);
            }
        }
        finishConnection();
    };

    const iterateInputHandles = (
        ruleEditorNode: RuleEditorNode,
        handleAction: (handle: HandleDefaultProps, handleDom: Element) => void,
    ) => {
        const handles = modelUtils.inputHandles(ruleEditorNode);
        const ruleDomNode = document.querySelector(`#${modelContext.canvasId} div[data-id="${ruleEditorNode.id}"]`);
        ruleDomNode &&
            handles.forEach((handle) => {
                const handleDom = ruleDomNode.querySelector(
                    `div[data-handlepos = "left"][data-handleid="${handle.id}"]`,
                );
                if (handleDom) {
                    handleAction(handle, handleDom);
                }
            });
    };

    // Iterate over the output handles of a node
    const iterateOutputHandles = (
        ruleEditorNode: RuleEditorNode,
        handleAction: (handle: HandleDefaultProps, handleDom: Element) => void,
    ) => {
        const handles = modelUtils.outputHandles(ruleEditorNode);
        const ruleDomNode = document.querySelector(`#${modelContext.canvasId} div[data-id="${ruleEditorNode.id}"]`);
        ruleDomNode &&
            handles.forEach((handle) => {
                const handleDom = ruleDomNode.querySelector(`div[data-handlepos = "right"]`);
                if (handleDom) {
                    handleAction(handle, handleDom);
                }
            });
    };

    // Styled by gui-elements. Not a class, because React Flow resets the classes when the dragged connection enters or leaves a port.
    const CONNECTION_VALIDITY = "data-connection-validity";

    /** Connection validation. */
    const resetEdgeValidation = (element: Element) => {
        element.removeAttribute(CONNECTION_VALIDITY);
    };
    const setValidEdge = (element: Element) => {
        element.setAttribute(CONNECTION_VALIDITY, "valid");
    };
    const setInvalidEdge = (element: Element) => {
        element.setAttribute(CONNECTION_VALIDITY, "invalid");
    };
    // Signal to the user which of the rule editor nodes handles are valid or invalid
    const enableNodeInputValidation = (node: RuleEditorNode) => {
        const { start } = connectionGesture.current;
        if (!start?.nodeId) {
            return;
        }
        if (start.handleType === TARGET_HANDLE_TYPE && start.handleId) {
            iterateInputHandles(node, (_, handle) => setInvalidEdge(handle));
            iterateOutputHandles(node, (_, handle) => {
                const valid = canConnect({
                    source: node.id,
                    sourceHandle: null,
                    target: start.nodeId!,
                    targetHandle: start.handleId!,
                });
                (valid ? setValidEdge : setInvalidEdge)(handle);
            });
        } else if (start.handleType === SOURCE_HANDLE_TYPE) {
            iterateOutputHandles(node, (_, handle) => setInvalidEdge(handle));
            iterateInputHandles(node, (input, handle) => {
                const valid = canConnect({
                    source: start.nodeId!,
                    sourceHandle: null,
                    target: node.id,
                    targetHandle: input.id ?? null,
                });
                (valid ? setValidEdge : setInvalidEdge)(handle);
            });
        }
    };

    const disableNodeInputValidation = (node: RuleEditorNode) => {
        iterateInputHandles(node, (_, handle) => resetEdgeValidation(handle));
        iterateOutputHandles(node, (_, handle) => resetEdgeValidation(handle));
    };

    const onNodeMouseEnter = (_event: ReactMouseEvent, node: Node) => {
        if (connectionGesture.current.start) {
            const ruleNode = modelContext.nodes.find(({ id }) => id === node.id);
            if (ruleNode) {
                enableNodeInputValidation(ruleNode);
                connectionGesture.current.hoveredNode = ruleNode;
            }
        }
    };

    const onNodeMouseLeave = () => {
        const { hoveredNode } = connectionGesture.current;
        if (hoveredNode) {
            disableNodeInputValidation(hoveredNode);
            connectionGesture.current.hoveredNode = undefined;
        }
    };

    const deleteSelection = (nodeIds: string[], edgeIds: string[]) => {
        if (!editingDisabled) {
            modelContext.executeModelEditOperation.startChangeTransaction();
            modelContext.executeModelEditOperation.deleteSelection(nodeIds, edgeIds);
        }
    };

    const canDeleteSelection = async () => !disableHotkeys && !isEditableTarget(document.activeElement);

    /** Edge menu */
    const onEdgeContextMenu = (event: ReactMouseEvent, edge: Edge) => {
        event.preventDefault();
        showEdgeMenu(event, edge.id);
    };

    const showEdgeMenu = (event: ReactMouseEvent, edgeId: string) => {
        if (modelContext.isReadOnly()) {
            return;
        }
        setContextMenu(
            <EdgeMenu
                position={{ x: event.clientX, y: event.clientY }}
                onClose={() => setContextMenu(null)}
                removeEdge={() => {
                    deleteSelection([], [edgeId]);
                }}
            />,
        );
    };

    const onEdgeClick = (event: ReactMouseEvent, edge: Edge) => {
        // Reserve Alt/Option-click for multi-selection.
        if (!event.altKey) {
            showEdgeMenu(event, edge.id);
        }
    };

    /** Selection menu */
    const onSelectionContextMenu = (event: ReactMouseEvent) => {
        if (modelContext.isReadOnly()) {
            return;
        }
        const nodeIds = [...selectedNodeIds];
        event.preventDefault();
        setContextMenu(
            <SelectionMenu
                position={{ x: event.clientX, y: event.clientY }}
                onClose={() => setContextMenu(null)}
                removeSelection={() => {
                    deleteSelection(nodeIds, [...selectedEdgeIds]);
                }}
                cloneSelection={() => {
                    cloneNodes(nodeIds);
                }}
                copySelection={() => {
                    modelContext.executeModelEditOperation.copyNodes(nodeIds);
                }}
            />,
        );
    };

    const onNodeContextMenu = (event: ReactMouseEvent, node: Node) => {
        if (selectedNodeIds.has(node.id)) {
            // Open selection context menu when opening context menu on selected node
            onSelectionContextMenu(event);
        }
    };

    const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
        const appName = e.dataTransfer.getData("application/x-reactflow-app");
        if (appName && appName !== "ruleEditor") {
            return;
        }
        e.preventDefault();
        const instance = modelContext.reactFlowInstance;
        if (editingDisabled || !instance) {
            return;
        }
        const pluginData = e.dataTransfer.getData("application/reactflow");
        if (!pluginData) {
            return;
        }
        const payload = parseSidebarDragPayload(pluginData);
        if (!payload) {
            console.warn("Invalid rule editor sidebar drop payload.");
            return;
        }
        const position = instance.screenToFlowPosition({ x: e.clientX - 20, y: e.clientY - 20 }, { snapToGrid: false });
        if (payload.type === "operator") {
            const { pluginType, pluginId, parameterValues, nodeMetaDataOverwrites } = payload;
            modelContext.executeModelEditOperation.startChangeTransaction();
            modelContext.executeModelEditOperation.addNodeByPlugin(
                pluginType,
                pluginId,
                position,
                parameterValues,
                nodeMetaDataOverwrites,
            );
        } else if (!ruleEditorContext.handleSidebarDropRequest?.(payload, position)) {
            console.warn("Unsupported rule editor sidebar drop request.", payload.type);
        }
    };

    const onDragOver = (event) => {
        event.preventDefault();
    };

    return (
        <GridColumn>
            {modelContext.notification}
            <HandleInsertionContext.Provider value={handleInsertionStore}>
                <ReactFlowExtended
                    id={modelContext.canvasId}
                    data-test-id="ruleEditor-react-flow-canvas"
                    configuration="linking"
                    flowVersion={ReactFlowVersions.V12}
                    ref={ruleEditorUiContext.reactFlowWrapper}
                    nodes={nodes}
                    edges={edges}
                    onNodesChange={onNodesChange}
                    onEdgesChange={onEdgesChange}
                    onInit={modelContext.setReactFlowInstance}
                    onEdgeClick={onEdgeClick}
                    onEdgeContextMenu={onEdgeContextMenu}
                    onBeforeDelete={canDeleteSelection}
                    onDelete={({ nodes, edges }) =>
                        deleteSelection(
                            nodes.map(({ id }) => id),
                            edges.map(({ id }) => id),
                        )
                    }
                    isValidConnection={canConnect}
                    onConnectStart={editingDisabled ? undefined : onConnectStart}
                    onConnect={editingDisabled ? undefined : onConnect}
                    onConnectEnd={onConnectEnd}
                    onReconnectStart={(_event, edge) => {
                        connectionGesture.current.reconnectingEdge = edge;
                    }}
                    onReconnect={editingDisabled ? undefined : onReconnect}
                    onReconnectEnd={onReconnectEnd}
                    onNodeDragStart={() => {
                        dragSession.current = { generation: modelContext.initializationGeneration };
                    }}
                    onNodeDragStop={onNodeDragStop}
                    onKeyDownCapture={(event) => {
                        // React Flow also marks keyboard position changes with dragging=false.
                        if (activeDrag() && event.key.startsWith("Arrow") && !isEditableTarget(event.target)) {
                            event.preventDefault();
                            event.stopPropagation();
                        }
                    }}
                    onNodeMouseEnter={onNodeMouseEnter}
                    onNodeMouseLeave={onNodeMouseLeave}
                    onNodeContextMenu={onNodeContextMenu}
                    onSelectionContextMenu={onSelectionContextMenu}
                    onDrop={onDrop}
                    onDragOver={onDragOver}
                    connectionLineType={ConnectionLineType.Step}
                    snapGrid={snapGrid}
                    snapToGrid
                    zoomOnDoubleClick={false}
                    minZoom={ruleEditorUiContext.zoomRange?.[0]}
                    maxZoom={ruleEditorUiContext.zoomRange?.[1] ?? 1.25}
                    nodesDraggable={!editingDisabled}
                    nodesConnectable={!editingDisabled}
                    edgesReconnectable={!editingDisabled}
                    elementsSelectable={!editingDisabled}
                    nodesFocusable={!editingDisabled}
                    edgesFocusable={!editingDisabled}
                    disableKeyboardA11y={!!disableHotkeys}
                    selectionKeyCode={disableHotkeys ? null : "Shift"}
                    multiSelectionKeyCode={disableHotkeys ? null : "Alt"}
                    deleteKeyCode={disableHotkeys ? null : "Backspace"}
                    connectOnClick={false}
                    autoPanOnConnect
                    autoPanOnNodeDrag
                    proOptions={{ hideAttribution: true }}
                    dropzoneFor={["application/reactflow"]}
                >
                    {!ruleEditorUiContext.hideMinimap && (
                        <MiniMap
                            flowVersion={ReactFlowVersions.V12}
                            enableNavigation
                            onClick={(_event, position) => {
                                const instance = modelContext.reactFlowInstance;
                                if (instance) {
                                    void instance.setCenter(position.x, position.y, { zoom: instance.getZoom() });
                                }
                            }}
                        />
                    )}
                    <Controls
                        showInteractive={!!modelContext.setIsReadOnly}
                        onInteractiveChange={(isInteractive) => modelContext.setIsReadOnly?.(!isInteractive)}
                    />
                    <Background variant={BackgroundVariant.Lines} gap={16} />
                </ReactFlowExtended>
            </HandleInsertionContext.Provider>
            {contextMenu}
        </GridColumn>
    );
};
