import React from "react";
import { RuleEditorModel } from "../RuleEditorModel";
import {
    checkRequestMade,
    mockAxiosResponse,
    mockedAxiosError,
    RenderResultApi,
    renderWrapper,
} from "../../../../../../../test/integration/TestHelper";
import { RuleEditorModelContext, RuleEditorModelContextProps } from "../../contexts/RuleEditorModelContext";
import { Edge, ReactFlowProvider, useReactFlow, XYPosition } from "@xyflow/react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useSelector } from "react-redux";
import errorSelector from "@ducks/error/selectors";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import englishTranslations from "../../../../../../locales/manual/en.json";
import { RuleEditorContext, RuleEditorContextProps } from "../../contexts/RuleEditorContext";
import {
    RuleEditorEvaluationContext,
    ruleEditorEvaluationContextDefaultValue,
} from "../../contexts/RuleEditorEvaluationContext";
import {
    IParameterSpecification,
    IPortSpecification,
    IRuleOperator,
    IRuleOperatorNode,
    RuleEditorValidationNode,
    RuleOperatorNodeParameters,
    RuleSaveResult,
} from "../../RuleEditor.typings";
import utils from "../../RuleEditor.utils";
import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH, ruleEditorModelUtilsFactory } from "../RuleEditorModel.utils";
import { PreparedClipboardPaste, RuleClipboardTask, RuleEditorNode } from "../RuleEditorModel.typings";
import { rangeArray } from "../../../../../utils/basicUtils";
import { coreApi } from "../../../../../utils/getApiEndpoint";
import { LINKING_NODE_TYPES } from "@eccenca/gui-elements/src/cmem/react-flow/configuration/typing";
import { CLASSPREFIX, nodeDefaultUtils, StickyNote } from "@eccenca/gui-elements";
import type { RuleBlockPort } from "../../../../taskViews/ruleBlock/ruleBlock.types";
import ruleBlockPasteUtils from "../../../../taskViews/ruleBlock/ruleBlockPaste.utils";
import ruleUtils from "../../../../taskViews/shared/rules/rule.utils";
import ruleTestHelper from "../../../../taskViews/shared/rules/tests/ruleTestHelper";
import { RuleEditorToolbar } from "../../view/RuleEditorToolbar";

jest.mock("@xyflow/react", () => ({
    ...jest.requireActual("@xyflow/react"),
    useNodesInitialized: () => true,
}));

let modelContext: RuleEditorModelContextProps | undefined;
const currentContext = () => modelContext as RuleEditorModelContextProps;
const execute = () => currentContext().executeModelEditOperation;
const moveNode = (nodeId: string, position: XYPosition) => execute().moveNodePositions(new Map([[nodeId, position]]));
const selectIds = (kind: "node" | "edge", ids: string[]) =>
    currentContext().applySelectionChanges(
        ids.map((id) => ({ type: "select", id, selected: true })),
        kind,
    );
const modelUtils = ruleEditorModelUtilsFactory();
const isDebugLoggingEnabled = () => process.env.DEBUG === "true";
const nodeById = (nodeId: string) => {
    const node = currentContext().elements.find((elem) => modelUtils.isNode(elem) && elem.id === nodeId);
    expect(node).toBeTruthy();
    return modelUtils.asNode(node)!!;
};

describe("Rule editor model", () => {
    // Get a deep copy of the current operator nodes sorted by node ID
    const currentOperatorNodes = (): IRuleOperatorNode[] => {
        return JSON.parse(
            JSON.stringify(
                currentContext()
                    .ruleOperatorNodes()
                    .sort((n1, n2) => (n1.nodeId < n2.nodeId ? -1 : 1)),
            ),
        );
    };
    // Fetch the current react-flow nodes
    const currentReactFlowNodes = (): RuleEditorNode[] => {
        return modelUtils.elementNodes(currentContext().elements).sort((n1, n2) => (n1.id < n2.id ? -1 : 1));
    };

    let savedRuleOperatorNodes: IRuleOperatorNode[] = [];

    const ruleOperatorList: IRuleOperator[] = [
        {
            pluginType: "unknown",
            pluginId: "testPlugin",
            label: "Test plugin",
            tags: [],
            parameterSpecification: {},
            portSpecification: {
                type: "count",
                minInputPorts: 0,
            },
            inputsCanBeSwitched: false,
        },
    ];

    interface RuleEditorModelOptions {
        initialRuleNodes?: IRuleOperatorNode[];
        operatorList?: IRuleOperator[];
        operatorSpec?: Map<string, Map<string, IParameterSpecification>>;
        validateConnection?: (
            fromRuleOperatorNode: RuleEditorValidationNode,
            toRuleOperatorNode: RuleEditorValidationNode,
            targetPortIdx: number,
        ) => boolean;
        stickyNotes?: StickyNote[];
        contextOverrides?: Partial<RuleEditorContextProps>;
        instanceId?: string;
        wrapModel?: (model: React.JSX.Element) => React.JSX.Element;
        children?: React.ReactNode;
    }

    const ruleEditorModel = async ({
        initialRuleNodes = [],
        operatorList = ruleOperatorList,
        operatorSpec = new Map(),
        validateConnection = () => true,
        stickyNotes = [],
        contextOverrides = {},
        instanceId = "id",
        wrapModel = (model) => model,
        children,
    }: RuleEditorModelOptions = {}) => {
        // Remove previously mounted components (needed if called multiple times in the same test)
        cleanup();
        modelContext = undefined;
        const ruleModel = await act(async () => {
            return renderWrapper(
                <RuleEditorContext.Provider
                    value={{
                        projectId: "testProject",
                        editedItem: {},
                        operatorList: operatorList,
                        editedItemLoading: false,
                        operatorListLoading: false,
                        initialRuleOperatorNodes: initialRuleNodes,
                        stickyNotes,
                        saveRule: (ruleOperatorNodes): RuleSaveResult => {
                            savedRuleOperatorNodes = ruleOperatorNodes;
                            return { success: true };
                        },
                        convertRuleOperatorToRuleNode: utils.defaults.convertRuleOperatorToRuleNode,
                        operatorSpec,
                        validateConnection,
                        instanceId,
                        datasetCharacteristics: new Map(),
                        partialAutoCompletion: () => async () => undefined,
                        saveInitiallyEnabled: false,
                        ...contextOverrides,
                    }}
                >
                    <ReactFlowProvider>
                        {wrapModel(
                            <RuleEditorModel>
                                <>
                                    <RuleEditorModelTestComponent />
                                    {children}
                                </>
                            </RuleEditorModel>,
                        )}
                    </ReactFlowProvider>
                </RuleEditorContext.Provider>,
            );
        });
        await waitFor(() => {
            expect(modelContext?.initializing).toBe(false);
        });
        return ruleModel;
    };

    afterEach(() => {
        modelContext = undefined;
    });

    interface NodeProps {
        nodeId: string;
        inputs?: (string | undefined)[];
        pluginId?: string;
        pluginType?: IRuleOperator["pluginType"];
        portSpecification?: IPortSpecification;
        position?: XYPosition;
        parameters?: RuleOperatorNodeParameters;
    }
    const nodeDefaultPosition = { x: 0, y: 0 };
    const defaultParameters = {
        "param A": "Value A",
        "param B": "Value B",
    };

    const node = ({
        nodeId,
        inputs = [],
        pluginId = "testPlugin",
        pluginType = "unknown",
        portSpecification = { type: "count", minInputPorts: 1 },
        position = nodeDefaultPosition,
        parameters = defaultParameters,
    }: NodeProps): IRuleOperatorNode => {
        return ruleTestHelper.createRuleOperatorNode({
            nodeId,
            parameters,
            label: nodeId,
            inputs,
            pluginId,
            pluginType,
            portSpecification,
            position,
            tags: undefined,
        });
    };

    const parameterSpecification = (paramId: string): IParameterSpecification => {
        return {
            advanced: false,
            defaultValue: "",
            label: paramId,
            required: false,
            type: "textField",
            orderIdx: 1,
        };
    };

    const operator = (
        pluginId: string,
        minInputPorts: number = 1,
        pluginType: IRuleOperator["pluginType"] = "unknown",
    ): IRuleOperator => {
        return {
            label: pluginId,
            parameterSpecification: {
                "param A": parameterSpecification("param A"),
                "param B": parameterSpecification("param B"),
            },
            pluginId: pluginId,
            pluginType,
            portSpecification: {
                type: "count",
                minInputPorts: minInputPorts,
            },
            tags: [],
            inputsCanBeSwitched: false,
        };
    };

    const createClipboardStore = () => {
        const values = new Map<string, string>();
        return {
            clipboardData: {
                setData: jest.fn((type: string, value: string) => {
                    values.set(type, value);
                }),
                getData: jest.fn((type: string) => values.get(type) ?? ""),
            },
            readTask: (): RuleClipboardTask => JSON.parse(values.get("text/plain") ?? "{}").task,
        };
    };

    const dispatchClipboardEvent = async (
        type: "copy" | "paste",
        clipboardData: { setData?: (type: string, value: string) => void; getData?: (type: string) => string },
    ) => {
        const eventTarget = document.createElement("div");
        document.body.appendChild(eventTarget);
        const event = new Event(type, { bubbles: true }) as Event & {
            clipboardData: typeof clipboardData;
            preventDefault: jest.Mock;
        };
        Object.defineProperty(event, "clipboardData", {
            value: clipboardData,
        });
        event.preventDefault = jest.fn();
        await act(async () => {
            eventTarget.dispatchEvent(event);
        });
        eventTarget.remove();
        return event;
    };

    const ruleBlockPort = (
        id: string,
        label: string,
        displayOrder: number,
        description: string = "",
        deprecated: boolean = false,
    ): RuleBlockPort => ({
        id,
        label,
        description,
        displayOrder,
        deprecated,
    });

    const ruleBlockInputPortNodeMetaData = (port: RuleBlockPort) => ({
        label: port.label,
        description: port.description,
        tags: [String(port.displayOrder)],
    });

    const copySelectedNodesToClipboard = async ({
        initialRuleNodes,
        operatorList,
        selectedNodeIds,
        instanceId,
        editedItemId,
        extendClipboardCopy,
    }: {
        initialRuleNodes: IRuleOperatorNode[];
        operatorList: IRuleOperator[];
        selectedNodeIds: string[];
        instanceId: string;
        editedItemId?: string;
        extendClipboardCopy?: (task: RuleClipboardTask, nodeIds: string[]) => unknown;
    }) => {
        const clipboardStore = createClipboardStore();
        await ruleEditorModel({
            initialRuleNodes,
            operatorList,
            instanceId,
            contextOverrides: {
                editedItemId,
                extendClipboardCopy,
            },
        });

        act(() => {
            selectIds("node", selectedNodeIds);
        });

        const copyEvent = await dispatchClipboardEvent("copy", clipboardStore.clipboardData);
        expect(copyEvent.preventDefault).toHaveBeenCalled();
        return clipboardStore;
    };

    const mountRuleBlockClipboardDestination = async ({
        clipboardStore,
        currentTaskId,
        existingPorts = [],
        instanceId,
        operatorList = [operator("inputPort", 0, "InputPortOperator"), operator("concat", 1, "TransformOperator")],
    }: {
        clipboardStore: ReturnType<typeof createClipboardStore>;
        currentTaskId: string;
        existingPorts?: RuleBlockPort[];
        instanceId: string;
        operatorList?: IRuleOperator[];
    }) => {
        let externalPorts = [...existingPorts];
        let generatedPortCounter = 0;

        await ruleEditorModel({
            operatorList,
            operatorSpec: new Map(),
            validateConnection: () => true,
            instanceId,
            contextOverrides: {
                prepareClipboardPaste: (task: RuleClipboardTask): PreparedClipboardPaste => {
                    const preparedPaste = ruleBlockPasteUtils.prepareRuleBlockClipboardPaste(task, {
                        currentProjectId: "testProject",
                        currentTaskId,
                        existingPorts: externalPorts,
                        createInputPortId: () => `generatedPort${++generatedPortCounter}`,
                        inputPortNodeMetaData: ruleBlockInputPortNodeMetaData,
                    });
                    if (preparedPaste.createdPorts.length === 0) {
                        return {
                            taskData: preparedPaste.taskData,
                        };
                    }
                    const previousPorts = [...externalPorts];
                    const nextPorts = [...externalPorts, ...preparedPaste.createdPorts];
                    return {
                        taskData: preparedPaste.taskData,
                        externalChange: {
                            do: () => {
                                externalPorts = nextPorts;
                            },
                            undo: () => {
                                externalPorts = previousPorts;
                            },
                        },
                    };
                },
            },
        });

        const pasteEvent = await dispatchClipboardEvent("paste", clipboardStore.clipboardData);
        return {
            pasteEvent,
            currentExternalPorts: () => [...externalPorts],
        };
    };

    const checkAfterUndo = (moreToUndo: boolean = false) => {
        expect(currentContext().canRedo).toBe(true);
        expect(currentContext().canUndo).toBe(moreToUndo);
    };

    const checkAfterChange = () => {
        expect(currentContext().canRedo).toBe(false);
        expect(currentContext().canUndo).toBe(true);
    };

    const stickyNoteNodeBootstrap = async (stickyNote = "note") => {
        const noteNode: StickyNote = {
            id: modelUtils.freshNodeId("sticky"),
            content: stickyNote,
            position: { x: 50, y: 120, width: DEFAULT_NODE_WIDTH, height: DEFAULT_NODE_HEIGHT },
            color: "#000000",
        };
        await ruleEditorModel({ stickyNotes: [noteNode] });
    };

    const allStickyNodes = () => currentContext().nodes.filter((node) => node.type === LINKING_NODE_TYPES.stickynote);

    /** Test UNDO and REDO behavior. The last check is always the current state. Each check before tests the states
     *  going back in time with every UNDO. Same checks are repeated going forwards with REDO.
     **/
    const checkUndoAndRedo = (...checks: (() => any)[]) => {
        if (checks.length === 0) {
            return;
        }
        // Check current state
        checks[checks.length - 1]();
        // Check UNDO and REDO twice in a row
        for (let i = 0; i < 2; i++) {
            // UNDO until we are at the first check state
            for (let i = checks.length - 2; i >= 0; i--) {
                act(() => {
                    currentContext().undo();
                });
                checks[i]();
                checkAfterUndo(i > 0);
            }

            // REDO
            for (let i = 1; i < checks.length; i++) {
                act(() => {
                    currentContext().redo();
                });
                checks[i]();
            }
        }
    };

    it("should load an empty internal model", async () => {
        await ruleEditorModel();
        expect(currentContext().canUndo).toBe(false);
        expect(currentContext().canRedo).toBe(false);
        expect(currentContext().elements).toHaveLength(0);
        expect(currentContext().ruleOperatorNodes()).toHaveLength(0);
    });

    it("should load initial rule nodes into the internal model", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "node A", portSpecification: { type: "count", minInputPorts: 0 } }),
                node({ nodeId: "node B", inputs: ["node A"] }),
            ],
            operatorList: [operator("pluginA", 0)],
        });
        // 2 nodes and 1 edge
        await waitFor(async () => {
            expect(currentContext().elements).toHaveLength(3);
            expect(currentContext().ruleOperatorNodes()).toHaveLength(2);
            expect(currentContext().ruleOperatorNodes()[1].inputs).toStrictEqual(["node A"]);
        });
    });

    it("should keep node menus in rule-only layout when the editor is not read-only", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "node A", pluginId: "pluginA", portSpecification: { type: "count", minInputPorts: 0 } }),
            ],
            operatorList: [operator("pluginA", 0)],
            contextOverrides: {
                showRuleOnly: true,
            },
        });

        await waitFor(() => {
            expect(nodeById("node A").data.menuButtons).toBeTruthy();
        });
    });

    it("should hide node menus in read-only mode", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "node A", pluginId: "pluginA", portSpecification: { type: "count", minInputPorts: 0 } }),
            ],
            operatorList: [operator("pluginA", 0)],
            contextOverrides: {
                readOnlyMode: true,
            },
        });

        await waitFor(() => {
            expect(nodeById("node A").data.menuButtons).toBeUndefined();
        });
    });

    it("should add new nodes and undo & redo", async () => {
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "pluginA" }), node({ nodeId: "node B", inputs: ["pluginA"] })],
            operatorList: [operator("pluginA")],
        });
        const checkBeforeAdd = () => {
            expect(currentContext().elements).toHaveLength(3);
            expect(
                currentContext()
                    .elements.map((e) => e.id)
                    .sort((left, right) => (left < right ? 1 : -1)),
            ).toStrictEqual(["pluginA", "node B", "1"]);
        };
        await waitFor(checkBeforeAdd);

        // Add nodes
        const position = { x: 5, y: 10 };
        act(() => {
            currentContext().executeModelEditOperation.addNode(operator("pluginA"), position);
            currentContext().executeModelEditOperation.addNode(operator("pluginA"), position);
        });
        const checkAfterAddedNodes = () => {
            checkAfterChange();
            // 4 nodes, 1 edge
            expect(currentContext().elements).toHaveLength(5);
            checkAfterChange();
            expect(
                currentContext()
                    .ruleOperatorNodes()
                    .map((node) => node.nodeId),
            ).toStrictEqual(["pluginA", "node B", "pluginA_2", "pluginA_3"]);
            expect(
                modelUtils.asNode(currentContext().elements.find((n) => n.id === "pluginA_2"))!!.position,
            ).toStrictEqual(position);
            expect(currentContext().ruleOperatorNodes()[2].position).toStrictEqual(position);
        };
        checkAfterAddedNodes();

        checkUndoAndRedo(checkBeforeAdd, checkAfterAddedNodes);
    });

    it("should retain the supplied flow position in model history", async () => {
        await ruleEditorModel({ operatorList: [operator("pluginA")] });

        const dropPosition = { x: 50, y: 60 };
        await act(async () => {
            execute().startChangeTransaction();
            execute().addNodeByPlugin("unknown", "pluginA", dropPosition);
        });

        checkUndoAndRedo(
            () => expect(currentOperatorNodes()).toHaveLength(0),
            () => expect(currentOperatorNodes()).toMatchObject([{ position: { x: 50, y: 60 } }]),
        );
    });

    it("should change style and undo & redo", async () => {
        await stickyNoteNodeBootstrap();
        //the default style object created by Color package for color #000000 supplied
        const defaultStyle = {
            backgroundColor: "rgb(194, 194, 194)",
            borderColor: "#000000",
            color: "#000",
        };
        const checkBeforeChange = () => {
            const node = allStickyNodes()[0];
            expect(node.data.style).toEqual(defaultStyle);
            return node;
        };
        const node = await waitFor(checkBeforeChange);

        const checkAfterChange = () => {
            expect(modelUtils.nodeById(currentContext().elements, node.id)!!.data.style).not.toStrictEqual(
                defaultStyle,
            );
        };
        act(() => {
            currentContext().executeModelEditOperation.changeStickyNodeProperties(node.id, "#fee2f1");
        });
        checkAfterChange();

        checkUndoAndRedo(checkBeforeChange, checkAfterChange);
    });

    it("should change node text content and undo & redo", async () => {
        const stickyNote = "# Testing... 1 2 3...";
        await stickyNoteNodeBootstrap(stickyNote);
        const checkBeforeChange: () => Promise<RuleEditorNode> = async () => {
            return await waitFor(() => {
                const node = allStickyNodes()[0];
                expect(node.data.businessData.stickyNote).toStrictEqual(stickyNote);
                return node;
            });
        };
        const node = await checkBeforeChange();
        const newContent = "**new Content**";
        const checkAfterChange = () => {
            expect(modelUtils.nodeById(currentContext().elements, node.id)!!.data.businessData.stickyNote).toEqual(
                newContent,
            );
        };
        act(() => {
            currentContext().executeModelEditOperation.changeStickyNodeProperties(node.id, "#000", newContent);
        });
        checkAfterChange();

        checkUndoAndRedo(checkBeforeChange, checkAfterChange);
    });

    it("should change size and undo & redo", async () => {
        await stickyNoteNodeBootstrap();
        const defaultNodeDimensions = { width: DEFAULT_NODE_WIDTH, height: DEFAULT_NODE_HEIGHT };
        const node = allStickyNodes()[0];
        const checkBeforeChange = () => {
            expect(node.data.nodeDimensions).toEqual(defaultNodeDimensions);
        };
        await waitFor(checkBeforeChange);
        const randomNewNodeDimensions = { width: DEFAULT_NODE_WIDTH + 30, height: DEFAULT_NODE_HEIGHT + 10 };
        const checkAfterChange = () => {
            expect(modelUtils.nodeById(currentContext().elements, node.id)!!.data.nodeDimensions).toEqual(
                randomNewNodeDimensions,
            );
        };
        act(() => {
            currentContext().executeModelEditOperation.changeSize(node.id, randomNewNodeDimensions);
        });
        checkAfterChange();

        checkUndoAndRedo(checkBeforeChange, checkAfterChange);
    });

    it("should delete nodes and undo & redo", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA" }),
                node({ nodeId: "nodeB", inputs: ["nodeA"] }),
                node({ nodeId: "nodeC", inputs: ["nodeA", "nodeB"] }),
            ],
            operatorList: [operator("pluginA")],
        });
        const checkBeforeDelete = () => {
            // 3 nodes, 3 edges
            expect(currentContext().elements).toHaveLength(6);
        };
        await waitFor(checkBeforeDelete);

        // Delete node
        act(() => {
            currentContext().executeModelEditOperation.deleteNode("nodeA");
        });
        const checkAfterDelete = () => {
            checkAfterChange();
            // 1 node and 2 edges removed
            expect(currentContext().elements).toHaveLength(3);
            expect(
                currentContext()
                    .ruleOperatorNodes()
                    .map((node) => node.nodeId),
            ).toStrictEqual(["nodeB", "nodeC"]);
        };
        checkAfterDelete();

        checkUndoAndRedo(checkBeforeDelete, checkAfterDelete);
    });

    it("should move a node and undo & redo", async () => {
        await ruleEditorModel({ initialRuleNodes: [], operatorList: [operator("pluginA")] });
        const startPosition = { x: 2, y: 4 };
        act(() => {
            currentContext().executeModelEditOperation.addNode(operator("pluginA"), startPosition);
        });
        const nodeId = currentContext().elements[0].id;
        const checkBeforeMove = () => {
            expect(modelUtils.nodeById(currentContext().elements, nodeId)!!.position).toStrictEqual(startPosition);
        };
        await waitFor(checkBeforeMove);

        // Move node
        const newPosition = { x: 100, y: 102 };
        act(() => {
            moveNode(nodeId, newPosition);
        });
        const checkAfterMove = () => {
            checkAfterChange();
            expect(nodeById(nodeId).position).toStrictEqual(newPosition);
            expect(currentContext().ruleOperatorNodes()[0].position).toStrictEqual(newPosition);
        };
        checkAfterMove();

        // UNDO
        act(() => {
            currentContext().undo();
        });
        checkAfterUndo(true);
        checkBeforeMove();

        // REDO
        act(() => {
            currentContext().redo();
        });
        checkAfterMove();
        currentContext().saveRule();
        expect(savedRuleOperatorNodes).toHaveLength(1);
        expect(savedRuleOperatorNodes[0].position).toBe(newPosition);
    });

    it("should move multiple nodes in one undoable edit", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA", position: { x: 1, y: 2 } }),
                node({ nodeId: "nodeB", inputs: ["nodeA"], position: { x: 2, y: 3 } }),
                node({ nodeId: "nodeC", position: { x: 3, y: 4 } }),
            ],
            operatorList: [operator("pluginA")],
        });
        const checkPositions = (data: [string, number, number][]) => {
            expect(currentOperatorNodes().map((n) => ({ pos: n.position, id: n.nodeId }))).toStrictEqual(
                data.map((d) => ({ id: `node${d[0]}`, pos: { x: d[1], y: d[2] } })),
            );
        };
        const beforeUpdateCheck = () => {
            checkPositions([
                ["A", 1, 2],
                ["B", 2, 3],
                ["C", 3, 4],
            ]);
        };
        beforeUpdateCheck();
        act(() => {
            execute().moveNodePositions(
                new Map([
                    ["nodeA", { x: 6, y: 12 }],
                    ["nodeC", { x: 8, y: 14 }],
                ]),
            );
        });
        const afterUpdateCheck = () => {
            checkPositions([
                ["A", 6, 12],
                ["B", 2, 3],
                ["C", 8, 14],
            ]);
        };
        afterUpdateCheck();

        checkUndoAndRedo(beforeUpdateCheck, afterUpdateCheck);
    });

    it("should change node parameters and undo & redo", async () => {
        await ruleEditorModel({ initialRuleNodes: [node({ nodeId: "nodeA" })], operatorList: [operator("pluginA")] });
        const checkParameters = (expectedParameterValues: string[] = ["Value A", "Value B"]) => {
            expect(currentOperatorNodes()[0].parameters).toStrictEqual({
                "param A": expectedParameterValues[0],
                "param B": expectedParameterValues[1],
            });
        };
        checkParameters();

        // Change parameters
        act(() => {
            currentContext().executeModelEditOperation.changeNodeParameter("nodeA", "param A", "A");
            currentContext().executeModelEditOperation.changeNodeParameter("nodeA", "param A", "A2");
            // Changing another parameter should trigger a new transaction
            currentContext().executeModelEditOperation.changeNodeParameter("nodeA", "param B", "B");
            currentContext().executeModelEditOperation.changeNodeParameter("nodeA", "param B", "B2");
            // This should again trigger a new transaction
            moveNode("nodeA", { x: 1, y: 1 });
        });
        act(() => {
            currentContext().executeModelEditOperation.changeNodeParameter("nodeA", "param B", "B3");
            currentContext().executeModelEditOperation.changeNodeParameter("nodeA", "param A", "A3");
        });
        checkParameters(["A3", "B3"]);

        const expectedValueHistory = [
            ["Value A", "Value B"],
            ["A2", "Value B"],
            ["A2", "B2"],
            ["A2", "B2"], // Moving the node leaves its parameters unchanged.
            ["A2", "B3"],
            ["A3", "B3"],
        ];
        // UNDO
        for (let i = expectedValueHistory.length - 1; i > 0; i--) {
            expect(currentContext().canUndo);
            checkParameters(expectedValueHistory[i]);
            act(() => {
                currentContext().undo();
            });
            checkAfterUndo(i > 1);
            checkParameters(expectedValueHistory[i - 1]);
        }

        // REDO
        for (let i = 0; i < expectedValueHistory.length - 1; i++) {
            expect(currentContext().canRedo);
            checkParameters(expectedValueHistory[i]);
            act(() => {
                currentContext().redo();
            });
            checkParameters(expectedValueHistory[i + 1]);
        }
        checkAfterChange();
    });

    it("should execute external rule model changes and undo & redo them", async () => {
        await ruleEditorModel({ initialRuleNodes: [node({ nodeId: "nodeA" })], operatorList: [operator("pluginA")] });
        let externalState = "initial";

        const checkBeforeChange = () => {
            expect(externalState).toBe("initial");
            expect(currentContext().canUndo).toBe(false);
        };
        checkBeforeChange();

        act(() => {
            currentContext().executeModelEditOperation.startChangeTransaction();
            currentContext().executeExternalRuleModelChange({
                do: () => {
                    externalState = "updated";
                },
                undo: () => {
                    externalState = "initial";
                },
            });
        });

        const checkAfterChange = () => {
            expect(externalState).toBe("updated");
            expect(currentContext().canUndo).toBe(true);
            expect(currentContext().canRedo).toBe(false);
        };
        checkAfterChange();

        checkUndoAndRedo(checkBeforeChange, checkAfterChange);
    });

    it("should execute external rule model changes in the same transaction as canvas changes", async () => {
        await ruleEditorModel({ initialRuleNodes: [node({ nodeId: "nodeA" })], operatorList: [operator("pluginA")] });
        let externalState = "present";

        const checkBeforeDelete = () => {
            expect(currentContext().elements).toHaveLength(1);
            expect(externalState).toBe("present");
        };
        checkBeforeDelete();

        act(() => {
            currentContext().executeModelEditOperation.startChangeTransaction();
            currentContext().executeModelEditOperation.deleteNode("nodeA");
            currentContext().executeExternalRuleModelChange({
                do: () => {
                    externalState = "deleted";
                },
                undo: () => {
                    externalState = "present";
                },
            });
        });

        const checkAfterDelete = () => {
            expect(currentContext().elements).toHaveLength(0);
            expect(externalState).toBe("deleted");
            expect(currentContext().canUndo).toBe(true);
            expect(currentContext().canRedo).toBe(false);
        };
        checkAfterDelete();

        checkUndoAndRedo(checkBeforeDelete, checkAfterDelete);
    });

    it("should update node metadata without changing parameters and undo & redo", async () => {
        await ruleEditorModel({ initialRuleNodes: [node({ nodeId: "nodeA" })], operatorList: [operator("pluginA")] });

        const checkBeforeUpdate = () => {
            const canvasNode = nodeById("nodeA");
            expect(canvasNode.data.businessData.originalRuleOperatorNode?.label).toBe("nodeA");
            expect(canvasNode.data.businessData.originalRuleOperatorNode?.description).toBeUndefined();
            expect(canvasNode.data.businessData.originalRuleOperatorNode?.tags).toBeUndefined();
            expect(currentOperatorNodes()[0].parameters).toStrictEqual(defaultParameters);
        };
        checkBeforeUpdate();

        act(() => {
            currentContext().updateRuleOperatorNodeMetaData(["nodeA"], () => ({
                label: "Updated node label",
                description: "Updated node description",
                tags: ["Rule block"],
            }));
        });

        const checkAfterUpdate = () => {
            const canvasNode = nodeById("nodeA");
            expect(canvasNode.data.businessData.originalRuleOperatorNode?.label).toBe("Updated node label");
            expect(canvasNode.data.businessData.originalRuleOperatorNode?.description).toBe("Updated node description");
            expect(canvasNode.data.businessData.originalRuleOperatorNode?.tags).toStrictEqual(["Rule block"]);
            expect(currentOperatorNodes()[0].label).toBe("Updated node label");
            expect(currentOperatorNodes()[0].description).toBe("Updated node description");
            expect(currentOperatorNodes()[0].tags).toStrictEqual(["Rule block"]);
            expect(currentOperatorNodes()[0].parameters).toStrictEqual(defaultParameters);
            checkAfterChange();
        };
        checkAfterUpdate();

        checkUndoAndRedo(checkBeforeUpdate, checkAfterUpdate);
    });

    it("should save rule parameters correctly", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({
                    nodeId: "nodeA",
                    parameters: {
                        "param A": "just a string",
                        "param B": {
                            label: "with label",
                            value: "0",
                        },
                    },
                }),
            ],
            operatorList: [operator("pluginA")],
        });
        act(() => {
            currentContext().executeModelEditOperation.changeNodeParameter("nodeA", "param A", "still a string");
        });
        currentContext().saveRule();
        expect(savedRuleOperatorNodes).toHaveLength(1);
        expect(savedRuleOperatorNodes[0].parameters).toStrictEqual({
            "param A": "still a string",
            "param B": "0",
        });
    });

    it("disables Save until all pending operator insertions finish", async () => {
        const operatorWithLabelledDefault = (pluginId: string): IRuleOperator => ({
            ...operator(pluginId),
            parameterSpecification: {
                choice: {
                    ...parameterSpecification("choice"),
                    defaultValue: "default",
                    autoCompletion: {
                        allowOnlyAutoCompletedValues: true,
                        autoCompleteValueWithLabels: true,
                        autoCompletionDependsOnParameters: [],
                    },
                },
            },
        });
        const i18n = createInstance();
        await i18n.init({ lng: "en", resources: { en: { translation: englishTranslations } } });
        const save = jest.fn(() => ({ success: true }));
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "nodeA", position: { x: 0, y: 0 } })],
            operatorList: [operatorWithLabelledDefault("first"), operatorWithLabelledDefault("second")],
            contextOverrides: { saveRule: save },
            wrapModel: (model) => <I18nextProvider i18n={i18n}>{model}</I18nextProvider>,
            children: <RuleEditorToolbar />,
        });
        const saveButton = () => screen.getByRole("button", { name: "Save" });
        const requestUrl = (pluginId: string) => coreApi(`/ruleOperatorPlugins/${pluginId}`);
        act(() => moveNode("nodeA", { x: 30, y: 30 }));
        expect(saveButton()).toBeEnabled();

        act(() => {
            execute().addNodeByPlugin("unknown", "first", { x: 100, y: 30 });
            execute().addNodeByPlugin("unknown", "second", { x: 200, y: 30 });
        });
        checkRequestMade(requestUrl("first"));
        checkRequestMade(requestUrl("second"));
        expect(saveButton()).toHaveAttribute("aria-disabled", "true");
        fireEvent.mouseEnter(saveButton().closest(`.${CLASSPREFIX}-tooltip__wrapper`)!);
        expect(await screen.findByText("Save is disabled because an update is pending.")).toBeVisible();

        await act(async () => {
            expect(await currentContext().saveRule()).toBe(false);
            expect(save).not.toHaveBeenCalled();
            moveNode("nodeA", { x: 60, y: 30 });
            mockAxiosResponse(requestUrl("first"), {
                data: { properties: { choice: { value: { value: "default", label: "Default choice" } } } },
            });
        });
        expect(saveButton()).toHaveAttribute("aria-disabled", "true");
        expect(
            currentContext()
                .ruleOperatorNodes()
                .map(({ pluginId }) => pluginId),
        ).toContain("first");

        await act(async () => mockAxiosResponse(requestUrl("second"), mockedAxiosError(400)));
        expect(saveButton()).toBeEnabled();
        await act(async () => fireEvent.click(saveButton()));
        expect(save).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledWith(
            expect.arrayContaining([
                expect.objectContaining({ nodeId: "nodeA", position: { x: 60, y: 30 } }),
                expect.objectContaining({ pluginId: "first", parameters: { choice: "default" } }),
                expect.objectContaining({ pluginId: "second", parameters: { choice: "default" } }),
            ]),
            [],
        );
    });

    it.each([true, false])("blocks model edits during save and unlocks after success=%s", async (success) => {
        let finishSave: (result: RuleSaveResult) => void = () => {};
        const saveResult = new Promise<RuleSaveResult>((resolve) => {
            finishSave = resolve;
        });
        const save = jest.fn(() => saveResult);
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "nodeA", position: { x: 0, y: 0 } })],
            contextOverrides: { saveRule: save },
        });
        const submittedPosition = { x: 45, y: 45 };
        const laterPosition = { x: 90, y: 90 };
        act(() => {
            moveNode("nodeA", submittedPosition);
        });
        let saving: Promise<boolean> | boolean = false;
        act(() => {
            saving = currentContext().saveRule();
        });
        expect(currentContext().isReadOnly()).toBe(true);
        const externalChange = jest.fn();
        await act(async () => {
            moveNode("nodeA", laterPosition);
            currentContext().executeExternalRuleModelChange({ do: externalChange, undo: jest.fn() });
            expect(currentContext().undo()).toBe(false);
            expect(await currentContext().saveRule()).toBe(false);
        });
        expect(externalChange).not.toHaveBeenCalled();
        expect(save).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledWith([expect.objectContaining({ position: submittedPosition })], []);
        expect(nodeById("nodeA").position).toEqual(submittedPosition);

        await act(async () => {
            finishSave({ success });
            expect(await saving).toBe(success);
        });
        expect(currentContext().isReadOnly()).toBe(false);
        expect(currentContext().unsavedChanges).toBe(!success);
        act(() => {
            moveNode("nodeA", laterPosition);
        });
        expect(nodeById("nodeA").position).toEqual(laterPosition);
    });

    it("preserves parameter undo history when a change arrives during save", async () => {
        let finishSave: (result: RuleSaveResult) => void;
        const saveResult = new Promise<RuleSaveResult>((resolve) => {
            finishSave = resolve;
        });
        const InlineParameters = () => {
            const content = React.useContext(RuleEditorModelContext).nodes[0]?.data.content;
            return <>{typeof content === "function" && content({})}</>;
        };
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "nodeA" })],
            operatorSpec: new Map([["testPlugin", new Map([["param A", parameterSpecification("param A")]])]]),
            contextOverrides: { saveRule: () => saveResult },
            children: <InlineParameters />,
        });
        const input = screen.getByRole("textbox");
        fireEvent.change(input, { target: { value: "submitted" } });
        let saving: ReturnType<RuleEditorModelContextProps["saveRule"]>;
        act(() => {
            saving = currentContext().saveRule();
        });
        expect(input).toHaveAttribute("readonly");
        act(() => execute().changeNodeParameter("nodeA", "param A", "late change"));
        await act(async () => {
            finishSave({ success: true });
            await saving;
        });
        expect(currentOperatorNodes()[0].parameters["param A"]).toBe("submitted");
        act(() => {
            currentContext().undo();
        });
        expect(currentOperatorNodes()[0].parameters["param A"]).toBe("Value A");
        expect(screen.getByRole("textbox")).not.toHaveAttribute("readonly");
    });

    it("should keep undo history after saving and track the saved state marker", async () => {
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "nodeA", position: { x: 1, y: 2 } })],
            operatorList: [operator("pluginA")],
        });

        act(() => {
            moveNode("nodeA", { x: 10, y: 20 });
        });
        expect(currentContext().unsavedChanges).toBe(true);

        await act(async () => {
            await currentContext().saveRule();
        });
        expect(currentContext().canUndo).toBe(true);
        expect(currentContext().unsavedChanges).toBe(false);
        expect(currentContext().savedStatePosition).toBe("current");

        act(() => {
            currentContext().undo();
        });
        expect(nodeById("nodeA").position).toStrictEqual({ x: 1, y: 2 });
        expect(currentContext().canRedo).toBe(true);
        expect(currentContext().unsavedChanges).toBe(true);
        expect(currentContext().savedStatePosition).toBe("before");

        act(() => {
            currentContext().redo();
        });
        expect(nodeById("nodeA").position).toStrictEqual({ x: 10, y: 20 });
        expect(currentContext().unsavedChanges).toBe(false);
        expect(currentContext().savedStatePosition).toBe("current");
    });

    it("should replace highlighted nodes without changing previous canvas snapshots", async () => {
        const saveRule = jest
            .fn<RuleSaveResult, []>()
            .mockReturnValueOnce({ success: false, nodeErrors: [{ nodeId: "nodeA" }] })
            .mockReturnValueOnce({ success: false, nodeErrors: [{ nodeId: "nodeB" }] })
            .mockReturnValueOnce({ success: true });
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "nodeA" }), node({ nodeId: "nodeB" })],
            contextOverrides: { saveRule },
        });

        const originalNode = nodeById("nodeA");
        await act(async () => {
            await currentContext().saveRule();
        });
        const highlightedNodeA = nodeById("nodeA");
        expect(highlightedNodeA.data.intent).toBe("danger");
        expect(originalNode.data.intent).toBeUndefined();

        await act(async () => {
            await currentContext().saveRule();
        });
        const highlightedNodeB = nodeById("nodeB");
        expect(nodeById("nodeA").data.intent).toBeUndefined();
        expect(highlightedNodeA.data.intent).toBe("danger");
        expect(highlightedNodeB.data.intent).toBe("danger");

        await act(async () => {
            await currentContext().saveRule();
        });
        expect(nodeById("nodeB").data.intent).toBeUndefined();
        expect(highlightedNodeB.data.intent).toBe("danger");
        expect(currentContext().canUndo).toBe(false);
    });

    it("should replace the evaluation root node when starting and stopping its animation", async () => {
        const EvaluationControls = ({ children }: React.PropsWithChildren) => {
            const [running, setRunning] = React.useState(false);
            return (
                <RuleEditorEvaluationContext.Provider
                    value={{
                        ...ruleEditorEvaluationContextDefaultValue,
                        evaluationRootNode: () => "nodeA",
                        evaluationRunning: running,
                    }}
                >
                    <button type="button" onClick={() => setRunning((value) => !value)}>
                        Toggle evaluation
                    </button>
                    {children}
                </RuleEditorEvaluationContext.Provider>
            );
        };
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "nodeA" }), node({ nodeId: "nodeB" })],
            wrapModel: (model) => <EvaluationControls>{model}</EvaluationControls>,
        });

        const originalRoot = nodeById("nodeA");
        const otherNode = nodeById("nodeB");
        const toggle = screen.getByRole("button", { name: "Toggle evaluation" });
        fireEvent.click(toggle);
        const animatedRoot = nodeById("nodeA");
        expect(animatedRoot.data.animated).toBe(true);
        expect(originalRoot.data.animated).toBeUndefined();
        expect(nodeById("nodeB")).toBe(otherNode);

        fireEvent.click(toggle);
        expect(nodeById("nodeA").data.animated).toBe(false);
        expect(animatedRoot.data.animated).toBe(true);
        expect(currentContext().unsavedChanges).toBe(false);
        expect(currentContext().canUndo).toBe(false);
    });

    it("should keep save warning messages after a successful save triggers a model reinitialization", async () => {
        cleanup();
        modelContext = undefined;
        const saveWarningMessage = "Unused input port warning";

        const StatefulRuleEditorModel = () => {
            const [editedItem, setEditedItem] = React.useState({ version: 0 });
            const [initialRuleOperatorNodes, setInitialRuleOperatorNodes] = React.useState<IRuleOperatorNode[]>([
                node({ nodeId: "nodeA", position: { x: 1, y: 2 } }),
            ]);

            return (
                <RuleEditorContext.Provider
                    value={{
                        projectId: "testProject",
                        editedItem,
                        operatorList: [operator("pluginA")],
                        editedItemLoading: false,
                        operatorListLoading: false,
                        initialRuleOperatorNodes,
                        stickyNotes: [],
                        saveRule: async (ruleOperatorNodes): Promise<RuleSaveResult> => {
                            setEditedItem({ version: 1 });
                            setInitialRuleOperatorNodes([...ruleOperatorNodes]);
                            return {
                                success: true,
                                warningMessages: [saveWarningMessage],
                            };
                        },
                        convertRuleOperatorToRuleNode: utils.defaults.convertRuleOperatorToRuleNode,
                        operatorSpec: new Map(),
                        validateConnection: () => true,
                        instanceId: "id",
                        datasetCharacteristics: new Map(),
                        partialAutoCompletion: () => async () => undefined,
                        saveInitiallyEnabled: false,
                    }}
                >
                    <ReactFlowProvider>
                        <RuleEditorModel>
                            <RuleEditorModelTestComponent />
                        </RuleEditorModel>
                    </ReactFlowProvider>
                </RuleEditorContext.Provider>
            );
        };

        await act(async () => {
            return renderWrapper(<StatefulRuleEditorModel />);
        });
        await waitFor(() => {
            expect(modelContext?.initializing).toBe(false);
        });

        await act(async () => {
            await currentContext().saveRule();
            await Promise.resolve();
            await new Promise((resolve) => setTimeout(resolve, 1));
        });

        expect(currentContext().saveWarningMessages).toStrictEqual([saveWarningMessage]);
    });

    it("should keep save warning messages when a save returns warnings and errors together", async () => {
        const saveWarningMessage = "Unused input port warning";
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "nodeA", position: { x: 1, y: 2 } })],
            operatorList: [operator("pluginA")],
            contextOverrides: {
                saveRule: (): RuleSaveResult => ({
                    success: false,
                    errorMessage: "Save failed",
                    warningMessages: [saveWarningMessage],
                    nodeErrors: [],
                }),
            },
        });

        await act(async () => {
            await currentContext().saveRule();
        });

        expect(currentContext().saveWarningMessages).toStrictEqual([saveWarningMessage]);
    });

    it("should reset to saved state without clearing undo and redo history when the saved marker is still available", async () => {
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "nodeA", position: { x: 1, y: 2 } })],
            operatorList: [operator("pluginA")],
        });

        act(() => {
            moveNode("nodeA", { x: 10, y: 20 });
        });
        await act(async () => {
            await currentContext().saveRule();
        });
        act(() => {
            moveNode("nodeA", { x: 100, y: 200 });
        });
        expect(currentContext().savedStatePosition).toBe("after");
        expect(currentContext().resetToSavedStateClearsHistory).toBe(false);

        await act(async () => {
            currentContext().resetToSavedState();
        });
        expect(nodeById("nodeA").position).toStrictEqual({ x: 10, y: 20 });
        expect(currentContext().savedStatePosition).toBe("current");
        expect(currentContext().canUndo).toBe(true);
        expect(currentContext().canRedo).toBe(true);

        act(() => {
            currentContext().undo();
        });
        expect(nodeById("nodeA").position).toStrictEqual({ x: 1, y: 2 });
        act(() => {
            currentContext().redo();
        });
        expect(nodeById("nodeA").position).toStrictEqual({ x: 10, y: 20 });
        act(() => {
            currentContext().redo();
        });
        expect(nodeById("nodeA").position).toStrictEqual({ x: 100, y: 200 });
    });

    it("should clear undo and redo history when resetting to a saved state that is no longer in history", async () => {
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "nodeA", position: { x: 1, y: 2 } })],
            operatorList: [operator("pluginA")],
        });

        act(() => {
            moveNode("nodeA", { x: 10, y: 20 });
        });
        await act(async () => {
            await currentContext().saveRule();
        });
        act(() => {
            currentContext().undo();
        });
        act(() => {
            moveNode("nodeA", { x: 50, y: 60 });
        });
        expect(currentContext().savedStatePosition).toBe("before");
        expect(currentContext().resetToSavedStateClearsHistory).toBe(true);

        await act(async () => {
            currentContext().resetToSavedState();
        });
        expect(nodeById("nodeA").position).toStrictEqual({ x: 10, y: 20 });
        expect(currentContext().savedStatePosition).toBe("current");
        expect(currentContext().canUndo).toBe(false);
        expect(currentContext().canRedo).toBe(false);
    });

    it("should delete multiple nodes and undo & redo", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA" }),
                node({ nodeId: "nodeB", inputs: ["nodeA"] }),
                node({ nodeId: "nodeC", inputs: ["nodeA", "nodeB"] }),
            ],
            operatorList: [operator("pluginA")],
        });
        const checkBeforeDelete = () => {
            expect(currentContext().elements).toHaveLength(6);
        };
        await waitFor(checkBeforeDelete);
        act(() => {
            currentContext().executeModelEditOperation.deleteNodes(["nodeA", "nodeC"]);
        });
        const checkAfterDelete = () => {
            checkAfterChange();
            expect(currentContext().elements).toHaveLength(1);
        };
        checkAfterDelete();

        checkUndoAndRedo(checkBeforeDelete, checkAfterDelete);
    });

    it("should copy and paste multiple nodes and undo & redo", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA" }),
                node({ nodeId: "nodeB", inputs: ["nodeA"] }),
                node({ nodeId: "nodeC", inputs: ["nodeA", "nodeB"] }),
            ],
        });
        const checkBeforeCopyAndPaste = () => {
            expect(currentContext().elements).toHaveLength(6);
        };
        await waitFor(checkBeforeCopyAndPaste);

        // Copy and paste first time
        act(() => {
            currentContext().executeModelEditOperation.copyAndPasteNodes(["nodeB", "nodeC"], { x: 10, y: 10 });
        });
        const checkAfterCopyAndPaste = () => {
            // 2 nodes and 1 edge added
            expect(currentContext().elements).toHaveLength(9);
            expect(new Set(currentOperatorNodes().map((op) => op.nodeId)).size).toBe(
                currentContext().ruleOperatorNodes().length,
            );
        };
        checkAfterCopyAndPaste();
        // Copy and paste second time
        act(() => {
            currentContext().executeModelEditOperation.startChangeTransaction();
            currentContext().executeModelEditOperation.copyAndPasteNodes(["nodeB", "nodeC"], { x: 20, y: 20 });
        });
        const checkAfterCopyAndPaste2nd = () => {
            checkAfterChange();
            // 2 nodes and 1 edge added
            expect(currentContext().elements).toHaveLength(12);
            expect(new Set(currentOperatorNodes().map((op) => op.nodeId)).size).toBe(
                currentContext().ruleOperatorNodes().length,
            );
        };
        checkAfterCopyAndPaste2nd();
        checkUndoAndRedo(checkBeforeCopyAndPaste, checkAfterCopyAndPaste, checkAfterCopyAndPaste2nd);
    });

    it("keeps surviving nodes and edges selected after deleting part of a selection", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA" }),
                node({ nodeId: "nodeB", inputs: ["nodeA"] }),
                node({ nodeId: "nodeC" }),
                node({ nodeId: "nodeD", inputs: ["nodeC"] }),
            ],
        });
        const survivingEdge = currentContext().edges.find(({ source }) => source === "nodeC")!;
        act(() => {
            selectIds(
                "node",
                currentContext().nodes.map(({ id }) => id),
            );
            selectIds(
                "edge",
                currentContext().edges.map(({ id }) => id),
            );
            execute().deleteNodes(["nodeA"]);
        });

        expect(currentContext().selection.node).toEqual(new Set(["nodeB", "nodeC", "nodeD"]));
        expect(currentContext().selection.edge).toEqual(new Set([survivingEdge.id]));
    });

    it("keeps a node selected when an edge with the same ID is removed", async () => {
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "1" }), node({ nodeId: "target", inputs: ["1"] })],
        });
        const [edge] = currentContext().edges;
        expect(edge.id).toBe("1");
        act(() => {
            selectIds("node", ["1"]);
            selectIds("edge", [edge.id]);
        });
        expect(currentContext().selection.edge).toEqual(new Set([edge.id]));
        act(() => execute().deleteSelection([], [edge.id]));
        expect(currentContext().selection.node).toEqual(new Set(["1"]));
        expect(currentContext().selection.edge.size).toBe(0);
    });

    it.each(["edge-only selection", "deleted selection"])(
        "warns when previous clipboard text is pasted after %s",
        async (selection) => {
            const clipboardStore = createClipboardStore();
            const i18n = createInstance();
            await i18n.init({ lng: "en", resources: { en: { translation: englishTranslations } } });
            const observeErrors = jest.fn();
            const CaptureErrors = ({ children }: React.PropsWithChildren) => {
                observeErrors(useSelector(errorSelector).errors);
                return <>{children}</>;
            };
            await ruleEditorModel({
                initialRuleNodes: [node({ nodeId: "nodeA" }), node({ nodeId: "nodeB", inputs: ["nodeA"] })],
                wrapModel: (model) => (
                    <I18nextProvider i18n={i18n}>
                        <CaptureErrors>{model}</CaptureErrors>
                    </I18nextProvider>
                ),
            });
            await dispatchClipboardEvent("paste", clipboardStore.clipboardData);
            expect(observeErrors).toHaveBeenLastCalledWith([]);

            clipboardStore.clipboardData.setData("text/plain", "1.");
            act(() => {
                if (selection === "edge-only selection") {
                    selectIds(
                        "edge",
                        currentContext().edges.map(({ id }) => id),
                    );
                } else {
                    selectIds("node", ["nodeA"]);
                    execute().deleteNodes(["nodeA"]);
                }
            });

            const copyEvent = await dispatchClipboardEvent("copy", clipboardStore.clipboardData);
            const beforePaste = currentContext();
            await dispatchClipboardEvent("paste", clipboardStore.clipboardData);

            expect(copyEvent.preventDefault).not.toHaveBeenCalled();
            expect(clipboardStore.clipboardData.getData("text/plain")).toBe("1.");
            expect(observeErrors).toHaveBeenLastCalledWith([
                expect.objectContaining({
                    message: "No rule data found in the clipboard.",
                    cause: null,
                    alternativeIntent: "warning",
                }),
            ]);
            expect(currentContext().elements).toBe(beforePaste.elements);
            expect(currentContext().canUndo).toBe(beforePaste.canUndo);
        },
    );

    it.each([
        ["unrelated JSON", { task: "Write a test" }, "No rule data found in the clipboard."],
        [
            "an invalid second node",
            {
                task: {
                    data: {
                        nodes: [
                            {
                                nodeId: "a",
                                pluginId: "pluginA",
                                pluginType: "unknown",
                                position: { x: 0, y: 0 },
                                inputHandleIds: [],
                            },
                            {
                                nodeId: "b",
                                pluginId: "pluginA",
                                pluginType: "unknown",
                                position: { y: 0 },
                                inputHandleIds: [],
                            },
                        ],
                        edges: [],
                    },
                },
            },
            "Cannot paste rule: task.data.nodes[1].position.x: expected a finite number.",
        ],
    ] as const)("warns about %s before preparing or recording an edit", async (_description, payload, message) => {
        const prepareClipboardPaste = jest.fn();
        const i18n = createInstance();
        await i18n.init({ lng: "en", resources: { en: { translation: englishTranslations } } });
        const Errors = () => (
            <output>
                {useSelector(errorSelector)
                    .errors.map((error) => error.message)
                    .join(" ")}
            </output>
        );
        await ruleEditorModel({
            contextOverrides: { prepareClipboardPaste },
            wrapModel: (model) => (
                <I18nextProvider i18n={i18n}>
                    {model}
                    <Errors />
                </I18nextProvider>
            ),
        });
        const clipboardStore = createClipboardStore();
        clipboardStore.clipboardData.setData("text/plain", JSON.stringify(payload));

        await dispatchClipboardEvent("paste", clipboardStore.clipboardData);

        expect(screen.getByText(message)).toBeInTheDocument();
        expect(currentContext().elements).toHaveLength(0);
        expect(currentContext().canUndo).toBe(false);
        expect(currentContext().unsavedChanges).toBe(false);
        expect(prepareClipboardPaste).not.toHaveBeenCalled();
    });

    it("should ignore rule-editor copy and paste shortcuts in read-only mode", async () => {
        const clipboardStore = createClipboardStore();
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA", pluginId: "pluginA", portSpecification: { type: "count", minInputPorts: 0 } }),
            ],
            operatorList: [operator("pluginA", 0)],
            contextOverrides: {
                readOnlyMode: true,
            },
        });

        act(() => {
            selectIds("node", ["nodeA"]);
        });

        const copyEvent = await dispatchClipboardEvent("copy", clipboardStore.clipboardData);
        expect(copyEvent.preventDefault).not.toHaveBeenCalled();
        expect(clipboardStore.clipboardData.setData).not.toHaveBeenCalled();

        clipboardStore.clipboardData.setData!(
            "text/plain",
            JSON.stringify({
                task: {
                    data: {
                        nodes: [
                            {
                                nodeId: "copiedNode",
                                pluginId: "pluginA",
                                pluginType: "unknown",
                                position: { x: 10, y: 20 },
                                dimension: undefined,
                                parameters: defaultParameters,
                                inputHandleIds: [],
                            },
                        ],
                        edges: [],
                    },
                    metaData: {
                        project: "testProject",
                        task: "taskA",
                    },
                },
            }),
        );
        const pasteEvent = await dispatchClipboardEvent("paste", clipboardStore.clipboardData);
        expect(pasteEvent.preventDefault).not.toHaveBeenCalled();
        expect(currentContext().ruleOperatorNodes()).toHaveLength(1);
    });

    it("should convert pasted paths into rule-block input ports, deduplicate identical source paths and keep target paths separate", async () => {
        const clipboardStore = await copySelectedNodesToClipboard({
            initialRuleNodes: [
                node({
                    nodeId: "sourcePathA",
                    pluginId: "sourcePathInput",
                    pluginType: "PathInputOperator",
                    portSpecification: { type: "count", minInputPorts: 0 },
                    parameters: {
                        path: "foaf:name",
                    },
                }),
                node({
                    nodeId: "sourcePathB",
                    pluginId: "sourcePathInput",
                    pluginType: "PathInputOperator",
                    portSpecification: { type: "count", minInputPorts: 0 },
                    parameters: {
                        path: "foaf:name",
                    },
                }),
                node({
                    nodeId: "targetPath",
                    pluginId: "targetPathInput",
                    pluginType: "PathInputOperator",
                    portSpecification: { type: "count", minInputPorts: 0 },
                    parameters: {
                        path: "foaf:name",
                    },
                }),
                node({
                    nodeId: "transformNode",
                    pluginId: "concat",
                    pluginType: "TransformOperator",
                    inputs: ["sourcePathA", "sourcePathB"],
                }),
            ],
            operatorList: [
                operator("sourcePathInput", 0, "PathInputOperator"),
                operator("targetPathInput", 0, "PathInputOperator"),
                operator("concat", 1, "TransformOperator"),
            ],
            selectedNodeIds: ["sourcePathA", "sourcePathB", "targetPath", "transformNode"],
            instanceId: "path-source",
        });

        expect(clipboardStore.readTask()).toMatchObject({
            data: {
                edges: [
                    expect.objectContaining({ source: "sourcePathA", target: "transformNode", targetHandle: "0" }),
                    expect.objectContaining({ source: "sourcePathB", target: "transformNode", targetHandle: "1" }),
                ],
            },
        });

        const destination = await mountRuleBlockClipboardDestination({
            clipboardStore,
            currentTaskId: "ruleBlockTarget",
            instanceId: "path-destination",
        });

        const checkAfterPaste = () => {
            expect(destination.pasteEvent.preventDefault).not.toHaveBeenCalled();
            expect(currentContext().elements).toHaveLength(6);
            expect(currentContext().ruleOperatorNodes()).toHaveLength(4);
            expect(
                currentContext()
                    .ruleOperatorNodes()
                    .filter((operatorNode) => operatorNode.pluginType === "InputPortOperator")
                    .map((operatorNode) => operatorNode.parameters.portId),
            ).toStrictEqual(["generatedPort1", "generatedPort1", "generatedPort2"]);
            expect(destination.currentExternalPorts()).toStrictEqual([
                ruleBlockPort("generatedPort1", "foaf:name", 1),
                ruleBlockPort("generatedPort2", "foaf:name", 2),
            ]);
        };

        await waitFor(checkAfterPaste);

        act(() => {
            currentContext().undo();
        });
        expect(currentContext().elements).toHaveLength(0);
        expect(destination.currentExternalPorts()).toStrictEqual([]);

        act(() => {
            currentContext().redo();
        });
        checkAfterPaste();
    });

    it("should reconcile copied input-port nodes for external and same-rule clipboard pastes", async () => {
        const externalClipboardStore = await copySelectedNodesToClipboard({
            initialRuleNodes: [
                node({
                    nodeId: "externalInputNode",
                    pluginId: "inputPort",
                    pluginType: "InputPortOperator",
                    portSpecification: { type: "count", minInputPorts: 0 },
                    parameters: {
                        portId: "externalPort",
                    },
                }),
            ],
            operatorList: [operator("inputPort", 0, "InputPortOperator")],
            selectedNodeIds: ["externalInputNode"],
            instanceId: "external-source",
            editedItemId: "externalRuleBlock",
            extendClipboardCopy: () => ({
                inputPorts: [ruleBlockPort("externalPort", "External input", 3, "External description")],
            }),
        });

        const externalDestination = await mountRuleBlockClipboardDestination({
            clipboardStore: externalClipboardStore,
            currentTaskId: "destinationRuleBlock",
            existingPorts: [ruleBlockPort("existingPort", "Existing", 1)],
            instanceId: "external-destination",
        });

        const checkAfterExternalPaste = () => {
            expect(currentContext().ruleOperatorNodes()).toHaveLength(1);
            expect(currentContext().ruleOperatorNodes()[0].parameters.portId).toBe("generatedPort1");
            expect(externalDestination.currentExternalPorts()).toStrictEqual([
                ruleBlockPort("existingPort", "Existing", 1),
                ruleBlockPort("generatedPort1", "External input", 2, "External description"),
            ]);
        };

        await waitFor(checkAfterExternalPaste);
        act(() => {
            currentContext().undo();
        });
        expect(currentContext().ruleOperatorNodes()).toHaveLength(0);
        expect(externalDestination.currentExternalPorts()).toStrictEqual([
            ruleBlockPort("existingPort", "Existing", 1),
        ]);
        act(() => {
            currentContext().redo();
        });
        checkAfterExternalPaste();

        const sameRuleClipboardStore = await copySelectedNodesToClipboard({
            initialRuleNodes: [
                node({
                    nodeId: "sameRuleInputNode",
                    pluginId: "inputPort",
                    pluginType: "InputPortOperator",
                    portSpecification: { type: "count", minInputPorts: 0 },
                    parameters: {
                        portId: "sharedPort",
                    },
                }),
            ],
            operatorList: [operator("inputPort", 0, "InputPortOperator")],
            selectedNodeIds: ["sameRuleInputNode"],
            instanceId: "same-source",
            editedItemId: "sharedRuleBlock",
            extendClipboardCopy: () => ({
                inputPorts: [ruleBlockPort("sharedPort", "Shared input", 1)],
            }),
        });

        const sameRuleDestination = await mountRuleBlockClipboardDestination({
            clipboardStore: sameRuleClipboardStore,
            currentTaskId: "sharedRuleBlock",
            existingPorts: [ruleBlockPort("sharedPort", "Shared input", 1)],
            instanceId: "same-destination",
        });

        const checkAfterSameRulePaste = () => {
            expect(currentContext().ruleOperatorNodes()).toHaveLength(1);
            expect(currentContext().ruleOperatorNodes()[0].parameters.portId).toBe("sharedPort");
            expect(sameRuleDestination.currentExternalPorts()).toStrictEqual([
                ruleBlockPort("sharedPort", "Shared input", 1),
            ]);
        };

        await waitFor(checkAfterSameRulePaste);
        act(() => {
            currentContext().undo();
        });
        expect(currentContext().ruleOperatorNodes()).toHaveLength(0);
        expect(sameRuleDestination.currentExternalPorts()).toStrictEqual([
            ruleBlockPort("sharedPort", "Shared input", 1),
        ]);
        act(() => {
            currentContext().redo();
        });
        checkAfterSameRulePaste();
    });

    it("should create value edges for input port operators", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({
                    nodeId: "inputPortNode",
                    pluginId: "inputPort",
                    pluginType: "InputPortOperator",
                    portSpecification: { type: "count", minInputPorts: 0 },
                    parameters: {
                        portId: "inputPortA",
                    },
                }),
                node({
                    nodeId: "transformNode",
                    pluginId: "concat",
                    pluginType: "TransformOperator",
                    inputs: ["inputPortNode"],
                }),
            ],
            operatorList: [operator("inputPort", 0, "InputPortOperator"), operator("concat", 1, "TransformOperator")],
        });

        expect(
            currentContext()
                .elements.filter((elem) => modelUtils.isEdge(elem))
                .map((edge) => modelUtils.asEdge(edge)?.type),
        ).toStrictEqual(["value"]);
    });

    it("should reject invalid clipboard content without creating nodes or external rule-block ports", async () => {
        const invalidClipboardStore = await copySelectedNodesToClipboard({
            initialRuleNodes: [
                node({
                    nodeId: "comparisonNode",
                    pluginId: "levenshtein",
                    pluginType: "ComparisonOperator",
                    portSpecification: { type: "count", minInputPorts: 2 },
                }),
            ],
            operatorList: [operator("levenshtein", 2, "ComparisonOperator")],
            selectedNodeIds: ["comparisonNode"],
            instanceId: "invalid-source",
        });

        const invalidDestination = await mountRuleBlockClipboardDestination({
            clipboardStore: invalidClipboardStore,
            currentTaskId: "invalidDestination",
            instanceId: "invalid-destination",
        });

        await waitFor(() => {
            expect(invalidDestination.pasteEvent.preventDefault).not.toHaveBeenCalled();
            expect(currentContext().elements).toHaveLength(0);
            expect(currentContext().ruleOperatorNodes()).toHaveLength(0);
            expect(invalidDestination.currentExternalPorts()).toStrictEqual([]);
            expect(currentContext().canUndo).toBe(false);
        });
    });

    it("should add an edge and undo & redo", async () => {
        await ruleEditorModel({ initialRuleNodes: [node({ nodeId: "nodeA" }), node({ nodeId: "nodeB" })] });
        const checkBeforeAdd = () => {
            expect(currentContext().elements).toHaveLength(2);
        };
        await waitFor(checkBeforeAdd);

        // Add edge
        act(() => {
            currentContext().executeModelEditOperation.addEdge("nodeA", "nodeB", "0");
        });
        const checkAfterAdd = () => {
            checkAfterChange();
            expect(currentContext().elements).toHaveLength(3);
            const nodeB = currentOperatorNodes().find((node) => node.nodeId === "nodeB")!!;
            expect(nodeB.inputs).toHaveLength(1);
            expect(nodeB.inputs[0]).toEqual("nodeA");
        };
        checkAfterAdd();

        checkUndoAndRedo(checkBeforeAdd, checkAfterAdd);
    });

    it("should delete an edge and undo & redo", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA" }),
                node({ nodeId: "nodeB", inputs: ["nodeA"] }),
                node({ nodeId: "nodeC", inputs: ["nodeA", "nodeB"] }),
            ],
        });
        const edge = currentContext().elements.find(
            (elem) => modelUtils.isEdge(elem) && modelUtils.asEdge(elem)!!.target === "nodeB",
        );
        const before = currentContext().elements.length;
        const checkBeforeDelete = () => {
            expect(currentContext().elements).toHaveLength(before);
        };
        await waitFor(checkBeforeDelete);

        // Delete edge
        act(() => {
            execute().deleteSelection([], [edge!!.id]);
        });
        const checkAfterDelete = () => {
            expect(currentContext().elements).toHaveLength(before - 1);
        };
        checkAfterDelete();

        checkUndoAndRedo(checkBeforeDelete, checkAfterDelete);
    });

    it("should undo and redo complex change chains", async () => {
        const stateHistory: (IRuleOperatorNode | StickyNote)[][] = [];
        const stateHistoryLabel: string[] = [];
        const currentStickyNodes = () =>
            currentContext().elements.reduce((stickyNodes, elem) => {
                if (modelUtils.isNode(elem) && elem.type === LINKING_NODE_TYPES.stickynote) {
                    const node = modelUtils.asNode(elem)!;
                    stickyNodes.push(nodeDefaultUtils.transformNodeToStickyNode(node) as StickyNote);
                }
                return stickyNodes;
            }, [] as StickyNote[]);
        const allNodes = () => [...currentOperatorNodes(), ...currentStickyNodes()];
        const recordCurrentState = (stateLabel: string) => {
            stateHistory.push(allNodes());
            stateHistoryLabel.push(stateLabel);
        };
        const recordedTransaction = async (
            stateLabel: string,
            changeAction: () => any,
            additionalCheck: () => any | Promise<any> = () => {},
        ) => {
            await act(async () => {
                currentContext().executeModelEditOperation.startChangeTransaction();
                await changeAction();
            });
            // Check that something has changed
            await waitFor(() => {
                expect(allNodes()).not.toStrictEqual(stateHistory[stateHistory.length - 1]);
            });
            await additionalCheck();
            recordCurrentState(stateLabel);
        };
        const resultApi = new RenderResultApi(
            await ruleEditorModel({
                initialRuleNodes: [
                    node({ nodeId: "nodeA" }),
                    node({ nodeId: "nodeB", inputs: ["nodeA"] }),
                    node({ nodeId: "nodeC", inputs: ["nodeB"] }),
                ],
            }),
        );
        recordCurrentState("Initial state");
        expect(currentContext().canUndo).toBe(false);
        // Record every change and check that after undo and later redo the states match
        await recordedTransaction(
            "Add a node",
            () => {
                currentContext().executeModelEditOperation.addNode(operator("pluginA"), { x: 1, y: 2 });
            },
            async () => {
                await waitFor(() => {
                    expect(currentContext().canUndo).toBe(true);
                });
            },
        );
        await recordedTransaction("Move node", () => {
            moveNode("nodeA", { x: 2, y: 3 });
        });
        await recordedTransaction("Add edge", () => {
            currentContext().executeModelEditOperation.addEdge("pluginA", "nodeA", "0");
        });
        await recordedTransaction(
            "Auto-layout",
            () => {
                currentContext().executeModelEditOperation.autoLayout();
            },
            async () => {
                // Auto-layout is async, so we need to wait for the change to take place.
                await waitFor(() => {
                    expect(allNodes()).not.toStrictEqual(stateHistory[stateHistory.length - 1]);
                });
            },
        );
        await recordedTransaction("Change node parameter", () => {
            currentContext().executeModelEditOperation.changeNodeParameter("nodeA", "param A", "new param value");
            currentContext().executeModelEditOperation.changeNodeParameter("nodeA", "param A", "new param value 2");
            currentContext().executeModelEditOperation.changeNodeParameter("nodeA", "param A", "new param value 3");
        });
        await recordedTransaction("Copy and paste nodes", () => {
            currentContext().executeModelEditOperation.copyAndPasteNodes(["nodeA", "nodeB"], { x: 10, y: 10 });
        });
        await recordedTransaction("Delete edge", () => {
            execute().deleteSelection([], ["1"]);
        });
        await recordedTransaction("Delete node", () => {
            currentContext().executeModelEditOperation.deleteNode("nodeA");
        });
        await recordedTransaction("Delete nodes", () => {
            currentContext().executeModelEditOperation.deleteNodes(["nodeB", "pluginA"]);
        });

        await recordedTransaction("Add a sticky node", () => {
            currentContext().executeModelEditOperation.addStickyNode("note", { x: 1, y: 2 }, "#000");
        });

        await recordedTransaction("Change node size", () => {
            currentContext().executeModelEditOperation.changeSize("sticky", { width: 50, height: 32 });
        });

        await recordedTransaction("Change node style", () => {
            currentContext().executeModelEditOperation.changeStickyNodeProperties("sticky", "#ffee13");
        });

        await recordedTransaction("Change node text content", () => {
            currentContext().executeModelEditOperation.changeStickyNodeProperties(
                "sticky",
                "#ffee12",
                "another sticky note",
            );
        });

        expect(allNodes()).toHaveLength(4);
        // // Execute UNDO and REDO twice
        for (let i = 0; i < 2; i++) {
            for (let changeIdx = stateHistory.length - 1; changeIdx > 0; changeIdx--) {
                await waitFor(() => {
                    expect(allNodes()).toStrictEqual(stateHistory[changeIdx]);
                });
                resultApi.assert(
                    currentContext().canUndo,
                    `Undo changes failed because 'can undo' is false. Round: ${i + 1}, Change: ${changeIdx + 1}/${stateHistory.length}. Currently at '${stateHistoryLabel[changeIdx]}' trying to undo to state '${stateHistoryLabel[changeIdx - 1]}'.'`,
                );
                act(() => {
                    currentContext().undo();
                });
                await waitFor(() => {
                    expect(allNodes()).not.toStrictEqual(stateHistory[changeIdx]);
                    expect(allNodes()).toStrictEqual(stateHistory[changeIdx - 1]);
                });
            }
            if (isDebugLoggingEnabled()) {
                console.log("Test REDO");
            }
            for (let changeIdx = 1; changeIdx < stateHistory.length; changeIdx++) {
                expect(currentContext().canRedo).toBe(true);
                act(() => {
                    currentContext().redo();
                });
                if (isDebugLoggingEnabled()) {
                    console.log(
                        `Redone change: ${stateHistoryLabel[changeIdx]} (${changeIdx}/${stateHistory.length - 1})`,
                    );
                }
                expect(allNodes()).toStrictEqual(stateHistory[changeIdx]);
            }
        }
    });

    const nodeHasInputs = (nodeId: string, inputs: (string | null)[]) => {
        expect(currentOperatorNodes().find((op) => op.nodeId === nodeId)?.inputs).toStrictEqual(inputs);
    };

    it("should undo and redo replacement of an occupied input as a single edit", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA" }),
                node({ nodeId: "nodeB" }),
                node({ nodeId: "nodeC", inputs: ["nodeA"] }),
                node({ nodeId: "nodeD", inputs: ["nodeB"] }),
            ],
        });
        const beforeEditCheck = () => {
            nodeHasInputs("nodeC", ["nodeA"]);
            nodeHasInputs("nodeD", ["nodeB"]);
            expect(currentContext().elements).toHaveLength(6);
            expect(currentContext().unsavedChanges).toBe(false);
        };
        beforeEditCheck();
        act(() => {
            currentContext().executeModelEditOperation.startChangeTransaction();
            currentContext().executeModelEditOperation.addEdge("nodeB", "nodeC", "0");
        });
        const afterEditCheck = () => {
            nodeHasInputs("nodeC", ["nodeB"]);
            nodeHasInputs("nodeD", []);
            expect(currentContext().elements).toHaveLength(5);
            expect(currentContext().unsavedChanges).toBe(true);
        };
        afterEditCheck();
        checkUndoAndRedo(beforeEditCheck, afterEditCheck);
    });

    it("should swap edges when changing an existing edge to another handle on the same node", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA" }),
                node({ nodeId: "nodeB" }),
                node({ nodeId: "nodeC", inputs: ["nodeA", "nodeB"] }),
            ],
        });
        const checkBeforeEdit = () => {
            nodeHasInputs("nodeC", ["nodeA", "nodeB"]);
            expect(currentContext().elements).toHaveLength(5);
        };
        await waitFor(checkBeforeEdit);
        const originalEdge = currentContext().edges.find((edge) => edge.source === "nodeA")!;
        act(() => {
            execute().reconnectEdge(originalEdge, "nodeA", "nodeC", "0");
        });
        checkBeforeEdit();
        expect(currentContext().canUndo).toBe(false);
        act(() => {
            execute().startChangeTransaction();
            execute().reconnectEdge(originalEdge, "nodeA", "nodeC", "1");
        });
        const checkAfterEdit = () => {
            nodeHasInputs("nodeC", ["nodeB", "nodeA"]);
            expect(currentContext().elements).toHaveLength(5);
        };

        checkUndoAndRedo(checkBeforeEdit, checkAfterEdit);
    });

    describe("inserting an input", () => {
        const setupInputs = async (options: RuleEditorModelOptions = {}) => {
            await ruleEditorModel({
                initialRuleNodes: [
                    ...["A", "B", "C", "D", "E"].map((nodeId) => node({ nodeId })),
                    node({ nodeId: "target", inputs: ["A", "B", "C"] }),
                    node({ nodeId: "other", inputs: ["D"] }),
                    node({ nodeId: "gap", inputs: [undefined, undefined] }),
                ],
                ...options,
            });
        };
        const inputs = (nodeId: string) => {
            const { edges } = currentContext();
            return modelUtils
                .inputHandles(nodeById(nodeId))
                .map(
                    ({ id }) =>
                        edges
                            .filter((edge) => edge.target === nodeId && edge.targetHandle === id)
                            .map((edge) => edge.source)
                            .join("+") || "-",
                )
                .join(" ");
        };
        const edgeFrom = (source: string) => currentContext().edges.find((edge) => edge.source === source)!;
        const insert = (source: string, position: number, target = "target", reconnectingEdge?: Edge) =>
            act(() => {
                execute().startChangeTransaction();
                execute().insertEdge(source, target, position, reconnectingEdge);
            });
        /** The state of the edges, the ports and the saved inputs, which are stored separately. */
        const state = () => ({
            target: inputs("target"),
            other: inputs("other"),
            saved: currentOperatorNodes()
                .filter(({ nodeId }) => ["other", "target"].includes(nodeId))
                .map((op) => op.inputs.map((input) => input ?? "-").join(" ")),
        });

        it.each([
            ["a new input at the top", "E", 0, "E A B C -", "D -", ["D", "E A B C"]],
            ["a new input in the middle", "E", 2, "A B E C -", "D -", ["D", "A B E C"]],
            ["an input of another node", "D", 1, "A D B C -", "-", ["", "A D B C"]],
            ["an input further down", "A", 2, "B A C -", "D -", ["D", "B A C"]],
            ["an input further up", "C", 0, "C A B -", "D -", ["D", "C A B"]],
        ])("inserts %s in one undo step", async (_, source, position, target, other, saved) => {
            await setupInputs();
            const before = state();
            expect(before).toEqual({ target: "A B C -", other: "D -", saved: ["D", "A B C"] });

            insert(source, position);

            const after = { target, other, saved };
            expect(state()).toEqual(after);
            expect(currentContext().edges.filter((edge) => edge.source === source)).toHaveLength(1);
            checkUndoAndRedo(
                () => expect(state()).toEqual(before),
                () => expect(state()).toEqual(after),
            );
        });

        it("moves the dragged edge like a new connection from the same node", async () => {
            await setupInputs();
            insert("A", 2, "target", edgeFrom("A"));
            expect(inputs("target")).toBe("B A C -");
            insert("D", 0, "target", edgeFrom("D"));
            expect(state()).toEqual({ target: "D B A C -", other: "-", saved: ["", "D B A C"] });
        });

        it("keeps empty ports", async () => {
            await setupInputs();
            act(() => execute().addEdge("E", "target", "3"));
            act(() => execute().deleteSelection([], [edgeFrom("C").id]));
            expect(inputs("target")).toBe("A B - E -");
            expect(currentContext().insertPositions("D", "target")).toEqual([0, 1]);

            insert("D", 1);
            expect(inputs("target")).toBe("A D B - E -");
            insert("A", 2);
            expect(inputs("target")).toBe("D A B - E -");
        });

        it("offers only positions that change something", async () => {
            await setupInputs();
            const { insertPositions } = currentContext();
            expect(insertPositions("E", "target")).toEqual([0, 1, 2]);
            expect(insertPositions("D", "target")).toEqual([0, 1, 2]);
            expect(insertPositions("A", "target")).toEqual([2]);
            expect(insertPositions("B", "target", edgeFrom("B"))).toEqual([0]);
            expect(insertPositions("C", "target")).toEqual([0, 1]);
            expect(insertPositions("D", "other")).toEqual([]);
            expect(insertPositions("E", "gap")).toEqual([]);
        });

        it("does nothing if the position is not available anymore", async () => {
            await setupInputs();
            const before = state();
            const edge = edgeFrom("D");
            insert("E", 3);
            insert("B", 1);
            expect(state()).toEqual(before);
            act(() => execute().deleteSelection([], [edge.id]));
            insert("D", 1, "target", edge);
            expect(inputs("target")).toBe("A B C -");
        });

        it("offers nothing for a fixed number of ports and in read-only mode", async () => {
            const portSpecification: IPortSpecification = { type: "count", minInputPorts: 2, maxInputPorts: 2 };
            await setupInputs({
                initialRuleNodes: [
                    ...["A", "B", "C"].map((nodeId) => node({ nodeId })),
                    node({ nodeId: "target", inputs: ["A", "B"], portSpecification }),
                ],
            });
            expect(currentContext().insertPositions("C", "target")).toEqual([]);

            await setupInputs({ contextOverrides: { readOnlyMode: true } });
            expect(currentContext().insertPositions("E", "target")).toEqual([]);
        });

        it("offers nothing if the connection is only valid as a replacement", async () => {
            const path = (nodeId: string, pluginId: string) =>
                node({ nodeId, pluginId, pluginType: "PathInputOperator" });
            await setupInputs({
                initialRuleNodes: [
                    path("source1", "sourcePathInput"),
                    path("source2", "sourcePathInput"),
                    path("target1", "targetPathInput"),
                    node({ nodeId: "transform", pluginType: "TransformOperator", inputs: ["source1"] }),
                ],
                validateConnection: ruleUtils.validateConnection,
            });
            const { insertPositions, isValidEdge } = currentContext();
            expect(isValidEdge("target1", "transform", "0")).toBe(true);
            expect(insertPositions("target1", "transform")).toEqual([]);
            expect(insertPositions("source2", "transform")).toEqual([0]);
        });
    });

    it("should connect to the first free handle of a node when no handle is specified", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA" }),
                node({ nodeId: "nodeB" }),
                node({ nodeId: "nodeC" }),
                node({ nodeId: "nodeD" }),
                node({
                    nodeId: "nodeE",
                    inputs: [undefined, "nodeA"],
                    portSpecification: {
                        type: "count",
                        minInputPorts: 3,
                        maxInputPorts: 3,
                    },
                }),
            ],
        });
        const checkBeforeEdit = () => {
            nodeHasInputs("nodeE", [null, "nodeA", null]);
            expect(currentContext().elements).toHaveLength(6);
        };
        await waitFor(checkBeforeEdit);
        act(() => {
            currentContext().executeModelEditOperation.addEdge("nodeB", "nodeE", undefined);
            currentContext().executeModelEditOperation.addEdge("nodeC", "nodeE", undefined);
            currentContext().executeModelEditOperation.addEdge("nodeD", "nodeE", undefined);
        });
        const checkAfterEdit = () => {
            nodeHasInputs("nodeE", ["nodeB", "nodeA", "nodeC"]);
            expect(currentContext().elements).toHaveLength(8);
        };

        checkUndoAndRedo(checkBeforeEdit, checkAfterEdit);
    });

    it("should increase and decrease input ports for nodes with potentially unlimited input ports (and only for those)", async () => {
        const nrOfDummyNodes = 10;
        const dummyNodes = rangeArray(nrOfDummyNodes).map((idx) => node({ nodeId: "inputNode" + (idx + 1) }));
        const inputHandlesForDummyNodes = dummyNodes.map(() => 1);
        await ruleEditorModel({
            initialRuleNodes: [
                // Each node can only have one output edge, so we need a lot of dummy nodes
                ...dummyNodes,
                node({ nodeId: "nodeA" }),
                node({ nodeId: "nodeA2", portSpecification: { type: "count", minInputPorts: 0, maxInputPorts: 0 } }),
                node({ nodeId: "nodeB" }),
                node({ nodeId: "nodeC", inputs: ["inputNode1", "inputNode2"] }),
                node({
                    nodeId: "nodeD",
                    inputs: ["inputNode3", "inputNode4"],
                    portSpecification: { type: "count", minInputPorts: 2, maxInputPorts: 3 },
                }),
                node({ nodeId: "nodeE", inputs: ["inputNode5", "inputNode6"] }),
                node({ nodeId: "nodeF", inputs: ["inputNode7", "inputNode8"] }),
            ],
        });
        const checkNrOfInputs = (inputs: number[]) => {
            expect(currentReactFlowNodes().map((n) => modelUtils.inputHandles(n).length)).toStrictEqual(inputs);
        };
        const checkBeforeChange = () => {
            checkNrOfInputs([...inputHandlesForDummyNodes, 1, 0, 1, 3, 3, 3, 3]);
        };
        await waitFor(checkBeforeChange);
        act(() => {
            execute().addEdge("nodeA", "nodeB", undefined);
            execute().addEdge("nodeA2", "nodeB", undefined);
            execute().addEdge("inputNode9", "nodeC", undefined);
            // Should not change since the max. number of ports is fixed
            execute().addEdge("inputNode10", "nodeD", undefined);
            // This should not change the number of inputs, since the last connection is left unchanged.
            execute().deleteSelection(
                [],
                modelUtils
                    .findEdges({ elements: currentContext().elements, source: "inputNode5", target: "nodeE" })
                    .map((e) => e.id),
            );
            // This should reduce the number of inputs, since the last connection was removed.
            execute().deleteSelection(
                [],
                modelUtils
                    .findEdges({ elements: currentContext().elements, source: "inputNode8", target: "nodeF" })
                    .map((e) => e.id),
            );
        });
        const checkAfterChange = () => {
            checkNrOfInputs([...inputHandlesForDummyNodes, 1, 0, 3, 4, 3, 3, 2]);
        };
        checkAfterChange();
        checkUndoAndRedo(checkBeforeChange, checkAfterChange);
    });

    it("should auto-layout nodes and undo & redo", async () => {
        const initialPositions = [
            { x: 0, y: 0 },
            { x: -100, y: 100 },
            { x: 200, y: 100 },
        ];
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "nodeA", position: initialPositions[0] }),
                node({ nodeId: "nodeB", position: initialPositions[1] }),
                node({
                    nodeId: "nodeC",
                    position: initialPositions[2],
                    portSpecification: { type: "count", minInputPorts: 2, maxInputPorts: 2 },
                }),
            ],
        });
        const checkBefore = () => {
            expect(currentOperatorNodes().map((n) => n.position)).toStrictEqual(initialPositions);
        };
        await waitFor(checkBefore);
        await act(async () => {
            await currentContext().executeModelEditOperation.addEdge("nodeB", "nodeC", "2");
            await currentContext().executeModelEditOperation.addEdge("nodeA", "nodeC", "1");
        });
        await act(async () => {
            await currentContext().executeModelEditOperation.autoLayout(false);
        });
        const checkAfter = () => {
            const newPositions = currentOperatorNodes().map((n) => n.position);
            expect(newPositions).not.toStrictEqual(initialPositions);
            expect(newPositions[0]?.y!!).toBeLessThan(newPositions[1]?.y!!);
        };
        await checkAfter();
        checkUndoAndRedo(checkBefore, checkAfter);
    });

    it("adds execution buttons for rule block nodes even without editable parameters", async () => {
        await ruleEditorModel({
            initialRuleNodes: [node({ nodeId: "ruleBlockNode", pluginId: "normalizeName", pluginType: "RuleBlock" })],
            operatorSpec: new Map(),
        });

        expect(currentReactFlowNodes()[0].data.executionButtons).toBeDefined();
    });

    it("does not add execution buttons for non-rule-block nodes without editable parameters", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({ nodeId: "transformNode", pluginId: "normalizeName", pluginType: "TransformOperator" }),
            ],
            operatorSpec: new Map(),
        });

        expect(currentReactFlowNodes()[0].data.executionButtons).toBeUndefined();
    });

    it("adds Markdown-based tooltips to named rule block input handles", async () => {
        await ruleEditorModel({
            initialRuleNodes: [
                node({
                    nodeId: "ruleBlockNode",
                    pluginId: "normalizeName",
                    pluginType: "RuleBlock",
                    portSpecification: {
                        type: "named",
                        inputPorts: [
                            {
                                id: "first",
                                label: "First input",
                                description: "- line one\n- line two",
                            },
                        ],
                    },
                    parameters: {},
                }),
            ],
            operatorList: [
                {
                    label: "normalizeName",
                    parameterSpecification: {},
                    pluginId: "normalizeName",
                    pluginType: "RuleBlock",
                    portSpecification: {
                        type: "named",
                        inputPorts: [
                            {
                                id: "first",
                                label: "First input",
                                description: "- line one\n- line two",
                            },
                        ],
                    },
                    tags: [],
                    inputsCanBeSwitched: false,
                },
            ],
            operatorSpec: new Map(),
        });

        const handle = nodeById("ruleBlockNode").data.handles?.[0];
        expect(handle?.data?.extendedTooltip).toBeTruthy();
        render(<>{handle?.data?.extendedTooltip}</>);
        expect(screen.getByText("First input")).toBeInTheDocument();
        expect(screen.getByText("line one")).toBeInTheDocument();
        expect(screen.getByText("line two")).toBeInTheDocument();
    });
});

/** Makes the rule model context available to the test. */
const RuleEditorModelTestComponent = () => {
    const context = React.useContext(RuleEditorModelContext);
    modelContext = context;
    const instance = useReactFlow();
    const { setReactFlowInstance } = context;
    React.useEffect(() => {
        setReactFlowInstance({
            ...instance,
            fitView: async () => true,
            setCenter: async () => true,
        });
    }, [instance, setReactFlowInstance]);

    return <div>Just a test</div>;
};
