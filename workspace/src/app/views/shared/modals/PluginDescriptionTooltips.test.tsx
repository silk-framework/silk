import React from "react";
import { CLASSPREFIX, TooltipProps } from "@eccenca/gui-elements";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";

import "@testing-library/jest-dom";

import en from "../../../../locales/manual/en.json";
import { RuleEditorUiContext, ruleEditorUiContextDefaultValue } from "../RuleEditor/contexts/RuleEditorUiContext";
import { RuleOperator } from "../RuleEditor/view/sidebar/RuleOperator";
import type { SidebarRuleOperatorBase } from "../RuleEditor/view/sidebar/RuleEditorOperatorSidebar.typings";
import { PluginDocumentationModal } from "./PluginDocumentationModal";

jest.mock("@eccenca/gui-elements/src/components/Tooltip/Tooltip", () => {
    const React = jest.requireActual<typeof import("react")>("react");
    const actual = jest.requireActual<typeof import("@eccenca/gui-elements/src/components/Tooltip/Tooltip")>(
        "@eccenca/gui-elements/src/components/Tooltip/Tooltip",
    );
    function OpenTooltip(props: TooltipProps) {
        return React.createElement(actual.Tooltip, { ...props, isOpen: true, usePortal: false });
    }
    return { __esModule: true, default: OpenTooltip, Tooltip: OpenTooltip };
});

const ruleOperator: SidebarRuleOperatorBase = {
    pluginType: "TransformOperator",
    pluginId: "testOperator",
    label: "Operator",
    tags: [],
    inputsCanBeSwitched: false,
};

const literalDescription = "Matches *input*.\n\nReturns the original value.";
const tooltipSelector = `.${CLASSPREFIX}-tooltip__content`;

const i18n = createInstance();

/** Renders with English texts and waits until the open tooltips are positioned. */
const renderTooltips = async (ui: React.ReactElement) => {
    const rendered = render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
    await act(async () => {});
    return rendered;
};

describe("Plugin description tooltips", () => {
    beforeAll(() =>
        i18n.init({ lng: "en", resources: { en: { translation: en } }, interpolation: { escapeValue: false } }),
    );

    it("opens documentation from the keyboard and preserves literal tooltip text", async () => {
        const user = userEvent.setup();
        const setCurrentRuleNodeInfo = jest.fn();
        const { container } = await renderTooltips(
            <RuleEditorUiContext.Provider value={{ ...ruleEditorUiContextDefaultValue, setCurrentRuleNodeInfo }}>
                <RuleOperator
                    ruleOperator={{
                        ...ruleOperator,
                        description: "Matches *input*.",
                        markdownDocumentation: "# Help",
                    }}
                    searchWords={[]}
                    textQuery=""
                />
            </RuleEditorUiContext.Provider>,
        );

        expect(container.querySelector(tooltipSelector)?.textContent).toBe(
            "Matches *input*.\n\nClick to view full documentation",
        );

        const helpButton = screen.getByRole("button", { name: "Show documentation" });
        await user.tab();
        expect(helpButton).toHaveFocus();
        await user.keyboard("{Enter}");
        expect(setCurrentRuleNodeInfo).toHaveBeenCalledWith(
            expect.objectContaining({ key: ruleOperator.pluginId, markdownDocumentation: "# Help" }),
        );
    });

    it("preserves literal punctuation in a multiline info icon tooltip", async () => {
        const { container } = await renderTooltips(
            <RuleOperator
                ruleOperator={{ ...ruleOperator, description: literalDescription }}
                searchWords={[]}
                textQuery=""
            />,
        );

        expect(container.querySelector(tooltipSelector)?.textContent).toBe(literalDescription);
    });

    it("shows the complete description as plain text in the search snippet tooltip", async () => {
        const { container } = await renderTooltips(
            <RuleOperator
                ruleOperator={{ ...ruleOperator, description: literalDescription }}
                searchWords={["input"]}
                textQuery="input"
            />,
        );

        const snippet = container.querySelector('[data-test-id="ruleOperator-sidebar-search-operator-description"]');
        expect(snippet?.querySelector(tooltipSelector)?.textContent).toBe(literalDescription);
    });

    it.each(["RuleBlock", "InputPortOperator"] as const)(
        "renders Markdown for a user-authored %s description",
        async (pluginType) => {
            const { container } = await renderTooltips(
                <RuleOperator
                    ruleOperator={{ ...ruleOperator, pluginType, description: literalDescription }}
                    searchWords={[]}
                    textQuery=""
                />,
            );

            expect(container.querySelector(`${tooltipSelector} em`)?.textContent).toBe("input");
        },
    );

    it("shows related plugin descriptions literally alongside rendered documentation", async () => {
        const { baseElement } = await renderTooltips(
            <PluginDocumentationModal
                documentationToShow={{
                    key: "plugin",
                    title: "Plugin",
                    markdownDocumentation: "# Operator documentation",
                    relatedPlugins: [{ plugin: { key: "related" }, description: literalDescription }],
                }}
                onClose={jest.fn()}
            />,
        );

        expect(screen.getByRole("heading", { name: "Operator documentation" })).toBeInTheDocument();
        const related = baseElement.querySelector('[data-test-id="related-plugin-related"]');
        expect(related?.querySelector(tooltipSelector)?.textContent).toBe(literalDescription);
    });
});
