import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import HierarchicalMapping from "../../src/app/views/pages/MappingEditor/HierarchicalMapping/HierarchicalMapping";

jest.mock("../../src/app/views/pages/MappingEditor/HierarchicalMapping/HierarchicalMapping.requests", () => ({
    requestValueTypes: () => Promise.resolve({ data: [] }),
}));
jest.mock("../../src/app/views/pages/MappingEditor/HierarchicalMapping/components/MessageHandler", () => () => null);

// Click order as in MappingsTreeLegacy: update the URL, then select the rule.
jest.mock("../../src/app/views/pages/MappingEditor/HierarchicalMapping/containers/MappingsTreeLegacy", () => {
    const { createElement, useEffect } = jest.requireActual("react");
    const { useLocation, useNavigate } = jest.requireActual("react-router");
    return function MappingsTreeDouble({ currentRuleId, handleRuleNavigation }) {
        const navigate = useNavigate();
        const { search } = useLocation();
        useEffect(() => {
            const ruleId = new URLSearchParams(search).get("ruleId");
            if (ruleId) {
                void Promise.resolve().then(() => handleRuleNavigation({ newRuleId: ruleId, containerRuleId: ruleId }));
            }
        }, []);
        const openInTree = (ruleId) => () => {
            void navigate({ search: `?${new URLSearchParams({ ruleId })}` }, { replace: true });
            handleRuleNavigation({ newRuleId: ruleId, parentId: undefined, containerRuleId: ruleId });
        };
        return createElement(
            "div",
            null,
            createElement("output", { "data-testid": "current-rule" }, currentRuleId ?? "none"),
            createElement("button", { onClick: openInTree("objectA") }, "tree objectA"),
            createElement("button", { onClick: openInTree("objectB") }, "tree objectB"),
        );
    };
});

// Click order as in MappingRule.handleNavigate: select the rule, then update the URL.
jest.mock("../../src/app/views/pages/MappingEditor/HierarchicalMapping/containers/MappingsWorkview", () => {
    const { createElement } = jest.requireActual("react");
    const { useNavigate } = jest.requireActual("react-router");
    return function MappingsWorkviewDouble({ currentRuleId, onRuleIdChange }) {
        const navigate = useNavigate();
        return createElement(
            "button",
            {
                onClick: () => {
                    onRuleIdChange({ newRuleId: "objectA", parentId: currentRuleId });
                    void navigate({ search: `?${new URLSearchParams({ ruleId: "objectA" })}` }, { replace: true });
                },
            },
            "navigate to objectA",
        );
    };
});

const taskPath = "/workbench/projects/project/transform/transform";

const renderEditor = (initialEntry = taskPath) => {
    const router = createMemoryRouter(
        [
            {
                path: taskPath,
                element: <HierarchicalMapping project="project" transformTask="transform" viewActions={{}} />,
            },
        ],
        { initialEntries: [initialEntry] },
    );
    render(<RouterProvider router={router} />);
    return router;
};

const expectSelected = async (router, ruleId, search) => {
    await waitFor(() => expect(screen.getByTestId("current-rule")).toHaveTextContent(ruleId));
    await waitFor(() => expect(router.state.location.search).toBe(search));
    // Let any follow-up update settle before checking that the selection held.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(screen.getByTestId("current-rule")).toHaveTextContent(ruleId);
    expect(router.state.location.search).toBe(search);
};

describe("HierarchicalMapping rule navigation", () => {
    it("selects the root rule when opened without a rule in the URL", async () => {
        const router = renderEditor();
        await expectSelected(router, "root", "");
    });

    it("keeps a rule opened from the tree while on the root rule", async () => {
        const router = renderEditor();
        await expectSelected(router, "root", "");
        fireEvent.click(screen.getByText("tree objectA"));
        await expectSelected(router, "objectA", "?ruleId=objectA");
    });

    it("keeps a rule opened by its navigate button while on the root rule", async () => {
        const router = renderEditor();
        await expectSelected(router, "root", "");
        fireEvent.click(screen.getByText("navigate to objectA"));
        await expectSelected(router, "objectA", "?ruleId=objectA");
    });

    it("moves from one child rule to another", async () => {
        const router = renderEditor(`${taskPath}?ruleId=objectA`);
        await expectSelected(router, "objectA", "?ruleId=objectA");
        fireEvent.click(screen.getByText("tree objectB"));
        await expectSelected(router, "objectB", "?ruleId=objectB");
    });

    it("returns to the root rule when the URL loses the rule, as after a click on the task breadcrumb", async () => {
        const router = renderEditor(`${taskPath}?ruleId=objectA`);
        await expectSelected(router, "objectA", "?ruleId=objectA");
        await act(() => router.navigate(taskPath));
        await expectSelected(router, "root", "");
    });

    it("opens the rule named in the URL", async () => {
        const router = renderEditor(`${taskPath}?ruleId=objectB`);
        await expectSelected(router, "objectB", "?ruleId=objectB");
    });
});
