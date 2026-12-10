import type { RuleClipboardTask, RuleNodeCopySerialization } from "./RuleEditorModel.typings";

type InvalidFieldReason =
    | "object"
    | "string"
    | "identifier"
    | "number"
    | "array"
    | "nodes"
    | "duplicate"
    | "unknownNode";

export class RuleClipboardError extends Error {
    readonly code: "noRuleData" | "invalidRuleData";
    readonly path?: string;
    readonly reason?: InvalidFieldReason;
    readonly id?: string;

    constructor(code: RuleClipboardError["code"], path?: string, reason?: InvalidFieldReason, id?: string) {
        super([code, path, reason, id].filter(Boolean).join(": "));
        this.name = "RuleClipboardError";
        this.code = code;
        this.path = path;
        this.reason = reason;
        this.id = id;
    }
}

function invalid(path: string, reason: InvalidFieldReason, id?: string): never {
    throw new RuleClipboardError("invalidRuleData", path, reason, id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, path: string) {
    return isRecord(value) ? value : invalid(path, "object");
}

function string(value: unknown, path: string): string {
    return typeof value === "string" ? value : invalid(path, "string");
}

function identifier(value: unknown, path: string): string {
    return typeof value === "string" && value.trim() ? value : invalid(path, "identifier");
}

function finiteNumber(value: unknown, path: string): number {
    return typeof value === "number" && Number.isFinite(value) ? value : invalid(path, "number");
}

function stringArray(value: unknown, path: string): string[] {
    if (!Array.isArray(value)) invalid(path, "array");
    return value.map((item, index) => string(item, `${path}[${index}]`));
}

function parseClipboardNode(raw: unknown, path: string): RuleNodeCopySerialization {
    const node = record(raw, path);
    const position = record(node.position, `${path}.position`);
    const result: RuleNodeCopySerialization = {
        nodeId: identifier(node.nodeId, `${path}.nodeId`),
        pluginId: identifier(node.pluginId, `${path}.pluginId`),
        pluginType: identifier(node.pluginType, `${path}.pluginType`),
        position: {
            x: finiteNumber(position.x, `${path}.position.x`),
            y: finiteNumber(position.y, `${path}.position.y`),
        },
        inputHandleIds: stringArray(node.inputHandleIds, `${path}.inputHandleIds`),
    };
    if (node.dimension !== undefined) {
        const { width, height } = record(node.dimension, `${path}.dimension`);
        result.dimension = {
            width: width === undefined ? undefined : finiteNumber(width, `${path}.dimension.width`),
            height: height === undefined ? undefined : finiteNumber(height, `${path}.dimension.height`),
        };
    }
    if (node.parameters !== undefined) {
        result.parameters = Object.fromEntries(
            Object.entries(record(node.parameters, `${path}.parameters`)).map(([key, rawValue]) => {
                if (typeof rawValue === "string") return [key, rawValue] as const;
                const field = `${path}.parameters[${JSON.stringify(key)}]`;
                const parameter = record(rawValue, field);
                const value = string(parameter.value, `${field}.value`);
                const label = parameter.label === undefined ? undefined : string(parameter.label, `${field}.label`);
                return [key, { value, label }] as const;
            }),
        );
    }
    if (node.nodeMetaData !== undefined) {
        const meta = record(node.nodeMetaData, `${path}.nodeMetaData`);
        result.nodeMetaData = { label: string(meta.label, `${path}.nodeMetaData.label`) };
        if (meta.description !== undefined)
            result.nodeMetaData.description = string(meta.description, `${path}.nodeMetaData.description`);
        if (meta.tags !== undefined) result.nodeMetaData.tags = stringArray(meta.tags, `${path}.nodeMetaData.tags`);
    }
    return result;
}

export function parseRuleClipboardTask(text: string): RuleClipboardTask {
    let payload: unknown;
    try {
        payload = JSON.parse(text);
    } catch {
        throw new RuleClipboardError("noRuleData");
    }
    if (!isRecord(payload) || !isRecord(payload.task)) throw new RuleClipboardError("noRuleData");
    const { data, metaData, editorData } = payload.task;
    if (!isRecord(data) || !("nodes" in data || "edges" in data)) throw new RuleClipboardError("noRuleData");
    if (!Array.isArray(data.nodes) || !data.nodes.length) invalid("task.data.nodes", "nodes");
    if (!Array.isArray(data.edges)) invalid("task.data.edges", "array");

    const ids = new Set<string>();
    const nodes = data.nodes.map((raw: unknown, index: number) => {
        const path = `task.data.nodes[${index}]`;
        const node = parseClipboardNode(raw, path);
        if (ids.has(node.nodeId)) invalid(`${path}.nodeId`, "duplicate", node.nodeId);
        ids.add(node.nodeId);
        return node;
    });
    const edges = data.edges.map((raw: unknown, index: number) => {
        const path = `task.data.edges[${index}]`;
        const edge = record(raw, path);
        const source = identifier(edge.source, `${path}.source`);
        const target = identifier(edge.target, `${path}.target`);
        if (!ids.has(source)) invalid(`${path}.source`, "unknownNode", source);
        if (!ids.has(target)) invalid(`${path}.target`, "unknownNode", target);
        return {
            source,
            target,
            targetHandle: string(edge.targetHandle, `${path}.targetHandle`),
            type: edge.type === undefined ? undefined : string(edge.type, `${path}.type`),
        };
    });
    const provenance: RuleClipboardTask["metaData"] = {};
    if (metaData !== undefined) {
        const meta = record(metaData, "task.metaData");
        for (const key of ["domain", "project", "task"] as const) {
            if (meta[key] !== undefined) provenance[key] = string(meta[key], `task.metaData.${key}`);
        }
    }
    return { data: { nodes, edges }, metaData: provenance, editorData };
}
