import React from "react";
import "@testing-library/jest-dom";
import mockAxios from "../../../__mocks__/axios";
import { SERVE_PATH } from "../../../../src/app/constants/path";
import { createMemoryHistory } from "history";
import { createInstance } from "i18next";
import { getI18n, setI18n } from "react-i18next";

import {
    apiUrl,
    byName,
    byTestId,
    changeInputValue,
    checkRequestMade,
    cleanUpDOM,
    clickRenderedElement,
    findAllDOMElements,
    findElement,
    legacyApiUrl,
    mockAxiosResponse,
    mockedAxiosError,
    mockedAxiosResponse,
    pressKeyDown,
    RecursivePartial,
    renderWrapper,
} from "../../TestHelper";
import { CreateArtefactModal } from "../../../../src/app/views/shared/modals/CreateArtefactModal/CreateArtefactModal";
import { TemplateInputComponent } from "../../../../src/app/views/shared/modals/CreateArtefactModal/ArtefactForms/ArtefactFormParameter";
import { act, cleanup, fireEvent, RenderResult, waitFor, within } from "@testing-library/react";
import {
    IOverviewArtefactItemList,
    IPluginDetails,
    IProjectTaskUpdatePayload,
    TaskPreConfiguration,
} from "../../../../src/app/store/ducks/common/typings";
import { atomicParamDescription, mockAutoCompleteResponse, objectParamDescription } from "./CreateArtefactModalHelper";
import { INPUT_TYPES } from "../../../../src/app/constants";
import { TaskTypes } from "../../../../src/app/store/ducks/shared/typings";
import { MemoryHistory } from "history/createMemoryHistory";
import {
    ApplicationContextRegistryProvider,
    useApplicationContextRegistry,
} from "../../../../src/app/contexts/ApplicationContextRegistry";

import { bluePrintClassPrefix } from "../../../HierarchicalMapping/utils/TestHelpers";

const mockTextFieldRender = jest.fn<void, [string | undefined]>();

// Forward exports live: circular imports can reach this mock before the library finishes loading.
jest.mock("@eccenca/gui-elements", () => {
    const React = jest.requireActual<typeof import("react")>("react");
    const actual = jest.requireActual<typeof import("@eccenca/gui-elements")>("@eccenca/gui-elements");
    const jestTestUtils = jest.requireActual<typeof import("../../../../src/app/test/jestTestUtils")>(
        "../../../../src/app/test/jestTestUtils",
    ).default;
    const BaseCodeEditor = jestTestUtils.createCodeEditorMock(React);
    function CodeEditor(props: Parameters<typeof BaseCodeEditor>[0]) {
        return React.createElement(
            "div",
            { "data-test-id": props["data-test-id"] },
            React.createElement(BaseCodeEditor, props),
        );
    }
    CodeEditor.supportedModes = [];
    function TextField(props: React.ComponentProps<typeof actual.TextField>) {
        mockTextFieldRender(props.name);
        return React.createElement(actual.TextField, props);
    }
    return new Proxy(actual, {
        get(target, property, receiver) {
            if (property === "CodeEditor") return CodeEditor;
            if (property === "TextField") return TextField;
            return Reflect.get(target, property, receiver);
        },
    });
});

jest.mock("../../../../src/app/views/shared/FileUploader/FileSelectionMenu", () => {
    const React = jest.requireActual("react");

    function MockFileSelectionMenu(props) {
        const { id, onChange, defaultValue } = props;
        const triggerChange = () => {
            if (onChange) {
                onChange(defaultValue ?? "");
            }
        };
        return React.createElement(
            "div",
            { id, "data-test-id": "file-selection-menu-mock" },
            React.createElement("input", { type: "radio", name: `${id}-upload`, onChange: triggerChange }),
            React.createElement("input", { type: "radio", name: `${id}-select`, onChange: triggerChange }),
            React.createElement("input", { type: "radio", name: `${id}-create`, onChange: triggerChange }),
        );
    }

    return {
        __esModule: true,
        default: MockFileSelectionMenu,
    };
});

describe("Task creation widget", () => {
    let consoleError: jest.SpyInstance<void, Parameters<typeof console.error>>;

    beforeAll(() => {
        window.HTMLElement.prototype.scrollIntoView = function () {};
    });

    beforeEach(() => {
        consoleError = jest.spyOn(console, "error");
    });

    afterEach(() => {
        try {
            const actWarnings = consoleError.mock.calls.filter((args) =>
                args.some((value) => typeof value === "string" && value.includes("not wrapped in act")),
            );
            expect(actWarnings).toEqual([]);
        } finally {
            consoleError.mockRestore();
            mockAxios.reset();
            cleanUpDOM();
        }
    });

    const PROJECT_ID = "projectId";
    const TASK_ID = "taskId";

    interface IWrapper {
        element: HTMLElement;
        history: MemoryHistory<{}>;
    }

    const createArtefactWrapper = (
        currentUrl: string = `${SERVE_PATH}`,
        existingTask?: RecursivePartial<IProjectTaskUpdatePayload>,
        newTaskPreConfiguration?: TaskPreConfiguration,
        availableDataTypes?: RecursivePartial<{
            type: {
                label: string;
                field: string;
                options: { id: string; label: string }[];
            };
        }>,
    ): IWrapper => {
        const history = createMemoryHistory<{}>();
        history.push(currentUrl);

        const wrapper = renderWrapper(<CreateArtefactModal />, history, {
            common: {
                initialSettings: {
                    emptyWorkspace: false,
                    templatingEnabled: true,
                },
                artefactModal: {
                    isOpen: true,
                    updateExistingTask: existingTask,
                    newTaskPreConfiguration,
                },
                availableDataTypes,
            },
        });
        return { element: wrapper.baseElement, history };
    };

    // Loads the selection list modal with mocked artefact list
    const createMockedListWrapper = async (
        existingTask?: RecursivePartial<IProjectTaskUpdatePayload>,
        artefactListResponse: IOverviewArtefactItemList = mockArtefactListResponse,
        newTaskPreConfiguration?: TaskPreConfiguration,
        availableDataTypes?: RecursivePartial<{
            type: {
                label: string;
                field: string;
                options: { id: string; label: string }[];
            };
        }>,
    ) => {
        const wrapper = await act(() =>
            createArtefactWrapper(
                `${SERVE_PATH}/projects/${PROJECT_ID}`,
                existingTask,
                newTaskPreConfiguration,
                availableDataTypes,
            ),
        );
        const url = apiUrl("core/taskPlugins?addMarkdownDocumentation=true");
        await act(async () => {
            mockAxios.mockResponseFor({ url }, mockedAxiosResponse({ data: artefactListResponse }));
        });
        if (!existingTask) {
            await waitFor(() => {
                expect(selectionItems(wrapper.element).length).toBeGreaterThan(0);
            });
        }
        return wrapper;
    };

    it("exposes item types as buttons in a list with the current type marked", async () => {
        const wrapper = await createMockedListWrapper();
        const allType = within(wrapper.element).getByText("All").closest("button");
        expect(allType).not.toBeNull();
        expect(allType).toHaveAttribute("aria-pressed", "true");
        expect(allType?.closest('[role="list"]')).not.toBeNull();
        expect(allType?.closest('[role="menu"]')).toBeNull();
    });

    const fetchDialog = async (wrapper: RenderResult | Element) => {
        return await waitFor(() => {
            return findElement(wrapper, byTestId("simpleDialogWidget"));
        });
    };

    const selectionItems = (dialogWrapper: RenderResult | Element): Element[] => {
        return findAllDOMElements(
            dialogWrapper,
            `${byTestId("item-to-create-selection-list")} [data-test-id^="artefact-plugin-"]:not([data-test-id$="-documentation-btn"])`,
        );
    };

    const pluginCreationDialogWrapper: (
        doubleClickToAdd?: boolean,
        existingTask?: RecursivePartial<IProjectTaskUpdatePayload>,
    ) => Promise<IWrapper> = async (
        doubleClickToAdd: boolean = true,
        // The current data of a task that is being updated
        existingTask?: RecursivePartial<IProjectTaskUpdatePayload>,
    ) => {
        const wrapper = await createMockedListWrapper(existingTask);
        const pluginA = selectionItems(wrapper.element)[1];
        if (!existingTask) {
            if (doubleClickToAdd) {
                // Double-click "Plugin A"
                clickRenderedElement(pluginA);
                clickRenderedElement(pluginA);
            } else {
                // Use Add button
                clickRenderedElement(pluginA);
                clickRenderedElement(findElement(wrapper.element, byTestId("item-add-btn")));
            }
            await act(async () => {
                mockAxios.mockResponseFor(
                    { url: apiUrl("core/plugins/pluginA") },
                    mockedAxiosResponse({ data: mockPluginDescription }),
                );
            });
        }
        const waitForTaskFormLoaded = async () => {
            await waitFor(() => {
                const labels = findAllDOMElements(wrapper.element, ".eccgui-label .eccgui-label__text").map(
                    (e) => e.textContent,
                );
                Object.entries(mockPluginDescription.properties).forEach(([paramId, attributes]) =>
                    expect(labels).toContain(attributes.title),
                );
            });
        };
        await waitForTaskFormLoaded();
        // For some reason the task form inits twice
        await waitForTaskFormLoaded();
        return wrapper;
    };

    const respondWithPluginDetails = async (pluginId: string, pluginDetails: IPluginDetails) => {
        await waitFor(() => checkRequestMade(apiUrl(`core/plugins/${pluginId}`)));
        await act(async () => {
            mockAxiosResponse(apiUrl(`core/plugins/${pluginId}`), mockedAxiosResponse({ data: pluginDetails }));
        });
    };

    const expectFormParameterLabels = async (wrapper: RenderResult | Element, ...expectedLabels: string[]) => {
        await waitFor(() => {
            const labels = findAllDOMElements(wrapper, ".eccgui-label .eccgui-label__text").map((e) => e.textContent);
            expectedLabels.forEach((label) => expect(labels).toContain(label));
        });
    };

    const respondWithProjectTags = async (
        projectId: string,
        filter: string,
        tags: Array<{ uri: string; label: string }>,
    ) => {
        await waitFor(() => checkRequestMade(apiUrl(`/workspace/projects/${projectId}/tags?filter=${filter}`)));
        await act(async () => {
            mockAxiosResponse(
                apiUrl(`/workspace/projects/${projectId}/tags?filter=${filter}`),
                mockedAxiosResponse({ data: { tags } }),
            );
        });
    };

    const expectTaskTags = async (wrapper: RenderResult | Element, ...expectedTags: string[]) => {
        await waitFor(() => {
            const tagSelection = findElement(wrapper, byTestId("task-tags-select"));
            expectedTags.forEach((tag) => expect(tagSelection.textContent).toContain(tag));
        });
    };

    const selectTaskTag = async (
        wrapper: RenderResult | Element,
        tag: {
            uri: string;
            label: string;
        },
    ) => {
        const tagSelection = findElement(wrapper, byTestId("task-tags-select"));
        const tagInput = findElement(tagSelection, "input") as HTMLInputElement;

        await act(async () => {
            clickRenderedElement(tagInput);
            await pressKeyDown(tagInput, tag.label[0]);
            changeInputValue(tagInput, tag.label);
        });
        await respondWithProjectTags(PROJECT_ID, tag.label, [tag]);

        const tagOption = await waitFor(() => {
            const listbox = findElement(document.body, '[role="listbox"]');
            const option = findAllDOMElements(listbox, ".eccgui-menu__item").find((item) =>
                item.textContent?.includes(tag.label),
            );
            expect(option).toBeTruthy();
            return option as HTMLElement;
        });
        await act(async () => {
            clickRenderedElement(tagOption);
        });
        await expectTaskTags(wrapper, tag.label);
    };

    const openSelectionDocumentation = async (
        wrapper: RenderResult | Element,
        pluginId: string,
        pluginDetails: IPluginDetails,
    ) => {
        clickRenderedElement(findElement(wrapper, byTestId(`artefact-plugin-${pluginId}-documentation-btn`)));
        await respondWithPluginDetails(pluginId, pluginDetails);
        return await waitFor(() => findElement(wrapper, byTestId("artefact-documentation-modal")));
    };

    const openSelectedPluginDocumentation = async (wrapper: RenderResult | Element) => {
        clickRenderedElement(findElement(wrapper, byTestId("show-enhanced-description-btn")));
        return await waitFor(() => findElement(wrapper, byTestId("artefact-documentation-modal")));
    };

    const useRelatedPlugin = (documentationModal: RenderResult | Element, pluginId: string) => {
        clickRenderedElement(findElement(documentationModal, byTestId(`related-plugin-${pluginId}-use-btn`)));
    };

    const mockArtefactListResponse: IOverviewArtefactItemList = {
        pluginA: {
            title: "Plugin A",
            description: "This is plugin A",
            taskType: TaskTypes.CUSTOM_TASK,
            categories: [],
        },
        pluginB: {
            title: "Plugin B",
            description: "This is plugin B",
            taskType: TaskTypes.DATASET,
            categories: [],
        },
    };

    const mockPluginDescription: IPluginDetails = {
        title: "Plugin A",
        description: "This is plugin A",
        type: "object",
        taskType: TaskTypes.CUSTOM_TASK,
        categories: ["category A", "category B"],
        required: ["intParam"],
        pluginId: "pluginA",
        relatedPlugins: [
            {
                id: "pluginB",
                description: "Use Plugin B when you need dataset-specific handling.",
            },
        ],
        properties: {
            intParam: atomicParamDescription({ title: "integer param", parameterType: INPUT_TYPES.INTEGER }),
            booleanParam: atomicParamDescription({ title: "boolean param", parameterType: INPUT_TYPES.BOOLEAN }),
            stringParam: atomicParamDescription({
                title: "string param",
                parameterType: INPUT_TYPES.STRING,
                value: "default string",
            }),
            restrictionParam: atomicParamDescription({
                title: "restriction param",
                parameterType: INPUT_TYPES.RESTRICTION,
            }),
            multiLineParam: atomicParamDescription({
                title: "multi-line param",
                parameterType: INPUT_TYPES.MULTILINE_STRING,
            }),
            passwordParam: atomicParamDescription({ title: "password param", parameterType: INPUT_TYPES.PASSWORD }),
            resourceParam: atomicParamDescription({ title: "resource param", parameterType: INPUT_TYPES.RESOURCE }),
            enumerationParam: atomicParamDescription(
                { title: "enumeration param", parameterType: INPUT_TYPES.ENUMERATION },
                {},
            ),
            autoCompletionParamCustom: atomicParamDescription(
                { title: "auto-complete param that allows custom values", parameterType: INPUT_TYPES.STRING },
                { allowOnlyAutoCompletedValues: false },
            ),
            optionalAutoCompletionParamCustom: atomicParamDescription(
                { title: "auto-complete param that allows resetting it's value", parameterType: INPUT_TYPES.STRING },
                {},
            ),
            objectParameter: objectParamDescription(
                "pluginX",
                {
                    subProperty: atomicParamDescription(
                        { title: "nested auto-complete param", parameterType: INPUT_TYPES.STRING },
                        {},
                    ),
                    subStringParam: atomicParamDescription({
                        title: "string param",
                        parameterType: INPUT_TYPES.STRING,
                    }),
                },
                ["subStringParam"],
                {},
            ),
        },
    };

    const mockPluginBDescription: IPluginDetails = {
        title: "Plugin B",
        description: "This is plugin B",
        type: "object",
        taskType: TaskTypes.DATASET,
        categories: ["category C"],
        required: ["bParam"],
        pluginId: "pluginB",
        properties: {
            bParam: atomicParamDescription({
                title: "plugin B param",
                parameterType: INPUT_TYPES.STRING,
            }),
        },
    };

    const mockTag = {
        uri: "tag1",
        label: "Tag1",
    };

    it("should show only the project artefact to select when on the main search page", async () => {
        const { element } = await createMockedListWrapper();
        const dialog = await fetchDialog(element);
        const items = selectionItems(dialog);
        expect(items).toHaveLength(3);
        expect(items[0].innerHTML).toContain("Project");
    });

    it("should show the project artefact and all task artefacts when being in a project context", async () => {
        const { element } = await createMockedListWrapper();
        const items = selectionItems(element);
        expect(items[0].innerHTML).toContain("Project");
        expect(items[1].innerHTML).toContain("Plugin A");
        expect(items[2].innerHTML).toContain("Plugin B");
        // Double click list item to trigger create dialog
        clickRenderedElement(items[2], 2);
        checkRequestMade(apiUrl("/core/plugins/pluginB"));
    });

    it("shows the full plugin description in the preview title", async () => {
        const description = "Replaces input values using a mapping table from a worksheet in an uploaded workbook.";
        const { element } = await createMockedListWrapper(undefined, {
            ...mockArtefactListResponse,
            pluginA: { ...mockArtefactListResponse.pluginA, description },
        });
        const item = findElement(element, byTestId("artefact-plugin-pluginA"));

        expect(within(item).getByText(description)).toHaveAttribute("title", description);
    });

    it("should hide blacklisted item types from the left selection and artefact list", async () => {
        const artefactListWithRuleBlock: IOverviewArtefactItemList = {
            ...mockArtefactListResponse,
            pluginRuleBlock: {
                title: "Plugin Rule Block",
                description: "This is a rule block plugin",
                taskType: TaskTypes.RULE_BLOCK,
                categories: [],
            },
        };
        const availableDataTypes = {
            type: {
                label: "Item type",
                field: "type",
                options: [
                    { id: "task", label: "Task" },
                    { id: "dataset", label: "Dataset" },
                    { id: "ruleBlock", label: "Rule block" },
                ],
            },
        };

        const { element } = await createMockedListWrapper(
            undefined,
            artefactListWithRuleBlock,
            { itemTypeBlackList: ["ruleBlock"] },
            availableDataTypes,
        );

        expect(element.querySelector(byTestId("item-type-ruleBlock"))).not.toBeInTheDocument();
        const itemTexts = selectionItems(element).map((item) => item.textContent ?? "");
        expect(itemTexts.some((text) => text.includes("Plugin Rule Block"))).toBe(false);
    });

    it("should open the plugin configuration dialog when double-clicking an item from the list", async () => {
        await pluginCreationDialogWrapper();
    });

    it("should open the plugin configuration dialog when clicking an item from the list and then 'Add'", async () => {
        await pluginCreationDialogWrapper(false);
    });

    it("should show a form with parameters of different types", async () => {
        const { element } = await pluginCreationDialogWrapper();
        // boolean parameter
        expect(findAllDOMElements(element, 'input[type="checkbox"]')).toHaveLength(1);
        // password parameter
        expect(findAllDOMElements(element, 'input[type="password"]')).toHaveLength(1);
        // resource parameter radio options
        expect(findAllDOMElements(element, 'input[type="radio"]')).toHaveLength(3);
        // resource and object parameter
        expect(findAllDOMElements(element, "legend")).toHaveLength(2);
        // restriction and multi-line use code mirror widget
        expect(findAllDOMElements(element, byTestId("codemirror-wrapper"))).toHaveLength(3);
        // Default values should be set
        // await elementHtmlToContain(element, "#stringParam", "default string");
    });

    // Click the create button in the create dialog
    const clickCreate = (wrapper: HTMLElement) =>
        clickRenderedElement(findElement(wrapper, byTestId("createArtefactButton")));
    // Checks the number of expected validation errors
    const expectValidationErrors = async (wrapper, nrErrors: number) =>
        await waitFor(() => {
            // label, intParam and subProperty should be marked with validation errors
            expect(findAllDOMElements(wrapper, ".eccgui-intent--danger").length).toBe(nrErrors);
        });

    it("should show validation errors for an unfinished form when clicking 'Create'", async () => {
        const { element } = await pluginCreationDialogWrapper();
        clickCreate(element);
        await expectValidationErrors(element, 6);
        // Enter valid value for int parameter
        changeInputValue(findElement(element, "#intParam") as HTMLInputElement, "100");
        await expectValidationErrors(element, 4);
        // Enter invalid value for int parameter
        changeInputValue(findElement(element, "#intParam") as HTMLInputElement, "abc");
        await expectValidationErrors(element, 6);
    });

    it("shows German validation messages when the dialog opens in German", async () => {
        const appI18n = getI18n();
        const germanI18n = createInstance();
        await germanI18n.init({
            lng: "de",
            fallbackLng: "en",
            resources: {
                en: { translation: appI18n.getResourceBundle("en", "translation") },
                de: {
                    translation: {
                        form: {
                            field: { label: "Bezeichnung" },
                            validations: {
                                integer: "Parameterwert muss ganzzahlig sein",
                                isRequired: "{{field}} ist ein Pflichtfeld",
                            },
                        },
                    },
                },
            },
        });
        setI18n(germanI18n);
        try {
            const { element } = await pluginCreationDialogWrapper();
            const labelInput = findElement(element, "#label");
            const integerInput = findElement(element, "#intParam") as HTMLInputElement;
            const nestedInput = findElement(element, byName("objectParameter.subStringParam"));
            await act(async () => clickCreate(element));
            await act(async () => changeInputValue(integerInput, "abc"));

            await waitFor(() => {
                expect(labelInput).toHaveAccessibleDescription("Bezeichnung ist ein Pflichtfeld");
                expect(integerInput).toHaveAccessibleDescription("Parameterwert muss ganzzahlig sein");
                expect(nestedInput).toHaveAccessibleDescription("string param ist ein Pflichtfeld");
            });
        } finally {
            cleanup();
            setI18n(appI18n);
        }
    });

    it("updates field validation and submit availability while the user is editing", async () => {
        const { element } = await pluginCreationDialogWrapper();
        const integerInput = findElement(element, "#intParam") as HTMLInputElement;
        const createButton = findElement(element, byTestId("createArtefactButton"));
        act(() => integerInput.focus());
        expect(integerInput).not.toHaveAccessibleDescription();

        changeInputValue(integerInput, "abc");
        await waitFor(() => {
            expect(integerInput).toHaveAccessibleDescription(expect.stringContaining("integer"));
            expect(createButton).toBeDisabled();
        });

        changeInputValue(integerInput, "100");
        await waitFor(() => {
            expect(integerInput).not.toHaveAccessibleDescription();
            expect(createButton).toBeEnabled();
        });
        expect(integerInput).toHaveFocus();
    });

    it("rejects immediate submission after a valid value becomes invalid", async () => {
        const { element } = await pluginCreationDialogWrapper();
        const integerInput = findElement(element, "#intParam") as HTMLInputElement;
        await act(async () => {
            changeInputValue(findElement(element, "#label") as HTMLInputElement, "Task label");
            changeInputValue(findElement(element, byName("objectParameter.subStringParam")) as HTMLInputElement, "text");
            changeInputValue(integerInput, "100");
        });
        expect(findElement(element, byTestId("createArtefactButton"))).toBeEnabled();

        await act(async () => {
            integerInput.focus();
            changeInputValue(integerInput, "100x");
            clickCreate(element);
        });

        expect(integerInput).toHaveAccessibleDescription(expect.stringContaining("integer"));
        expect(findElement(element, byTestId("createArtefactButton"))).toBeDisabled();
        expect(mockAxios.getReqByUrl(legacyApiUrl(`workspace/projects/${PROJECT_ID}/tasks`))).toBeFalsy();
    });

    it.each(["label", "objectParameter.subStringParam"])(
        "keeps unrelated inputs out of the render path when editing %s",
        async (fieldName) => {
            mockTextFieldRender.mockClear();
            const { element } = await pluginCreationDialogWrapper();
            expect(mockTextFieldRender).toHaveBeenCalledWith("stringParam");
            mockTextFieldRender.mockClear();

            const input = findElement(element, byName(fieldName)) as HTMLInputElement;
            await act(async () => {
                changeInputValue(input, "Typed value");
            });

            expect(input).toHaveValue("Typed value");
            expect(mockTextFieldRender).not.toHaveBeenCalledWith("stringParam");
        },
    );

    it.each([true, false])("keeps the latest custom ID validation result (latest ID valid: %s)", async (latestValid) => {
        const { element } = await pluginCreationDialogWrapper();
        const advancedOptions = within(findElement(element, byTestId("advanced-option-accordion")));
        clickRenderedElement(advancedOptions.getByRole("button", { name: "Advanced options" }));
        const input = await waitFor(() => findElement(element, "#id") as HTMLInputElement);
        const validationUrl = (id: string) =>
            apiUrl(`workspace/projects/${PROJECT_ID}/validateIdentifier?taskIdentifier=${id}`);
        const editId = async (id: string) => {
            changeInputValue(input, id);
            await waitFor(() => checkRequestMade(validationUrl(id)));
        };
        const respond = async (id: string, valid: boolean) => {
            await act(async () => {
                mockAxiosResponse(
                    validationUrl(id),
                    valid ? mockedAxiosResponse({ status: 204 }) : mockedAxiosError(409),
                );
            });
        };
        const createButton = () => findElement(element, byTestId("createArtefactButton"));
        await editId("first-id");
        await editId("second-id");
        await respond("second-id", latestValid);
        if (latestValid) {
            expect(createButton()).toBeEnabled();
        } else {
            expect(createButton()).toBeDisabled();
        }

        await respond("first-id", !latestValid);
        expect(input).toHaveValue("second-id");
        if (latestValid) {
            expect(createButton()).toBeEnabled();
        } else {
            expect(createButton()).toBeDisabled();
        }
    });

    it("submits the latest label and nested parameter edits without waiting for blur", async () => {
        const { element, history } = await pluginCreationDialogWrapper();
        changeInputValue(findElement(element, "#intParam") as HTMLInputElement, "100");
        const labelInput = findElement(element, "#label") as HTMLInputElement;
        const nestedInput = findElement(element, byName("objectParameter.subStringParam")) as HTMLInputElement;
        changeInputValue(labelInput, "Some labe");
        changeInputValue(nestedInput, "Somethin");

        const tasksUri = legacyApiUrl("workspace/projects/projectId/tasks");
        await act(async () => {
            labelInput.focus();
            changeInputValue(labelInput, "Some label");
            nestedInput.focus();
            changeInputValue(nestedInput, "Something");
            clickCreate(element);
        });
        await waitFor(() => checkRequestMade(tasksUri));
        expect(nestedInput).toHaveFocus();
        const request = mockAxios.getReqByUrl(tasksUri);
        expect(request).toBeTruthy();
        const metaData = request.data.metadata;
        const data = request.data.data;
        expect(metaData.label).toBe("Some label");
        expect(data.taskType).toBe(TaskTypes.CUSTOM_TASK);
        expect(data.type).toBe("pluginA");
        expect(data.parameters.intParam).toEqual("100");
        expect(data.parameters.booleanParam).toEqual("false");
        expect(data.parameters.objectParameter.subStringParam).toEqual("Something");
        expect(data.parameters.stringParam).toEqual("default string");
        // Test redirection to task details page
        const newTaskId = "newTaskId";
        await act(async () => {
            mockAxiosResponse(tasksUri, { data: { id: newTaskId } });
        });
        await waitFor(() => {
            expect(history.location.pathname).toEqual(
                expect.stringMatching(new RegExp(`projects/${PROJECT_ID}/task/${newTaskId}$`)),
            );
        });
    });

    it("should show an error message if task creation failed in the backend", async () => {
        const { element } = await pluginCreationDialogWrapper();
        changeInputValue(findElement(element, "#intParam") as HTMLInputElement, "100");
        changeInputValue(findElement(element, "#label") as HTMLInputElement, "Some label");
        changeInputValue(
            findElement(element, byName("objectParameter.subStringParam")) as HTMLInputElement,
            "Something",
        );
        clickCreate(element);
        await expectValidationErrors(element, 0);
        const expectedErrorMsg = "internal server error ;)";
        await waitFor(() => checkRequestMade(legacyApiUrl("workspace/projects/projectId/tasks"), "POST"));
        await act(async () => {
            mockAxiosResponse(
                legacyApiUrl("workspace/projects/projectId/tasks"),
                mockedAxiosError(500, { title: "error", detail: expectedErrorMsg }),
            );
        });
        await waitFor(() => {
            const error = findElement(element, ".eccgui-intent--danger");
            expect(error.textContent.toLowerCase()).toContain(expectedErrorMsg);
        });
    });

    it("should allow to create a new project", async () => {
        const { element } = await createMockedListWrapper();
        const PROJECT_LABEL = "Project label";
        const project = selectionItems(element)[0];
        clickRenderedElement(project);
        clickRenderedElement(project);
        expect(findAllDOMElements(element, "#label")).toHaveLength(1);
        changeInputValue(findElement(element, "#label") as HTMLInputElement, PROJECT_LABEL);
        clickCreate(element);
        await expectValidationErrors(element, 0);
        await waitFor(() => {
            const expectedPayload = {
                metaData: {
                    label: PROJECT_LABEL,
                },
            };
            checkRequestMade(apiUrl("/workspace/projects"), "POST", expectedPayload);
        });
    });

    it("should allow to reset optional auto-completed values", async () => {
        jest.useFakeTimers();
        try {
            const { element } = await pluginCreationDialogWrapper();
            const autoCompleteInput = findElement(element, "#optionalAutoCompletionParamCustom");
            expect(window.document.querySelectorAll(".eccgui-spinner").length).toBe(0);
            // input must be focused in order to fire requests
            act(() => {
                autoCompleteInput.focus();
            });
            changeInputValue(autoCompleteInput as HTMLInputElement, "abc");
            await waitFor(() => {
                expect(window.document.querySelectorAll(".eccgui-spinner").length).toBe(1);
            });
            await act(async () => {
                jest.advanceTimersByTime(200);
            });
            await waitFor(() => {
                mockAutoCompleteResponse(
                    { textQuery: "abc" },
                    mockedAxiosResponse({ data: [{ value: "abc1" }, { value: "abc2" }] }),
                );
            });
            await waitFor(() => {
                expect(window.document.querySelectorAll(".eccgui-spinner").length).toBe(0);
            });
        } finally {
            await act(async () => {
                jest.runOnlyPendingTimers();
            });
            jest.useRealTimers();
        }
    });

    const createDependentParameterWrapper = async (password = "old-secret", database = "analytics") => {
        const dependentParameterPluginDescription: IPluginDetails = {
            ...mockPluginDescription,
            required: [],
            properties: {
                password: atomicParamDescription({
                    title: "password",
                    parameterType: INPUT_TYPES.PASSWORD,
                    value: null,
                }),
                database: atomicParamDescription(
                    {
                        title: "database",
                        parameterType: INPUT_TYPES.STRING,
                    },
                    {
                        allowOnlyAutoCompletedValues: false,
                        autoCompletionDependsOnParameters: ["password"],
                    },
                ),
            },
        };
        const existingTaskWithDependentValue: RecursivePartial<IProjectTaskUpdatePayload> = {
            projectId: PROJECT_ID,
            taskId: TASK_ID,
            taskPluginDetails: dependentParameterPluginDescription,
            metaData: {
                label: "Task label",
            },
            currentParameterValues: {
                password: value(password),
                database: value(database),
            },
            currentTemplateValues: {},
        };
        const { element } = await createMockedListWrapper(existingTaskWithDependentValue);
        await waitFor(() => {
            expect(findElement(element, "#password")).toBeInTheDocument();
            expect(findElement(element, "#database")).toBeInTheDocument();
        });
        return { element };
    };

    const databaseInput = (element: Element | RenderResult) => findElement(element, "#database") as HTMLInputElement;

    it("updates autocomplete availability when its dependency changes and no value is selected", async () => {
        const { element } = await createDependentParameterWrapper("", "");
        const password = findElement(element, "#password") as HTMLInputElement;
        expect(databaseInput(element)).toBeDisabled();

        await act(async () => {
            changeInputValue(password, "new-secret");
        });
        expect(databaseInput(element)).toBeEnabled();
        expect(element.querySelector(byTestId("task-form-dependent-values-warning"))).not.toBeInTheDocument();

        await act(async () => {
            changeInputValue(password, "");
        });
        expect(databaseInput(element)).toBeDisabled();
    });

    const databaseInputGroupClassName = (element: Element | RenderResult) =>
        databaseInput(element).closest(`.${bluePrintClassPrefix}-input-group`)?.className ?? "";

    const expectDependentDatabaseWarning = async (
        element: Element | RenderResult,
        expectedValue: string = "analytics",
    ) => {
        await waitFor(() => {
            expect(databaseInput(element).value).toBe(expectedValue);
            expect(findElement(element, byTestId("task-form-dependent-values-warning"))).toBeInTheDocument();
            expect(databaseInputGroupClassName(element)).toContain(`${bluePrintClassPrefix}-intent-warning`);
        });
    };

    const expectDependentDatabaseWarningCleared = async (element: Element | RenderResult, expectedValue: string) => {
        await waitFor(() => {
            expect(databaseInput(element).value).toBe(expectedValue);
            expect(
                ("container" in element ? element.container : element).querySelector(
                    byTestId("task-form-dependent-values-warning"),
                ),
            ).not.toBeInTheDocument();
            expect(databaseInputGroupClassName(element)).not.toContain(`${bluePrintClassPrefix}-intent-warning`);
        });
    };

    const dismissDependentDatabaseWarning = (element: Element | RenderResult) => {
        const warning = findElement(element, byTestId("task-form-dependent-values-warning"));
        clickRenderedElement(within(warning).getByLabelText("Close"));
    };

    it("should keep dependent values, highlight them, and clear them only via the warning action", async () => {
        const { element } = await createDependentParameterWrapper();
        changeInputValue(findElement(element, "#password") as HTMLInputElement, "new-secret");
        await expectDependentDatabaseWarning(element);

        clickRenderedElement(findElement(element, byTestId("task-form-clear-highlighted-dependent-values")));
        await expectDependentDatabaseWarningCleared(element, "");
    });

    it("uses the edited dependency in autocomplete without replacing the selected value", async () => {
        const { element } = await createDependentParameterWrapper();
        changeInputValue(findElement(element, "#password") as HTMLInputElement, "new-secret");
        await expectDependentDatabaseWarning(element);

        const input = databaseInput(element);
        act(() => input.focus());
        changeInputValue(input, "warehouse");
        const request = {
            parameterId: "database",
            textQuery: "warehouse",
            dependsOnParameterValues: [{ value: "new-secret", isTemplate: false }],
        };
        const url = apiUrl("workspace/pluginParameterAutoCompletion");
        await waitFor(() => {
            expect(mockAxios.queue()).toEqual(
                expect.arrayContaining([expect.objectContaining({ url, data: expect.objectContaining(request) })]),
            );
        });
        await act(async () => {
            mockAutoCompleteResponse(request, mockedAxiosResponse({ data: [{ value: "warehouse" }] }));
        });
        const updateRequest = await updateTask(element);
        expect(updateRequest.data.parameters).toMatchObject({ password: "new-secret", database: "analytics" });
    });

    it("keeps newer suggestions when an older dependency search finishes last", async () => {
        const { element } = await createDependentParameterWrapper();
        const passwordInput = findElement(element, "#password") as HTMLInputElement;
        const search = async (textQuery: string, password: string) => {
            const input = databaseInput(element);
            act(() => input.focus());
            changeInputValue(input, textQuery);
            const request = {
                parameterId: "database",
                textQuery,
                dependsOnParameterValues: [{ value: password, isTemplate: false }],
            };
            await waitFor(() => {
                expect(mockAxios.queue()).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            url: apiUrl("workspace/pluginParameterAutoCompletion"),
                            data: expect.objectContaining(request),
                        }),
                    ]),
                );
            });
            return request;
        };
        const first = await search("first", "old-secret");
        act(() => passwordInput.focus());
        changeInputValue(passwordInput, "new-secret");
        const second = await search("second", "new-secret");
        await act(async () => {
            mockAutoCompleteResponse(
                second,
                mockedAxiosResponse({ data: [{ value: "second-result", label: "Current suggestion" }] }),
            );
        });
        const suggestions = within(element);
        expect(await suggestions.findByRole("option", { name: "Current suggestion" })).toBeVisible();

        await act(async () => {
            mockAutoCompleteResponse(
                first,
                mockedAxiosResponse({ data: [{ value: "first-result", label: "Stale suggestion" }] }),
            );
        });
        expect(suggestions.queryByRole("option", { name: "Stale suggestion" })).not.toBeInTheDocument();
        expect(suggestions.getByRole("option", { name: "Current suggestion" })).toBeVisible();
    });

    it("should remove dependent value highlighting but keep the value when dismissing the warning", async () => {
        const { element } = await createDependentParameterWrapper();
        changeInputValue(findElement(element, "#password") as HTMLInputElement, "new-secret");
        await expectDependentDatabaseWarning(element);

        dismissDependentDatabaseWarning(element);

        await expectDependentDatabaseWarningCleared(element, "analytics");
    });

    it("should highlight dependent values again after dismissing the warning and changing the dependency again", async () => {
        const { element } = await createDependentParameterWrapper();
        const passwordInput = findElement(element, "#password") as HTMLInputElement;

        changeInputValue(passwordInput, "new-secret");
        await expectDependentDatabaseWarning(element);

        dismissDependentDatabaseWarning(element);
        await expectDependentDatabaseWarningCleared(element, "analytics");

        changeInputValue(passwordInput, "newer-secret");
        await expectDependentDatabaseWarning(element);
    });

    const value = (value: string, label?: string) => {
        const result: { value: string; label?: string } = { value };
        if (label) {
            result.label = label;
        }
        return result;
    };
    const expectedParams = {
        intParam: value("100"),
        booleanParam: value("true"),
        stringParam: value("string value"),
        restrictionParam: value("restriction value"),
        multiLineParam: value("multiline value"),
        passwordParam: value("password value"),
        resourceParam: value("resource value"),
        enumerationParam: value("enumeration value", "enumeration label"),
        autoCompletionParamCustom: value(""),
        optionalAutoCompletionParamCustom: value(""),
        objectParameter: {
            value: {
                subProperty: value("subProperty value", "subProperty label"),
                subStringParam: value("subStringParam value"),
            },
        },
    };

    const existingTask = {
        projectId: PROJECT_ID,
        taskId: TASK_ID,
        taskPluginDetails: mockPluginDescription,
        metaData: {
            label: "Task label",
        },
        currentParameterValues: expectedParams,
        currentTemplateValues: {},
    };

    it("does not republish task context on unrelated update-modal renders", async () => {
        const contextUpdates = jest.fn();
        const ObserveContext = () => {
            const { foregroundViews } = useApplicationContextRegistry();
            React.useEffect(() => {
                contextUpdates(foregroundViews);
            }, [foregroundViews]);
            return null;
        };
        const ModalParent = () => {
            const [revision, setRevision] = React.useState(0);
            return (
                <>
                    <button onClick={() => setRevision((value) => value + 1)}>Rerender {revision}</button>
                    <CreateArtefactModal />
                </>
            );
        };
        const view = renderWrapper(
            <ApplicationContextRegistryProvider>
                <ModalParent />
                <ObserveContext />
            </ApplicationContextRegistryProvider>,
            createMemoryHistory(),
            {
                common: {
                    initialSettings: { emptyWorkspace: false, templatingEnabled: true },
                    artefactModal: { isOpen: true, updateExistingTask: existingTask },
                },
            },
        );
        await act(async () => {
            mockAxios.mockResponseFor(
                { url: apiUrl("core/taskPlugins?addMarkdownDocumentation=true") },
                mockedAxiosResponse({ data: mockArtefactListResponse }),
            );
        });
        await waitFor(() =>
            expect(contextUpdates).toHaveBeenLastCalledWith([
                expect.objectContaining({ kind: "artefactForm", taskId: TASK_ID, operation: "update" }),
            ]),
        );
        contextUpdates.mockClear();
        await act(async () => fireEvent.click(view.getByRole("button", { name: "Rerender 0" })));
        expect(view.getByRole("button", { name: "Rerender 1" })).toBeInTheDocument();
        expect(contextUpdates).not.toHaveBeenCalled();
    });

    // Updates a task via update button and returns the request data
    const updateTask = async (wrapper) => {
        clickCreate(wrapper);
        await expectValidationErrors(wrapper, 0);
        return mockAxios.getReqMatching({
            url: legacyApiUrl("workspace/projects/projectId/tasks/taskId"),
            method: "PATCH",
        }).data;
    };

    it("should use existing values to set the initial parameter values on update", async () => {
        const { element } = await pluginCreationDialogWrapper(true, existingTask);
        const updateRequest = await updateTask(element);
        // Build expected request parameter object
        const expectedObject: any = {};
        Object.entries(expectedParams).forEach(([key, value]) => (expectedObject[key] = value.value));
        const objectParameterObject: any = {};
        Object.entries(expectedParams.objectParameter.value).forEach(
            ([key, value]) => (objectParameterObject[key] = value.value),
        );
        expectedObject.objectParameter = objectParameterObject;
        expect(updateRequest.data.parameters).toEqual(expectedObject);
    });

    const respondWithProjectMetadata = async (projectId: string) => {
        const url = apiUrl(`workspace/projects/${projectId}/metaData`);
        await waitFor(() => checkRequestMade(url));
        await act(async () => {
            mockAxiosResponse(url, mockedAxiosResponse({ data: { label: "Current project" } }));
        });
    };

    const selectOtherProject = async (element: HTMLElement, projectId: string) => {
        clickRenderedElement(findElement(element, byTestId("project-selection-btn")));
        const searchUrl = apiUrl("workspace/searchItems");
        await waitFor(() => checkRequestMade(searchUrl));
        await act(async () => {
            mockAxiosResponse(
                searchUrl,
                mockedAxiosResponse({ data: { results: [{ id: projectId, label: "Other project" }] } }),
            );
        });
        const otherProject = await within(element).findByRole("option", { name: "Other project" });
        clickRenderedElement(within(otherProject).getByText("Other project"));
    };

    it("creates the task in the newly selected project and redirects there", async () => {
        const { element, history } = await pluginCreationDialogWrapper();
        await respondWithProjectMetadata(PROJECT_ID);
        const otherProjectId = "otherProject";
        await selectOtherProject(element, otherProjectId);
        expect(await within(element).findByText("Selected target project: Other project")).toBeVisible();

        changeInputValue(findElement(element, "#label") as HTMLInputElement, "Task in another project");
        changeInputValue(findElement(element, "#intParam") as HTMLInputElement, "100");
        changeInputValue(findElement(element, byName("objectParameter.subStringParam")) as HTMLInputElement, "Value");
        clickCreate(element);

        const tasksUri = legacyApiUrl(`workspace/projects/${otherProjectId}/tasks`);
        await waitFor(() => {
            const createRequests = mockAxios.queue().filter(
                ({ url, method }) => url.endsWith("/tasks") && method.toUpperCase() === "POST",
            );
            expect(createRequests.map(({ url }) => url)).toEqual([tasksUri]);
        });
        expect(history.location.pathname).toBe(`${SERVE_PATH}/projects/${PROJECT_ID}`);

        const newTaskId = "newTaskId";
        await act(async () => {
            mockAxiosResponse(tasksUri, mockedAxiosResponse({ data: { id: newTaskId } }));
        });
        expect(history.location.pathname).toBe(`${SERVE_PATH}/projects/${otherProjectId}/task/${newTaskId}`);
    });

    const requestDatasetAutoConfiguration = async (element: HTMLElement, projectId: string) => {
        clickRenderedElement(findElement(element, byTestId("autoConfigureItem-btn")));
        const autoConfigureUrl = apiUrl(`workspace/projects/${projectId}/dataset/autoConfigure`);
        return await waitFor(() => {
            const request = mockAxios.queue().find(
                ({ url, method }) => url.trim() === autoConfigureUrl && method.toUpperCase() === "POST",
            );
            expect(request?.data).toMatchObject({ parameters: { bParam: "original" } });
            return request!;
        });
    };

    const startDatasetAutoConfiguration = async (loadProjectMetadata = false) => {
        const { element } = await createMockedListWrapper();
        if (loadProjectMetadata) await respondWithProjectMetadata(PROJECT_ID);
        const plugin = findElement(element, byTestId("artefact-plugin-pluginB"));
        clickRenderedElement(plugin);
        clickRenderedElement(findElement(element, byTestId("item-add-btn")));
        await respondWithPluginDetails("pluginB", { ...mockPluginBDescription, autoConfigurable: true });
        await expectFormParameterLabels(element, "plugin B param");
        await act(async () => {
            changeInputValue(findElement(element, "#label") as HTMLInputElement, "Configured dataset");
            changeInputValue(findElement(element, "#bParam") as HTMLInputElement, "original");
        });

        return { element, autoConfigureRequest: await requestDatasetAutoConfiguration(element, PROJECT_ID) };
    };

    it("displays and submits a parameter changed by auto-configuration", async () => {
        const { element, autoConfigureRequest } = await startDatasetAutoConfiguration();
        await act(async () => {
            mockAxios.mockResponse(
                mockedAxiosResponse({ data: { parameters: { bParam: "configured" } } }),
                autoConfigureRequest,
            );
        });
        await waitFor(() => expect(findElement(element, "#bParam")).toHaveValue("configured"));

        clickCreate(element);
        const tasksUri = legacyApiUrl(`workspace/projects/${PROJECT_ID}/tasks`);
        await waitFor(() => checkRequestMade(tasksUri));
        expect(mockAxios.getReqByUrl(tasksUri).data.data.parameters).toEqual({ bParam: "configured" });
    });

    it.each([PROJECT_ID, "otherRouteProject"])(
        "keeps update auto-configuration pending while loading project metadata (route project: %s)",
        async (routeProjectId) => {
            const plugin = { ...mockPluginBDescription, autoConfigurable: true };
            const history = createMemoryHistory<{}>();
            history.push(`${SERVE_PATH}/projects/${routeProjectId}`);
            const { baseElement: element } = renderWrapper(<CreateArtefactModal />, history, {
                common: {
                    initialSettings: { emptyWorkspace: false },
                    artefactModal: {
                        isOpen: true,
                        cachedArtefactProperties: { [plugin.pluginId]: plugin },
                        updateExistingTask: {
                            ...existingTask,
                            taskPluginDetails: plugin,
                            currentParameterValues: { bParam: { value: "original" } },
                        },
                    },
                },
            });
            await waitFor(() => expect(findElement(element, "#bParam")).toHaveValue("original"));
            const request = await requestDatasetAutoConfiguration(element, PROJECT_ID);

            await respondWithProjectMetadata(routeProjectId);
            expect(findElement(element, byTestId("autoConfigureItem-btn"))).toBeDisabled();

            await act(async () => {
                mockAxios.mockResponse(mockedAxiosResponse({ data: { parameters: { bParam: "configured" } } }), request);
            });
            expect(findElement(element, "#bParam")).toHaveValue("configured");
            expect(findElement(element, byTestId("autoConfigureItem-btn"))).toBeEnabled();
        },
    );

    it("ignores pending auto-configuration after changing the target project and sends the next request there", async () => {
        const { element, autoConfigureRequest } = await startDatasetAutoConfiguration(true);
        const otherProjectId = "otherProject";
        await selectOtherProject(element, otherProjectId);
        clickRenderedElement(await within(element).findByRole("button", { name: "Change target project" }));

        await act(async () => {
            changeInputValue(findElement(element, "#bParam") as HTMLInputElement, "original");
            mockAxios.mockResponse(
                mockedAxiosResponse({ data: { parameters: { bParam: "stale response" } } }),
                autoConfigureRequest,
            );
        });
        expect(findElement(element, "#bParam")).toHaveValue("original");
        await requestDatasetAutoConfiguration(element, otherProjectId);
    });

    it("ignores a pending auto-configuration response after opening another plugin", async () => {
        const { element, autoConfigureRequest } = await startDatasetAutoConfiguration();
        clickRenderedElement(findElement(element, byTestId("create-dialog-back-btn")));
        clickRenderedElement(await waitFor(() => findElement(element, byTestId("artefact-plugin-pluginA"))));
        clickRenderedElement(findElement(element, byTestId("item-add-btn")));
        await respondWithPluginDetails("pluginA", {
            ...mockPluginDescription,
            required: [],
            properties: { bParam: atomicParamDescription({ title: "Shared parameter", value: "new plugin value" }) },
        });
        await waitFor(() => expect(findElement(element, "#bParam")).toHaveValue("new plugin value"));

        await act(async () => {
            mockAxios.mockResponse(
                mockedAxiosResponse({ data: { parameters: { bParam: "stale response" } } }),
                autoConfigureRequest,
            );
        });
        expect(findElement(element, "#bParam")).toHaveValue("new plugin value");
    });

    it("leaves Tab available for focus navigation in multiline template editors", async () => {
        const onTemplateValueChange = jest.fn();
        const { getByRole } = renderWrapper(
            <TemplateInputComponent
                parameterId="multiline-template"
                initialValue="{{ variable }}"
                onTemplateValueChange={onTemplateValueChange}
                setValidationError={jest.fn()}
                ignoreUnboundVariables={false}
                multiline
            />,
        );
        const editor = getByRole("combobox");
        await act(async () => editor.focus());
        expect(editor).toHaveFocus();

        expect(fireEvent.keyDown(editor, { key: "Tab", code: "Tab", keyCode: 9 })).toBe(true);
        expect(onTemplateValueChange).not.toHaveBeenCalled();
    });

    it("should use existing template values on initialization and update", async () => {
        const { element } = await pluginCreationDialogWrapper(true, {
            ...existingTask,
            currentTemplateValues: {
                stringParam: "{{globalVariable}}",
            },
        });
        await waitFor(() => findElement(element, byTestId("stringParam-template-switch-back-btn")));
        /** FIXME: CodeMirror Editor refed in the codemirror-wrapper div doesn't show and is still null even at this point
         * This wasn't the case with version 5 where I could do this document.querySelector('#description .CodeMirror').CodeMirror.setValue('')
         * In v6 I should be able to do cmView.view.dispatch({ changes: {from:0, to: document.querySelector('.cm-content').cmView.view.state.doc.length, insert:''}})
         * but again the editor returns null, even after waiting
         * created follow up issue https://jira.eccenca.com/browse/CMEM-6208
         *  await waitFor(() =>
             expect(findSingleElement(wrapper, "#restrictionParam").text()).toContain("restriction value")
           );
         */
        const updateRequest = await updateTask(element);
        // Build expected request parameter object
        const expectedObject: any = {};
        Object.entries(expectedParams).forEach(
            ([key, value]) => key !== "stringParam" && (expectedObject[key] = value.value),
        );
        const objectParameterObject: any = {};
        Object.entries(expectedParams.objectParameter.value).forEach(
            ([key, value]) => (objectParameterObject[key] = value.value),
        );
        expectedObject.objectParameter = objectParameterObject;
        expect(updateRequest.data.parameters).toEqual(expectedObject);
    });

    it("should check if the info Icon for task artefact exist", async () => {
        const { element } = await createMockedListWrapper();
        const iconButton = await waitFor(() =>
            findElement(element, byTestId("artefact-plugin-pluginA-documentation-btn")),
        );
        expect(iconButton).toBeTruthy();
    });

    it("should show the info dialog when info icon is clicked", async () => {
        const { element } = await createMockedListWrapper();
        const infoDialog = await openSelectionDocumentation(element, "pluginA", mockPluginDescription);
        expect(infoDialog).toBeTruthy();
        expect(infoDialog.textContent).toContain("Related plugins");
        expect(infoDialog.textContent).toContain("Plugin B");
        expect(infoDialog.textContent).toContain("Use Plugin B when you need dataset-specific handling.");
    });

    it("should switch to a related plugin from the documentation modal", async () => {
        const { element } = await createMockedListWrapper();
        const documentationModal = await openSelectionDocumentation(element, "pluginA", mockPluginDescription);
        useRelatedPlugin(documentationModal, "pluginB");
        await respondWithPluginDetails("pluginB", mockPluginBDescription);
        await expectFormParameterLabels(element, "plugin B param");
    });

    it("should not show the related plugin action in update mode", async () => {
        const { element } = await pluginCreationDialogWrapper(true, existingTask);
        const documentationModal = await openSelectedPluginDocumentation(element);
        expect(findAllDOMElements(documentationModal, byTestId("related-plugin-pluginB-use-btn"))).toHaveLength(0);
    });

    it("should keep tags when switching to a related plugin", async () => {
        const { element } = await pluginCreationDialogWrapper();
        await selectTaskTag(element, mockTag);
        const documentationModal = await openSelectedPluginDocumentation(element);
        useRelatedPlugin(documentationModal, "pluginB");
        await respondWithPluginDetails("pluginB", mockPluginBDescription);
        await expectFormParameterLabels(element, "plugin B param");
        await expectTaskTags(element, mockTag.label);
    });

    it("should ask for confirmation before switching to a related plugin when the form has changed", async () => {
        const { element } = await pluginCreationDialogWrapper();
        changeInputValue(findElement(element, "#intParam") as HTMLInputElement, "100");
        const documentationModal = await openSelectedPluginDocumentation(element);
        useRelatedPlugin(documentationModal, "pluginB");
        const warningModal = await waitFor(() => findElement(element, byTestId("related-plugin-switch-warning-modal")));
        expect(warningModal.textContent).toContain("There are unsaved changes in the form.");
        expect(mockAxios.getReqByUrl(apiUrl("/core/plugins/pluginB"))).toBeFalsy();

        clickRenderedElement(findElement(element, byTestId("related-plugin-switch-cancel-btn")));
        await waitFor(() => {
            expect(findAllDOMElements(element, byTestId("related-plugin-switch-warning-modal"))).toHaveLength(0);
        });
        expect((findElement(element, "#intParam") as HTMLInputElement).value).toBe("100");

        useRelatedPlugin(documentationModal, "pluginB");
        clickRenderedElement(findElement(element, byTestId("related-plugin-switch-confirm-btn")));
        await respondWithPluginDetails("pluginB", mockPluginBDescription);
        await expectFormParameterLabels(element, "plugin B param");
    });
});
