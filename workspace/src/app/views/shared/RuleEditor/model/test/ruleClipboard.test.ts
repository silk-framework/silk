import { parseRuleClipboardTask, RuleClipboardError } from "../ruleClipboard";

const node = {
    nodeId: "a",
    pluginId: "custom",
    pluginType: "CustomOperator",
    position: { x: 0, y: -2 },
    inputHandleIds: [],
};
const edge = { source: "a", target: "b", targetHandle: "0" };
const fragment = (nodes: unknown[], edges: unknown[] = []) => ({ task: { data: { nodes, edges } } });

describe("parseRuleClipboardTask", () => {
    it.each(["", "{", "42", "null", "[]", "{}", '{"task":{"data":{}}}'])(
        "rejects unrelated clipboard text %j",
        (text) => {
            expect(() => parseRuleClipboardTask(text)).toThrow(expect.objectContaining({ code: "noRuleData" }));
        },
    );

    it.each([
        [fragment([]), "task.data.nodes", "nodes"],
        [{ task: { data: { nodes: [node] } } }, "task.data.edges", "array"],
        [fragment([node, node]), "task.data.nodes[1].nodeId", "duplicate"],
        [fragment([{ ...node, pluginId: " " }]), "task.data.nodes[0].pluginId", "identifier"],
        [fragment([{ ...node, inputHandleIds: [null] }]), "task.data.nodes[0].inputHandleIds[0]", "string"],
        [fragment([{ ...node, dimension: { height: false } }]), "task.data.nodes[0].dimension.height", "number"],
        [
            fragment([{ ...node, parameters: { lang: { value: 3 } } }]),
            'task.data.nodes[0].parameters["lang"].value',
            "string",
        ],
        [
            fragment([{ ...node, nodeMetaData: { label: "A", tags: {} } }]),
            "task.data.nodes[0].nodeMetaData.tags",
            "array",
        ],
        [fragment([node], [edge]), "task.data.edges[0].target", "unknownNode"],
        [fragment([node], [{ ...edge, source: "missing" }]), "task.data.edges[0].source", "unknownNode"],
        [fragment([node], [null]), "task.data.edges[0]", "object"],
        [fragment([node], [{ ...edge, target: "a", targetHandle: null }]), "task.data.edges[0].targetHandle", "string"],
        [{ task: { ...fragment([node]).task, metaData: { project: 5 } } }, "task.metaData.project", "string"],
    ] as const)("identifies the invalid field in %j", (payload, path, reason) => {
        const parse = () => parseRuleClipboardTask(JSON.stringify(payload));
        expect(parse).toThrow(RuleClipboardError);
        expect(parse).toThrow(expect.objectContaining({ code: "invalidRuleData", path, reason }));
    });

    it("accepts a single operator without provenance or connections", () => {
        const { data, metaData } = parseRuleClipboardTask(JSON.stringify(fragment([node])));
        expect(data).toEqual({ nodes: [node], edges: [] });
        expect(metaData).toEqual({});
    });

    it("preserves connections, optional node fields, provenance and editor-specific data", () => {
        const target = {
            ...node,
            nodeId: "b",
            inputHandleIds: ["0"],
            dimension: { width: 40 },
            parameters: { first: "", lang: { value: "en", label: "English" } },
            nodeMetaData: { label: "Target", tags: ["example"], description: "" },
        };
        const task = {
            data: { nodes: [node, target], edges: [edge] },
            metaData: { project: "other", task: "origin" },
            editorData: { inputPorts: [] },
        };
        expect(parseRuleClipboardTask(JSON.stringify({ task }))).toEqual(task);
    });
});
