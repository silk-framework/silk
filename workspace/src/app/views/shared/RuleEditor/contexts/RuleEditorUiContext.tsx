import React from "react";
import { PluginDocumentation } from "../../modals/PluginDocumentation";

/** Context for all UI related properties. */
export interface RuleEditorUiContextProps {
    /** If a modal is currently shown. This effects certain features like hot keys that get disabled when a modal is shown. */
    modalShown: boolean;
    /** Set flag that a modal is currently shown. */
    setModalShown: (shown: boolean) => any;
    /** If the advanced parameter mode is enabled. */
    advancedParameterModeEnabled: boolean;
    /** Enables/disables the advanced parameter mode. */
    setAdvancedParameterMode: (advancedEnabled: boolean) => any;
    reactFlowWrapper: React.MutableRefObject<HTMLDivElement | null> | null;
    /** Documentation for the rule operator currently shown in the modal. */
    currentRuleNodeInfo: PluginDocumentation | undefined;
    /** Sets the documentation for the rule operator currently shown in the modal. */
    setCurrentRuleNodeInfo: (info: PluginDocumentation | undefined) => void;
    /** When enabled only the rule is shown without side- and toolbar and any other means to edit the rule. */
    showRuleOnly?: boolean;
    /** If set to true the editor canvas is permanently read-only. */
    readOnly?: boolean;
    /** When enabled the mini map is not displayed. */
    hideMinimap?: boolean;
    /** Defines minimun and maximum of the available zoom levels */
    zoomRange?: [number, number];
}

export const ruleEditorUiContextDefaultValue: RuleEditorUiContextProps = {
    modalShown: false,
    setModalShown(): any {},
    advancedParameterModeEnabled: false,
    setAdvancedParameterMode: () => {},
    reactFlowWrapper: null,
    currentRuleNodeInfo: undefined,
    setCurrentRuleNodeInfo: () => {},
    showRuleOnly: false,
    readOnly: false,
    hideMinimap: false,
    zoomRange: [0.25, 1.5],
};

export const RuleEditorUiContext = React.createContext<RuleEditorUiContextProps>(ruleEditorUiContextDefaultValue);
