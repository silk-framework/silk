import { IInputSource } from "../shared/task.typings";
import { IMetadata } from "@ducks/shared/typings";
import { IValueInput, RuleLayout } from "../shared/rules/rule.typings";
import { Stacktrace } from "../../shared/SampleError/SampleError";
import { StickyNote } from "@eccenca/gui-elements";
import { IRuleBlockSnapshots } from "../ruleBlock/ruleBlock.types";

export type PartialBy<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;

/** Parameters of a transform task. */
export interface ITransformRule {
    /** The ID of the transform rule. */
    id: string;
    /** The mapping editor can handle these types of mapping rules. */
    type: "direct" | "complexUri" | "complex" | "uri";
    /** Meta data of the mapping rule, e.g. label and description. */
    metadata: IMetadata;
}

/** A simple 1 to 1 mapping rule. */
export interface IDirectTransformRule extends ITransformRule {
    type: "direct";
    /** The source path expression. Silk path syntax. */
    sourcePath: string;
    mappingTarget: IMappingTarget;
}

export interface IComplexMappingRule extends ITransformRule {
    /** A URI rule is of type "complexUri". */
    type: "complex" | "complexUri";
    /** All used input paths. Silk path syntax. Derived by the backend, only returned for type "complex". */
    sourcePaths?: string[];
    /** The rule operator tree. */
    operator: IValueInput;
    /** Rule operator layout information. */
    layout: RuleLayout;
    uiAnnotations: {
        stickyNotes: StickyNote[];
    };
}

/** A constant URI rule. */
export interface IUriRule extends ITransformRule {
    type: "uri";
    pattern: string;
}

/** The target specification of the mapping rule. */
export interface IMappingTarget {
    /** The target property URI of the mapping rule. */
    uri: string;
    /** The data type of the value, e.g. string, int, URI etc. */
    valueType: IValueType;
    /** If this relationship is inverted, i.e. child points to the parent. Only possible if the value is a
     * resource/object and only applicable to datasets that support backward properties like graph-based datasets. */
    isBackwardProperty: boolean;
    /** If true then this should become an attribute. Only applicable to datasets that define attributes like XML. */
    isAttribute: boolean;
}

export interface IValueType {
    /** The type of the target value, e.g. 'StringValueType' */
    nodeType: string;
}

export interface EvaluatedTransformEntity {
    operatorId: string;
    values: string[];
    error: string | null;
    stacktrace?: Stacktrace;
    children: EvaluatedTransformEntity[];
}

export interface ITransformRuleEvaluationResponse {
    evaluatedValues: EvaluatedTransformEntity[];
    ruleBlockInspection: IRuleBlockSnapshots;
}

export interface ITransformTaskParameters {
    /** The mapping rule*/
    mappingRule: any;
    abortIfErrorsOccur: string | boolean;
    /** Error output task ID */
    errorOutput: string;
    /** Selected target vocabularies. All, none or a list of vocabulary URIs. */
    targetVocabularies: "all installed vocabularies" | "no vocabularies" | string;
    /** The input task data. */
    selection: IInputSource;
    /** The output task ID */
    output: string;
}

export type NewTransformRule = PartialBy<ITransformRule, "id" | "metadata">;
export type NewComplexMappingRule = PartialBy<IComplexMappingRule, "id" | "metadata">;

// Mapping rule editor parameter types

export interface AlternativeSaveResult {
    /** Use this rule for subsequent reloads. Omitting it restores the normal reload behavior. */
    ruleToCache?: NewComplexMappingRule;
}

interface RuleToBeEdited {
    /** Overrides the normal backend save. Return ruleToCache to opt in to local reloads; throw or reject on failure. */
    alternativeSave:
        | undefined
        | ((
              updatedRule: NewComplexMappingRule,
          ) => void | AlternativeSaveResult | Promise<void | AlternativeSaveResult>);
}

export interface InitialRuleHighlighting {
    message: string;
    nodeIds: string[];
}

// Editor component specific types
export interface ActualRule extends RuleToBeEdited {
    /** The actual rule object that will be loaded into the rule editor. */
    rule: NewTransformRule;
    /** Set the rule editor parameter to have the Save button enabled from the beginning. */
    saveInitiallyEnabled: boolean;
    /** Initially highlights the given operator nodes and shows a message explaining why the nodes are highlighted.
     * When the notification is closed the highlighting of the nodes is removed again.  */
    initialHighlighting?: InitialRuleHighlighting;
}

export interface RuleReference extends RuleToBeEdited {
    /** The ID of the rule that should be fetched from the backend and loaded into the rule editor. */
    ruleId: string;
}

export type RuleParameterType = ActualRule | RuleReference;
