import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import {
    getViewportForBounds,
    ReactFlowProvider,
    useReactFlow,
    useStore,
    useViewport,
    XYPosition,
} from "@xyflow/react";
import React from "react";
import { renderWrapper } from "../../../../../../../test/integration/TestHelper";
import ruleTestHelper from "../../../../taskViews/shared/rules/tests/ruleTestHelper";
import { triggerHotkeyHandler } from "../../../HotKeyHandler/HotKeyHandler";
import {
    RuleEditorContext,
    RuleEditorContextProps,
    ruleEditorContextDefaultValue,
} from "../../contexts/RuleEditorContext";
import { RuleEditorModelContext } from "../../contexts/RuleEditorModelContext";
import { RuleEditorModel } from "../../model/RuleEditorModel";
import ruleEditorUtils from "../../RuleEditor.utils";
import { RuleEditorView } from "../RuleEditorView";

const rectangle = new DOMRect(0, 0, 800, 600);

class CanvasResizeObserver implements ResizeObserver {
    constructor(private callback: ResizeObserverCallback) {}

    observe(target: Element) {
        this.callback(
            [{ target, contentRect: rectangle, borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] }],
            this,
        );
    }

    unobserve() {}
    disconnect() {}
}

const Controls = () => {
    const model = React.useContext(RuleEditorModelContext);
    const instance = useReactFlow();
    const viewport = useViewport();
    const width = useStore((state) => state.width);
    const height = useStore((state) => state.height);
    return (
        <>
            <button type="button" disabled={!model.canUndo} onClick={model.undo}>
                Undo
            </button>
            <button type="button" disabled={!model.canRedo} onClick={model.redo}>
                Redo
            </button>
            <button type="button" onClick={() => instance.setViewport({ x: 40, y: 60, zoom: 1.25 })}>
                Pan and zoom
            </button>
            <output data-testid="rule-positions">
                {JSON.stringify(model.ruleOperatorNodes().map(({ position }) => position))}
            </output>
            <output data-testid="rule-viewport">{JSON.stringify({ ...viewport, width, height })}</output>
            <input aria-label="Text input" />
        </>
    );
};

const setup = async (overrides: Partial<RuleEditorContextProps> = {}) => {
    const initialRuleOperatorNodes = [
        ruleTestHelper.createRuleOperatorNode({ nodeId: "source", position: { x: 15, y: 30 } }),
        ruleTestHelper.createRuleOperatorNode({
            nodeId: "target",
            position: { x: 390, y: 60 },
            inputs: ["source"],
            portSpecification: { type: "count", minInputPorts: 1, maxInputPorts: 1 },
        }),
    ];
    const { container } = renderWrapper(
        <ReactFlowProvider>
            <RuleEditorContext.Provider
                value={{
                    ...ruleEditorContextDefaultValue,
                    initialRuleOperatorNodes,
                    convertRuleOperatorToRuleNode: ruleEditorUtils.defaults.convertRuleOperatorToRuleNode,
                    operatorList: [],
                    operatorSpec: new Map(),
                    ...overrides,
                }}
            >
                <RuleEditorModel>
                    <RuleEditorView showRuleOnly hideMinimap readOnlyMode={false} />
                    <Controls />
                </RuleEditorModel>
            </RuleEditorContext.Provider>
        </ReactFlowProvider>,
    );
    const getNode = (id: string) => container.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
    const getEdge = () => container.querySelector(".react-flow__edge");
    // The initialization can take longer than the default timeout of 1 second on a busy machine
    const source = await waitFor(
        () => {
            expect(getNode("source")).toHaveClass("draggable");
            expect(getEdge()).toBeInTheDocument();
            return getNode("source")!;
        },
        { timeout: 20000 },
    );
    return { container, source, getNode, getEdge };
};

const rulePositions = (): XYPosition[] => JSON.parse(screen.getByTestId("rule-positions").textContent!);

const startMouseDrag = (node: HTMLElement) => {
    fireEvent.mouseDown(node, { view: window, clientX: 150, clientY: 150 });
    fireEvent.mouseMove(window, { view: window, clientX: 165, clientY: 150 });
    fireEvent.mouseMove(window, { view: window, clientX: 180, clientY: 150 });
};

const releaseMouseDrag = () =>
    act(async () => {
        fireEvent.mouseUp(window, { view: window, clientX: 195, clientY: 150 });
        // D3 suppresses clicks until its zero-delay mouseup timer has run.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

const dropOnCanvas = (container: HTMLElement, payload: object) => {
    const event = new MouseEvent("drop", { bubbles: true, clientX: 185, clientY: 155 });
    Object.defineProperty(event, "dataTransfer", {
        value: {
            getData: (type: string) => (type === "application/reactflow" ? JSON.stringify(payload) : "ruleEditor"),
        },
    });
    fireEvent(container.querySelector(".react-flow")!, event);
};

describe("Rule editor integration with React Flow v12", () => {
    let originalObserver: typeof ResizeObserver;
    let matrixDescriptor: PropertyDescriptor | undefined;

    beforeEach(() => {
        originalObserver = window.ResizeObserver;
        window.ResizeObserver = CanvasResizeObserver;
        matrixDescriptor = Object.getOwnPropertyDescriptor(window, "DOMMatrixReadOnly");
        Object.defineProperty(window, "DOMMatrixReadOnly", {
            configurable: true,
            value: class {
                readonly m22 = 1;
            },
        });
        jest.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
        jest.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(90);
        jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(rectangle);
    });

    afterEach(() => {
        window.ResizeObserver = originalObserver;
        if (matrixDescriptor) {
            Object.defineProperty(window, "DOMMatrixReadOnly", matrixDescriptor);
        } else {
            Reflect.deleteProperty(window, "DOMMatrixReadOnly");
        }
        // Not implemented by jsdom, only set by some tests
        Reflect.deleteProperty(document, "elementFromPoint");
        jest.restoreAllMocks();
    });

    it("toggles the edge in a mixed selection and deletes the selection in one undoable edit", async () => {
        const { source, getNode, getEdge } = await setup();
        fireEvent.click(source);
        fireEvent.keyDown(document, { key: "Alt", code: "AltLeft" });
        const altClickEdge = () => fireEvent.click(getEdge()!, { altKey: true });
        altClickEdge();
        await waitFor(() => expect(getEdge()).toHaveClass("selected"));
        expect(source).toHaveClass("selected");
        altClickEdge();
        await waitFor(() => expect(getEdge()).not.toHaveClass("selected"));
        expect(source).toHaveClass("selected");
        altClickEdge();
        fireEvent.keyUp(document, { key: "Alt", code: "AltLeft" });
        expect(document.querySelector('[data-test-id="edge-menu-remove-btn"]')).toBeNull();

        const input = screen.getByRole("textbox", { name: "Text input" });
        input.focus();
        fireEvent.keyDown(input, { key: "Backspace", code: "Backspace" });
        fireEvent.keyUp(input, { key: "Backspace", code: "Backspace" });
        expect(source).toBeInTheDocument();
        input.blur();
        fireEvent.keyDown(document, { key: "Backspace", code: "Backspace" });
        fireEvent.keyUp(document, { key: "Backspace", code: "Backspace" });

        await waitFor(() => expect(getNode("source")).not.toBeInTheDocument());
        expect(getEdge()).not.toBeInTheDocument();
        act(() => triggerHotkeyHandler("mod+d"));
        fireEvent.click(screen.getByRole("button", { name: "Undo" }));
        await waitFor(() => expect(getEdge()).toBeInTheDocument());
        expect(getNode("source")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    });

    it("records a keyboard move in the model and undoes it", async () => {
        const { source } = await setup();
        const original = rulePositions();
        fireEvent.click(source);
        fireEvent.keyDown(source, { key: "ArrowRight", code: "ArrowRight" });
        await waitFor(() => expect(rulePositions()[0]).toEqual({ x: 30, y: 30 }));
        fireEvent.click(screen.getByRole("button", { name: "Undo" }));
        expect(rulePositions()).toEqual(original);
    });

    it.each([
        ["textField", "input"],
        ["code", ".cm-editor"],
    ] as const)("keeps the node in place when dragging in a %s parameter", async (type, selector) => {
        const parameter = { type, label: "Value", required: false, advanced: false, defaultValue: "", orderIdx: 0 };
        const { source } = await setup({
            initialRuleOperatorNodes: [
                ruleTestHelper.createRuleOperatorNode({ nodeId: "source", parameters: { value: "select this text" } }),
                ruleTestHelper.createRuleOperatorNode({ nodeId: "target", inputs: ["source"] }),
            ],
            operatorSpec: new Map([["unknown", new Map([["value", parameter]])]]),
        });
        const field = source.querySelector<HTMLElement>(selector);
        expect(field).toBeInTheDocument();
        const original = rulePositions();
        startMouseDrag(field!);
        await releaseMouseDrag();
        expect(rulePositions()).toEqual(original);
        expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    });

    it("commits a completed group drag in one undoable edit", async () => {
        const { source, getNode } = await setup();
        const target = getNode("target")!;
        const original = rulePositions();
        fireEvent.click(source);
        fireEvent.keyDown(document, { key: "Alt", code: "AltLeft" });
        fireEvent.click(target, { altKey: true });
        fireEvent.keyUp(document, { key: "Alt", code: "AltLeft" });

        const initialPreview = source.style.transform;
        try {
            startMouseDrag(source);
            await waitFor(() => expect(source.style.transform).not.toBe(initialPreview));
            const preview = source.style.transform;
            fireEvent.keyDown(source, { key: "ArrowRight", code: "ArrowRight" });
            expect(source.style.transform).toBe(preview);
            expect(rulePositions()).toEqual(original);
        } finally {
            await releaseMouseDrag();
        }

        const [movedSource, movedTarget] = rulePositions();
        const deltaX = movedSource.x - original[0].x;
        expect(deltaX).toBeGreaterThan(0);
        expect(movedTarget.x - original[1].x).toBe(deltaX);
        const undo = screen.getByRole("button", { name: "Undo" });
        fireEvent.click(undo);
        expect(rulePositions()).toEqual(original);
        expect(undo).toBeDisabled();
    });

    it("records an undoable keyboard move after deleting a node mid-drag", async () => {
        const { source, getNode } = await setup();
        const original = rulePositions();
        const initialPreview = source.style.transform;

        try {
            startMouseDrag(source);
            await waitFor(() => expect(source.style.transform).not.toBe(initialPreview));
            expect(rulePositions()).toEqual(original);

            fireEvent.keyDown(document, { key: "Backspace", code: "Backspace" });
            fireEvent.keyUp(document, { key: "Backspace", code: "Backspace" });
            await waitFor(() => expect(getNode("source")).not.toBeInTheDocument());
            fireEvent.mouseMove(window, { view: window, clientX: 195, clientY: 150 });
        } finally {
            await releaseMouseDrag();
        }

        const afterDeletion = [original[1]];
        expect(rulePositions()).toEqual(afterDeletion);
        const target = getNode("target")!;
        fireEvent.keyDown(target, { key: "Enter", code: "Enter" });
        fireEvent.keyDown(target, { key: "ArrowRight", code: "ArrowRight" });
        await waitFor(() => expect(rulePositions()).toEqual([{ x: 405, y: 60 }]));

        const undo = screen.getByRole("button", { name: "Undo" });
        fireEvent.click(undo);
        expect(rulePositions()).toEqual(afterDeletion);
        fireEvent.click(undo);
        expect(rulePositions()).toHaveLength(original.length);
        expect(rulePositions()).toEqual(expect.arrayContaining(original));
        expect(undo).toBeDisabled();
    });

    it("hands a rule-block drop its flow position in a panned and zoomed viewport", async () => {
        const handleSidebarDropRequest = jest.fn(() => true);
        const { container } = await setup({ handleSidebarDropRequest });
        fireEvent.click(screen.getByRole("button", { name: "Pan and zoom" }));
        await waitFor(() =>
            expect(container.querySelector(".react-flow__viewport")).toHaveStyle({
                transform: "translate(40px,60px) scale(1.25)",
            }),
        );
        const request = { type: "createInputPort" };
        dropOnCanvas(container, request);

        expect(handleSidebarDropRequest).toHaveBeenCalledTimes(1);
        expect(handleSidebarDropRequest).toHaveBeenCalledWith(request, { x: 100, y: 60 });
    });

    it("does not dispatch an unrecognized sidebar request", async () => {
        const handleSidebarDropRequest = jest.fn(() => true);
        const { container } = await setup({ handleSidebarDropRequest });

        dropOnCanvas(container, { type: "unknown" });

        expect(handleSidebarDropRequest).not.toHaveBeenCalled();
    });

    it("accepts tagged and legacy operator drops", async () => {
        const { container } = await setup({
            operatorList: [
                {
                    pluginId: "example",
                    pluginType: "unknown",
                    label: "Example",
                    tags: [],
                    inputsCanBeSwitched: false,
                    portSpecification: { type: "count", minInputPorts: 0 },
                    parameterSpecification: {},
                },
            ],
        });
        const operator = { pluginId: "example", pluginType: "unknown" };
        const positions = () => JSON.parse(screen.getByTestId("rule-positions").textContent!);

        dropOnCanvas(container, { type: "operator", ...operator });
        expect(positions()).toHaveLength(3);

        dropOnCanvas(container, operator);
        expect(positions()).toHaveLength(4);
    });

    it("adapts the node height to the number of inputs", async () => {
        const inputs = Array.from({ length: 9 }, (_, index) => (index === 0 ? "source" : `source${index}`));
        const { getNode } = await setup({
            initialRuleOperatorNodes: [
                ...inputs.map((nodeId) => ruleTestHelper.createRuleOperatorNode({ nodeId })),
                ruleTestHelper.createRuleOperatorNode({
                    nodeId: "target",
                    inputs,
                    portSpecification: { type: "count", minInputPorts: 1 },
                    dimension: { width: 300 },
                }),
            ],
        });
        const minHeight = (nodeId: string) =>
            getNode(nodeId)!.querySelector<HTMLElement>(".eccgui-graphviz__node")!.style.minHeight;

        // also contains the free port
        expect(minHeight("target")).toBe("150px");
        expect(minHeight("source")).toBe("15px");
    });

    it("keeps the validation of a port after the dragged connection has left it", async () => {
        const { getNode } = await setup({
            validateConnection: () => true,
            initialRuleOperatorNodes: [
                ruleTestHelper.createRuleOperatorNode({ nodeId: "source" }),
                ruleTestHelper.createRuleOperatorNode({
                    nodeId: "target",
                    inputs: ["source"],
                    portSpecification: { type: "count", minInputPorts: 1 },
                }),
            ],
        });
        const handle = (nodeId: string, side: string) =>
            getNode(nodeId)!.querySelector<HTMLElement>(`.react-flow__handle-${side}`)!;
        const targetPort = handle("target", "left");
        const elementBelowPointer = jest.fn((): Element | null => null);
        document.elementFromPoint = elementBelowPointer;
        // far away from all ports, so that only the element below the pointer counts
        const movePointer = (element: Element | null, clientX: number) => {
            elementBelowPointer.mockReturnValue(element);
            fireEvent.mouseMove(document, { clientX, clientY: 5000 });
        };

        fireEvent.mouseDown(handle("source", "right"), { button: 0, clientX: 4000, clientY: 5000 });
        movePointer(null, 4100);
        fireEvent.mouseEnter(getNode("target")!);
        expect(targetPort).toHaveAttribute("data-connection-validity", "valid");
        expect(handle("target", "right")).toHaveAttribute("data-connection-validity", "invalid");

        movePointer(targetPort, 4200);
        expect(targetPort).toHaveClass("connectingto");
        movePointer(null, 4300);
        expect(targetPort).not.toHaveClass("connectingto");
        expect(targetPort).toHaveAttribute("data-connection-validity", "valid");

        fireEvent.mouseLeave(getNode("target")!);
        expect(targetPort).not.toHaveAttribute("data-connection-validity");
        fireEvent.mouseUp(document, { clientX: 4300, clientY: 5000 });
    });

    it("fits the calculated layout when rule nodes have no saved positions", async () => {
        const { source } = await setup({
            initialFitToViewZoomLevel: undefined,
            initialRuleOperatorNodes: [
                ruleTestHelper.createRuleOperatorNode({ nodeId: "source" }),
                ruleTestHelper.createRuleOperatorNode({ nodeId: "target", inputs: ["source"] }),
            ],
        });
        const [from, to] = JSON.parse(screen.getByTestId("rule-positions").textContent!);
        expect(to.x).toBeGreaterThan(from.x);
        const bounds = {
            x: from.x,
            y: Math.min(from.y, to.y),
            width: to.x - from.x + source.offsetWidth,
            height: Math.abs(to.y - from.y) + source.offsetHeight,
        };
        const viewport = JSON.parse(screen.getByTestId("rule-viewport").textContent!);
        const expected = getViewportForBounds(bounds, viewport.width, viewport.height, 0.5, 1, 0.1);
        expect(viewport.zoom).toBeCloseTo(expected.zoom);
        expect(viewport.x).toBeCloseTo(expected.x);
        expect(viewport.y).toBeCloseTo(expected.y);
        expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    });

    it("centers the initial highlight at the requested zoom after fitting the graph", async () => {
        const { getNode } = await setup({
            initialHighlighting: { nodeIds: ["target"], message: "Highlighted target" },
            initialFitToViewZoomLevel: 0.8,
        });
        expect(screen.getByText("Highlighted target")).toBeInTheDocument();
        const target = getNode("target")!;
        await waitFor(() => {
            const viewport = JSON.parse(screen.getByTestId("rule-viewport").textContent!);
            expect(viewport.zoom).toBeCloseTo(0.8);
            expect(viewport.x + (390 + target.offsetWidth / 2) * viewport.zoom).toBeCloseTo(viewport.width / 2);
            expect(viewport.y + (60 + target.offsetHeight / 2) * viewport.zoom).toBeCloseTo(viewport.height / 2);
        });
    });
});
