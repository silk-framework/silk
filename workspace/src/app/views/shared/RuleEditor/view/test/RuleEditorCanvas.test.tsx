import type { ReactFlowExtendedPropsV12 } from "@eccenca/gui-elements";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import React from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { renderWrapper } from "../../../../../../../test/integration/TestHelper";
import { RuleEditorCanvas } from "../RuleEditorCanvas";

jest.mock("@eccenca/gui-elements", () => {
    const { createElement, forwardRef } = jest.requireActual<typeof React>("react");
    const edge = { id: "edge", source: "source", target: "target" };
    return {
        ...jest.requireActual("@eccenca/gui-elements"),
        ReactFlowExtended: forwardRef<HTMLDivElement, ReactFlowExtendedPropsV12>(
            ({ onEdgeClick, onEdgeContextMenu }, _ref) =>
                createElement(
                    "button",
                    {
                        onClick: (event: React.MouseEvent) => onEdgeClick?.(event, edge),
                        onContextMenu: (event: React.MouseEvent) => onEdgeContextMenu?.(event, edge),
                    },
                    "Edge",
                ),
        ),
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
