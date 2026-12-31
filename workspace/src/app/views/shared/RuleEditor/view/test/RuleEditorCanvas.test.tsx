import type { HandleInsertionDrop, HandleInsertionRequest, ReactFlowExtendedPropsV12 } from "@eccenca/gui-elements";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import React from "react";
import { Connection, Edge, FinalConnectionState, HandleType, ReactFlowProvider } from "@xyflow/react";
import { renderWrapper } from "../../../../../../../test/integration/TestHelper";
import { RuleEditorModelContext, ruleEditorModelContextDefaultValue } from "../../contexts/RuleEditorModelContext";
import { RuleEditorCanvas } from "../RuleEditorCanvas";

const mockRenderFlow = jest.fn<void, [ReactFlowExtendedPropsV12]>();
const mockInsertion: {
    drop?: HandleInsertionDrop;
    getInsertPositions: (request: HandleInsertionRequest) => number[];
} = { getInsertPositions: () => [] };

jest.mock("@eccenca/gui-elements", () => {
    const { createElement, forwardRef } = jest.requireActual<typeof React>("react");
    const edge = { id: "edge", source: "source", target: "target" };
    return {
        ...jest.requireActual("@eccenca/gui-elements"),
        ReactFlowExtended: forwardRef<HTMLDivElement, ReactFlowExtendedPropsV12>((props, _ref) => {
            mockRenderFlow(props);
            return createElement(
                "button",
                {
                    onClick: (event: React.MouseEvent) => props.onEdgeClick?.(event, edge),
                    onContextMenu: (event: React.MouseEvent) => props.onEdgeContextMenu?.(event, edge),
                },
                "Edge",
            );
        }),
        useHandleInsertion: ({ getInsertPositions }: Pick<typeof mockInsertion, "getInsertPositions">) => {
            mockInsertion.getInsertPositions = getInsertPositions;
            return { store: undefined, getInsertionDrop: () => mockInsertion.drop };
        },
    };
});

describe("Rule editor edge menu", () => {
    const menuButton = () => document.querySelector('[data-test-id="edge-menu-remove-btn"]');

    beforeEach(() => {
        renderWrapper(
            <ReactFlowProvider>
                <RuleEditorCanvas />
            </ReactFlowProvider>,
        );
    });

    it("keeps the menu closed when Alt/Option-clicking an edge", () => {
        fireEvent.click(screen.getByRole("button", { name: "Edge" }), { altKey: true });

        expect(menuButton()).toBeNull();
    });

    it.each(["click", "contextMenu"] as const)("opens the menu on %s", async (gesture) => {
        await act(async () => {
            fireEvent[gesture](screen.getByRole("button", { name: "Edge" }));
        });

        await waitFor(() => expect(menuButton()).not.toBeNull());
    });
});

describe("Rule editor input insertion", () => {
    const movedEdge: Edge = { id: "edge", source: "source", target: "target", targetHandle: "0" };
    const connection: Connection = { source: "source", sourceHandle: null, target: "target", targetHandle: "1" };
    const event = new MouseEvent("mouseup");
    const gestures: [string, Edge | undefined][] = [
        ["a new", undefined],
        ["a moved", movedEdge],
    ];

    const setup = (readOnly = false) => {
        const actions = {
            ...ruleEditorModelContextDefaultValue.executeModelEditOperation,
            startChangeTransaction: jest.fn(),
            addEdge: jest.fn(),
            reconnectEdge: jest.fn(),
            deleteSelection: jest.fn(),
            insertEdge: jest.fn(),
        };
        const insertPositions = jest.fn(() => [0, 1]);
        renderWrapper(
            <ReactFlowProvider>
                <RuleEditorModelContext.Provider
                    value={{
                        ...ruleEditorModelContextDefaultValue,
                        readOnly,
                        insertPositions,
                        executeModelEditOperation: actions,
                    }}
                >
                    <RuleEditorCanvas />
                </RuleEditorModelContext.Provider>
            </ReactFlowProvider>,
        );
        const [canvas] = mockRenderFlow.mock.lastCall!;
        const start = (edge?: Edge) => {
            if (edge) canvas.onReconnectStart?.({} as React.MouseEvent, edge, "source" as HandleType);
            canvas.onConnectStart?.(event, { nodeId: "source", handleId: null, handleType: "source" });
        };
        /** Calls the callbacks in the same order as React Flow. */
        const release = (edge?: Edge) => {
            const state = { isValid: true } as FinalConnectionState;
            if (edge) canvas.onReconnect?.(edge, connection);
            else canvas.onConnect?.(connection);
            canvas.onConnectEnd?.(event, state);
            if (edge) canvas.onReconnectEnd?.(event, edge, "source" as HandleType, state);
        };
        const changes = () =>
            [actions.addEdge, actions.reconnectEdge, actions.deleteSelection].flatMap(({ mock }) => mock.calls);
        return { actions, insertPositions, start, release, changes };
    };
    const requestPositions = () =>
        mockInsertion.getInsertPositions({ nodeId: "target", handleId: "1", fromNodeId: "source" });

    afterEach(() => {
        mockInsertion.drop = undefined;
    });

    it.each(gestures)("inserts %s connection once and ignores the reported port", (_, edge) => {
        const { actions, insertPositions, start, release, changes } = setup();
        start(edge);
        expect(requestPositions()).toEqual([0, 1]);
        expect(insertPositions).toHaveBeenLastCalledWith("source", "target", edge);

        mockInsertion.drop = { type: "insert", nodeId: "target", position: 1 };
        release(edge);
        expect(actions.startChangeTransaction).toHaveBeenCalledTimes(1);
        expect(actions.insertEdge.mock.calls).toEqual([["source", "target", 1, edge]]);
        expect(changes()).toEqual([]);

        // The next connection is not a moved one anymore
        start();
        requestPositions();
        expect(insertPositions).toHaveBeenLastCalledWith("source", "target", undefined);
    });

    it.each(gestures)("changes nothing if %s connection is released right after leaving a position", (_, edge) => {
        const { actions, start, release, changes } = setup();
        start(edge);
        mockInsertion.drop = { type: "cancelled", nodeId: "target" };
        release(edge);

        expect(actions.startChangeTransaction).not.toHaveBeenCalled();
        expect(actions.insertEdge).not.toHaveBeenCalled();
        expect(changes()).toEqual([]);
    });

    it.each(gestures)("still connects %s connection to a port", (_, edge) => {
        const { actions, start, release, changes } = setup();
        start(edge);
        release(edge);

        expect(actions.insertEdge).not.toHaveBeenCalled();
        expect(changes()).toHaveLength(1);
    });

    it("offers no positions if editing is disabled", () => {
        setup(true);
        expect(requestPositions()).toEqual([]);
    });
});
