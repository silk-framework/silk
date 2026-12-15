import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import MappingEditorModal from "./MappingEditorModal";
import { UnsavedChangesProvider } from "../../../../UnsavedChanges";
import { RuleEditorToolbar } from "../../../shared/RuleEditor/view/RuleEditorToolbar";
import {
    RuleEditorModelContext,
    ruleEditorModelContextDefaultValue,
} from "../../../shared/RuleEditor/contexts/RuleEditorModelContext";
import {
    RuleEditorContext,
    ruleEditorContextDefaultValue,
} from "../../../shared/RuleEditor/contexts/RuleEditorContext";
import { IViewActions } from "../../../plugins/PluginRegistry";

jest.mock("react-i18next", () => ({
    ...jest.requireActual("react-i18next"),
    useTranslation: () => [(key: string) => key],
}));

jest.mock("../../../shared/RuleEditor/view/RuleEditorNotifications", () => ({
    RuleEditorNotifications: () => null,
}));

let mockUnsavedChanges = false;

const MockRuleEditor = ({ viewActions }: { viewActions?: IViewActions }) => (
    <RuleEditorContext.Provider value={{ ...ruleEditorContextDefaultValue, viewActions }}>
        <RuleEditorModelContext.Provider
            value={{ ...ruleEditorModelContextDefaultValue, unsavedChanges: mockUnsavedChanges }}
        >
            <RuleEditorToolbar />
        </RuleEditorModelContext.Provider>
    </RuleEditorContext.Provider>
);

jest.mock("../../../taskViews/transform/TransformRuleEditor", () => ({
    TransformRuleEditor: (props: { viewActions?: IViewActions }) => MockRuleEditor(props),
}));

const renderModal = (onClose = jest.fn()) => {
    const router = createMemoryRouter(
        [
            {
                path: "*",
                element: (
                    <UnsavedChangesProvider>
                        <MappingEditorModal
                            projectId="project"
                            transformTaskId="transform"
                            containerRuleId="root"
                            ruleDefinition={{ ruleId: "rule", alternativeSave: undefined }}
                            isOpen
                            onClose={onClose}
                        />
                    </UnsavedChangesProvider>
                ),
            },
        ],
        { initialEntries: ["/workbench/projects/project/transform/transform"] },
    );
    render(<RouterProvider router={router} />);
    return { router, onClose };
};

const byTestId = (testId: string) => document.querySelector(`[data-test-id="${testId}"]`);
const discardConfirmation = () => byTestId("project-tab-prompt-modal");
const clickClose = () => fireEvent.click(byTestId("transform-mapping-editor-close-btn")!);

describe("MappingEditorModal", () => {
    afterEach(() => {
        mockUnsavedChanges = false;
    });

    it("keeps the page from being left while the rule editor has unsaved changes", async () => {
        mockUnsavedChanges = true;
        const { router } = renderModal();

        await act(() => router.navigate("/workbench"));

        expect(router.state.location.pathname).toBe("/workbench/projects/project/transform/transform");
        expect(discardConfirmation()).toBeInTheDocument();
    });

    it("warns before the browser tab is closed while the rule editor has unsaved changes", () => {
        mockUnsavedChanges = true;
        renderModal();

        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
    });

    it("closes only after the user agreed to discard unsaved changes", async () => {
        mockUnsavedChanges = true;
        const { onClose } = renderModal();

        clickClose();
        expect(onClose).not.toHaveBeenCalled();
        fireEvent.click(await screen.findByRole("button", { name: "common.action.cancel" }));
        expect(onClose).not.toHaveBeenCalled();

        clickClose();
        fireEvent.click(await screen.findByRole("button", { name: "common.action.proceed" }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes right away without unsaved changes", () => {
        const { onClose } = renderModal();

        clickClose();

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(discardConfirmation()).not.toBeInTheDocument();
    });
});
