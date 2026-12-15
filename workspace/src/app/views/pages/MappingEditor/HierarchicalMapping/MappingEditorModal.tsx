import React from "react";
import { IconButton, SimpleDialog } from "@eccenca/gui-elements";
import { TransformRuleEditor } from "../../../../views/taskViews/transform/TransformRuleEditor";
import { useTranslation } from "react-i18next";
import { UnsavedChangesBoundary, useHasUnsavedChanges, useUnsavedChangesScope } from "../../../../UnsavedChanges";
import { InitialRuleHighlighting, RuleParameterType } from "../../../taskViews/transform/transform.types";

export interface MappingEditorProps {
    /** Project ID the task is in. */
    projectId: string;
    /** The task the rules are being edited of. */
    transformTaskId: string;
    /** The container rule ID, i.e. of either the root or an object rule. */
    containerRuleId: string;
    /** The transform rule that should be edited. This needs to be a value mapping rule. */
    ruleDefinition: RuleParameterType;
    // control whether the modal is open or not
    isOpen: boolean;
    /**
     * utility to close the sticky note modal when cancelled as well as closed also
     */
    onClose: () => void;
    /** Initially highlights the given operator nodes and shows a message explaining why the nodes are highlighted.
     * When the notification is closed the highlighting of the nodes is removed again.  */
    initialHighlighting?: InitialRuleHighlighting;
}

const MappingEditorModal = ({
    ruleDefinition,
    onClose,
    projectId,
    transformTaskId,
    isOpen,
    containerRuleId,
    initialHighlighting,
}: MappingEditorProps) => {
    const unsavedChangesScope = useUnsavedChangesScope();
    const unsavedChanges = useHasUnsavedChanges(unsavedChangesScope);
    const [t] = useTranslation();
    const close = () => unsavedChangesScope.confirmDiscard(onClose);

    return (
        <SimpleDialog
            data-test-id="transform-mapping-editor-modal"
            isOpen={isOpen}
            title="Value formula editor"
            size="fullscreen"
            preventSimpleClosing={unsavedChanges}
            onClose={close}
            wrapperDivProps={{
                onMouseUp: () => {},
                onMouseDown: () => {}, // do not stop event propagation, otherwise notification overlays will prevent usage of input fields
            }}
            headerOptions={
                <IconButton
                    name="navigation-close"
                    text={t("common.action.close")}
                    onClick={close}
                    data-test-id="transform-mapping-editor-close-btn"
                />
            }
            preventReactFlowEvents={false}
        >
            <UnsavedChangesBoundary scope={unsavedChangesScope}>
                <div style={{ position: "relative", height: "100%" }}>
                    <TransformRuleEditor
                        projectId={projectId}
                        containerRuleId={containerRuleId}
                        ruleDefinition={ruleDefinition}
                        instanceId={"transform-rule-editor-modal-instance"}
                        transformTaskId={transformTaskId}
                        viewActions={{ integratedView: true }}
                        initialHighlighting={initialHighlighting}
                    />
                </div>
            </UnsavedChangesBoundary>
        </SimpleDialog>
    );
};

export default MappingEditorModal;
