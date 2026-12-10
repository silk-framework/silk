package org.silkframework.serialization.json

import io.swagger.v3.oas.annotations.media.Schema
import io.swagger.v3.oas.annotations.media.Schema.RequiredMode
import org.silkframework.config._
import org.silkframework.dataset.DatasetSpec.GenericDatasetSpec
import org.silkframework.dataset.{Dataset, DatasetSpec, DatasetTask}
import org.silkframework.entity._
import org.silkframework.rule.TransformSpec.TargetVocabularyListParameter
import org.silkframework.rule._
import org.silkframework.rule.evaluation.ReferenceLinks
import org.silkframework.rule.input._
import org.silkframework.rule.similarity._
import org.silkframework.rule.vocab.{GenericInfo, Vocabulary, VocabularyClass, VocabularyProperty}
import org.silkframework.runtime.activity.UserContext
import org.silkframework.runtime.templating.{TemplateVariables, TemplateVariablesParameter}
import org.silkframework.runtime.plugin._
import org.silkframework.runtime.serialization.{ReadContext, Serialization, WriteContext}
import org.silkframework.runtime.validation.{BadUserInputException, ValidationException}
import org.silkframework.serialization.json.EntitySerializers.EntitySchemaJsonFormat
import org.silkframework.serialization.json.InputJsonSerializer._
import org.silkframework.serialization.json.JsonHelpers._
import org.silkframework.serialization.json.JsonSerializers._
import org.silkframework.serialization.json.LinkingSerializers._
import org.silkframework.serialization.json.MetaDataSerializers._
import org.silkframework.serialization.json.PluginSerializers.PluginJsonFormat
import org.silkframework.util.{Identifier, IdentifierUtils, Uri}
import org.silkframework.workspace.activity.transform.{CachedEntitySchemata, VocabularyCacheValue}
import org.silkframework.workspace.annotation.UiAnnotations
import org.silkframework.workspace.{LoadedTask, TaskLoadingError}
import play.api.libs.json._

import scala.reflect.ClassTag
import scala.util.control.NonFatal

object InputJsonSerializer {
  final val PATH_INPUT: String ="pathInput"
  final val TRANSFORM_INPUT: String = "transformInput"
  final val INPUT_PORT_INPUT: String = "inputPortInput"
  final val RULE_BLOCK_INPUT: String = "ruleBlockInput"

  /** Operator tree: the structure and the conversion are found in the DTO companions. */
  implicit object InputJsonFormat extends DtoJsonFormat[Input, InputDto](InputDto)

  implicit object CachedEntitySchemataJsonFormat extends WriteOnlyJsonFormat[CachedEntitySchemata] {

    override def write(value: CachedEntitySchemata)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        "configured" -> EntitySchemaJsonFormat.write(value.configuredSchema),
        "untyped" -> value.untypedSchema.map(EntitySchemaJsonFormat.write)
      )
    }
  }
}

/**
  * Serializers for JSON.
  */
object JsonSerializers {

  final val ID = "id"
  final val TYPE = "type"
  final val DATA = "data"
  final val GENERIC_INFO = "genericInfo"
  final val PARAMETERS = "parameters"
  final val TEMPLATES = "templates"
  final val URI = "uri"
  final val METADATA = "metadata"
  final val OPERATOR = "operator"
  // Task types
  final val TASKTYPE = "taskType"
  final val TASK_TYPE_DATASET = "Dataset"
  final val TASK_TYPE_CUSTOM_TASK = "CustomTask"
  final val TASK_TYPE_TRANSFORM = "Transform"
  final val TASK_TYPE_LINKING = "Linking"
  final val TASK_TYPE_RULE_BLOCK = "RuleBlock"
  final val TASK_TYPE_WORKFLOW = "Workflow"
  // Plugin types
  final val PLUGIN_TYPE = "pluginType"
  final val AGGREGATION_OPERATOR = "AggregationOperator"
  final val TRANSFORM_OPERATOR = "TransformOperator"
  final val COMPARISON_OPERATOR = "ComparisonOperator"
  // Rule tasks
  final val LAYOUT = "layout"
  final val UI_ANNOTATIONS = "uiAnnotations"

  // Layout and annotations of the editors: the structure and the conversion are found in the DTO companions.
  implicit object RuleLayoutJsonFormat extends DtoJsonFormat[RuleLayout, RuleLayoutDto](RuleLayoutDto)
  implicit object UiAnnotationsJsonFormat extends DtoJsonFormat[UiAnnotations, UiAnnotationsDto](UiAnnotationsDto)

  /**
    * JSON format for [[TemplateVariablesParameter]].
    */
  implicit object TemplateVariablesParameterJsonFormat extends JsonFormat[TemplateVariablesParameter] {

    override def read(value: JsValue)(implicit readContext: ReadContext): TemplateVariablesParameter = {
      TemplateVariablesParameter(Json.fromJson[TemplateVariablesJson](value).get.convert)
    }

    override def write(value: TemplateVariablesParameter)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(TemplateVariablesJson(value.variables))
    }
  }

  implicit object TemplateVariablesJsonFormat extends JsonFormat[TemplateVariables] {

    override def read(value: JsValue)(implicit readContext: ReadContext): TemplateVariables = {
      TemplateVariables(value.as[JsArray].value.toSeq.map(Json.fromJson[TemplateVariableJson](_).get.convert))
    }

    override def write(value: TemplateVariables)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      JsArray(value.variables.map(v => Json.toJson(TemplateVariableJson(v))))
    }
  }



  implicit object StringJsonFormat extends JsonFormat[String] {
    /**
      * Deserializes a value.
      */
    override def read(value: JsValue)(implicit readContext: ReadContext): String = {
      value.as[JsString].value
    }

    /**
      * Serializes a value.
      */
    override def write(value: String)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      JsString(value)
    }
  }

  implicit object UriJsonFormat extends JsonFormat[Uri] {
    /**
      * Deserializes a value.
      */
    override def read(value: JsValue)(implicit readContext: ReadContext): Uri = {
      Uri.parse(value.as[JsString].value, readContext.prefixes)
    }

    /**
      * Serializes a value.
      */
    override def write(value: Uri)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      JsString(writeContext.prefixes.shorten(value.uri))
    }
  }

  implicit object DatasetSpecJsonFormat extends JsonFormat[GenericDatasetSpec] {

    private val URI_PROPERTY = TaskDataDto.URI_PROPERTY
    private val READ_ONLY = TaskDataDto.READ_ONLY

    private val pluginFormat = new PluginJsonFormat[Dataset]

    override def typeNames: Set[String] = Set(JsonSerializers.TASK_TYPE_DATASET)

    override def read(value: JsValue)(implicit readContext: ReadContext): GenericDatasetSpec = {
      new DatasetSpec(
        plugin = pluginFormat.read(value),
        uriAttribute = stringValueOption(value, URI_PROPERTY).filter(_.trim.nonEmpty).map(v => Uri(v.trim)),
        readOnly = booleanValueOption(value, READ_ONLY).getOrElse(false)
      )
    }

    override def write(value: GenericDatasetSpec)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      var json =
        Json.obj(
          TASKTYPE -> JsString(JsonSerializers.TASK_TYPE_DATASET),
          READ_ONLY -> value.readOnly
        )
      for(property <- value.uriAttribute) {
        json += (URI_PROPERTY -> JsString(property.uri))
      }
      json ++= pluginFormat.write(value.plugin)
      json
    }
  }

  implicit object CustomTaskJsonFormat extends JsonFormat[CustomTask] {

    private val pluginFormat = new PluginJsonFormat[CustomTask]

    override def typeNames: Set[String] = Set(TASK_TYPE_CUSTOM_TASK)

    override def read(value: JsValue)(implicit readContext: ReadContext): CustomTask = {
      pluginFormat.read(value)
    }

    override def write(value: CustomTask)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        TASKTYPE -> JsString(TASK_TYPE_CUSTOM_TASK),
      ) ++ pluginFormat.write(value)
    }
  }

  def readParameters(value: JsValue): Map[String, String] = {
    mustBeJsObject(mustBeDefined(value, PARAMETERS)) { array =>
      Json.fromJson[Map[String, String]](array) match {
        case JsSuccess(arr, _) => arr
        case error @ JsError(_) => throw new ValidationException("Could not read parameters from JSON. Details: " + JsError.toJson(error))
      }
    }
  }

  // Mapping rules: the structure and the conversion are found in the DTO companions.
  implicit object ValueTypeJsonFormat extends DtoJsonFormat[ValueType, ValueTypeDto](ValueTypeDto)
  implicit object MappingTargetJsonFormat extends DtoJsonFormat[MappingTarget, MappingTargetDto](MappingTargetDto)
  implicit object MappingRulesJsonFormat extends DtoJsonFormat[MappingRules, MappingRulesDto](MappingRulesDto)
  implicit object RootMappingRuleJsonFormat extends DtoJsonFormat[RootMappingRule, RootRuleDto](RootRuleDto)
  implicit object TransformRuleJsonFormat extends DtoJsonFormat[TransformRule, TransformRuleDto](TransformRuleDto)

  /**
    * Dataset selection.
    */
  implicit object DatasetSelectionJsonFormat extends JsonFormat[DatasetSelection] {
    final val INPUT_ID: String = "inputId"
    final val TYPE_URI: String = "typeUri"
    final val RESTRICTION: String = "restriction"

    /**
      * Deserializes a value.
      */
    override def read(value: JsValue)(implicit readContext: ReadContext): DatasetSelection = {
      val inputId: String = stringValueOption(value, INPUT_ID).getOrElse("")
      DatasetSelection(
        inputId = inputId,
        typeUri = Uri.parse(stringValue(value, TYPE_URI), readContext.prefixes),
        restriction = Restriction.parse(stringValue(value, RESTRICTION))(readContext.prefixes)
      )
    }

    /**
      * Serializes a value.
      */
    override def write(value: DatasetSelection)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      val inputId: String = value.inputId.value.map(_.toString).getOrElse("")
      Json.obj(
        INPUT_ID -> inputId,
        TYPE_URI -> value.typeUri.serialize(writeContext.prefixes),
        RESTRICTION -> value.restriction.generateCustomRestriction(writeContext.prefixes).toSparql
      )
    }
  }

  /**
    * Transform Specification
    */
  implicit object TransformSpecJsonFormat extends JsonFormat[TransformSpec] {
    final val SELECTION = "selection"
    final val RULES_PROPERTY: String = "mappingRule"
    final val OUTPUT: String = "output"
    final val ERROR_OUTPUT: String = "errorOutput"
    final val TARGET_VOCABULARIES: String = "targetVocabularies"
    final val ABORT_IF_ERRORS_OCCUR: String = "abortIfErrorsOccur"

    private val pluginFormat = new PluginJsonFormat[TransformSpec](Some(ClassPluginDescription.create(classOf[TransformSpec])))

    override def typeNames: Set[String] = Set(TASK_TYPE_TRANSFORM)

    /**
      * Deserializes a value.
      */
    override def read(value: JsValue)(implicit readContext: ReadContext): TransformSpec = {
      val parametersObj = objectValue(value, PARAMETERS)
      val objParameters = ParameterValues(Map(
        RULES_PROPERTY -> ParameterObjectValue(optionalValue(parametersObj, RULES_PROPERTY).map(fromJson[RootMappingRule]).getOrElse(RootMappingRule.empty))
      ))
      pluginFormat.read(value, objParameters)
    }

    /**
      * Serializes a value.
      */
    override def write(value: TransformSpec)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        TASKTYPE -> TASK_TYPE_TRANSFORM,
      ) ++ pluginFormat.write(value)
    }
  }

  // Linkage rules: the structure and the conversion are found in the DTO companions.
  implicit object SimilarityOperatorJsonFormat extends DtoJsonFormat[SimilarityOperator, SimilarityOperatorDto](SimilarityOperatorDto)
  implicit object LinkageRuleJsonFormat extends DtoJsonFormat[LinkageRule, LinkageRuleDto](LinkageRuleDto)

  implicit object LinkSpecJsonFormat extends JsonFormat[LinkSpec] {
    final val SOURCE = "source"
    final val TARGET = "target"
    final val RULE = "rule"
    final val OUTPUT = "output"
    final val REFERENCE_LINKS = "referenceLinks"
    final val LINK_LIMIT = "linkLimit"
    final val MATCHING_EXECUTION_TIMEOUT = "matchingExecutionTimeout"

    private val pluginFormat = new PluginJsonFormat[LinkSpec](Some(ClassPluginDescription.create(classOf[LinkSpec])))

    override def typeNames: Set[String] = Set(TASK_TYPE_LINKING)

    override def read(value: JsValue)(implicit readContext: ReadContext): LinkSpec = {
      val jsonParameters = objectValue(value, PARAMETERS)
      val objParameters = ParameterValues(Map(
        RULE -> ParameterObjectValue(optionalValue(jsonParameters, RULE).map(fromJson[LinkageRule]).getOrElse(LinkageRule())),
        REFERENCE_LINKS -> ParameterObjectValue(optionalValue(jsonParameters, REFERENCE_LINKS).map(fromJson[ReferenceLinks]).getOrElse(ReferenceLinks.empty))
      ))
      pluginFormat.read(value, objParameters)
    }

    override def write(value: LinkSpec)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      val json =
        Json.obj(
          TASKTYPE -> TASK_TYPE_LINKING,
        ) ++ pluginFormat.write(value)
      json
    }
  }

  // Rule block model: the structure and the conversion are found in the DTO companions.
  implicit object RuleBlockContentJsonFormat extends DtoJsonFormat[RuleBlockModel, RuleBlockModelDto](RuleBlockModelDto)

  implicit object RuleBlockInspectionSnapshotJsonFormat extends WriteOnlyJsonFormat[RuleBlockInspectionSnapshot] {
    final val PORTS = "ports"
    final val OPERATOR_TREE = "operatorTree"

    override def write(value: RuleBlockInspectionSnapshot)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        PORTS -> value.ports.map(RuleBlockPortDto.write),
        OPERATOR_TREE -> toJsonOpt(value.operatorTree),
        LAYOUT -> toJson(value.layout),
        UI_ANNOTATIONS -> toJson(value.uiAnnotations)
      )
    }
  }

  implicit object RuleBlockInspectionJsonFormat extends WriteOnlyJsonFormat[RuleBlockInspection] {
    final val SNAPSHOTS = "snapshots"

    override def write(value: RuleBlockInspection)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        SNAPSHOTS -> JsObject(value.snapshots.toSeq.sortBy(_._1.toString).map { case (ruleBlockId, snapshot) =>
          ruleBlockId.toString -> RuleBlockInspectionSnapshotJsonFormat.write(snapshot)
        })
      )
    }
  }

  implicit object RuleBlockSpecJsonFormat extends JsonFormat[RuleBlockSpec] {
    private final val MODEL = "ruleBlockModel"

    private val pluginFormat = new PluginJsonFormat[RuleBlockSpec](Some(ClassPluginDescription.create(classOf[RuleBlockSpec])))

    override def typeNames: Set[String] = Set(TASK_TYPE_RULE_BLOCK)

    override def read(value: JsValue)(implicit readContext: ReadContext): RuleBlockSpec = {
      val jsonParameters = objectValue(value, PARAMETERS)
      val objParameters = ParameterValues(Map(
        MODEL -> ParameterObjectValue(optionalValue(jsonParameters, MODEL).map(fromJson[RuleBlockModel]).getOrElse(RuleBlockModel.empty))
      ))
      pluginFormat.read(value, objParameters)
    }

    override def write(value: RuleBlockSpec)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        TASKTYPE -> TASK_TYPE_RULE_BLOCK
      ) ++ pluginFormat.write(value)
    }
  }

  /**
    * Task
    */
  implicit object TaskSpecJsonFormat extends JsonFormat[TaskSpec] {

    // Holds all JSON formats for sub classes of TaskSpec.
    private lazy val taskSpecFormats: Seq[JsonFormat[TaskSpec]] = {
      Serialization.availableFormats.filter(f => f.isInstanceOf[JsonFormat[_]] && classOf[TaskSpec].isAssignableFrom(f.valueType) && f.valueType != classOf[TaskSpec])
        .map(_.asInstanceOf[JsonFormat[TaskSpec]])
    }

    /**
      * Retrieves the task format for a given task spec.
      *
      * @return The task format, if available. None, otherwise.
      */
    def taskSpecFormat(value: TaskSpec): Option[JsonFormat[TaskSpec]] = {
      taskSpecFormats.find(_.valueType.isAssignableFrom(value.getClass))
    }

    override def read(value: JsValue)(implicit readContext: ReadContext): TaskSpec = {
      val taskType = stringValue(value, TASKTYPE)
      taskSpecFormats.find(_.typeNames.contains(taskType)) match {
        case Some(format) =>
          format.read(value)
        case None =>
          throw new ValidationException(s"The encountered task type $taskType does not correspond to a known task type")
      }
    }

    override def write(value: TaskSpec)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      taskSpecFormat(value) match {
        case Some(format) =>
          format.write(value)
        case None =>
          throw new ValidationException(s"No serialization format found for class ${value.getClass.getName}")
      }
    }
  }

  /**
    * Task
    *
    * @param dependentTaskFormatter Converts dependent tasks to a different JSON format than the string ID.
    */
  class TaskJsonFormat[T <: TaskSpec : ClassTag](options: TaskFormatOptions = TaskFormatOptions(),
                                                 userContext: Option[UserContext] = None,
                                                 dependentTaskFormatter: Option[String => JsValue] = None)(implicit dataFormat: JsonFormat[T]) extends JsonFormat[LoadedTask[T]] {

    /**
      * Deserializes a value. The envelope is validated strictly via the [[TaskDto]] wire model;
      * the task data itself is read by the type-specific format, which receives the raw JSON so that
      * plugin-defined content is passed through untouched.
      */
    override def read(value: JsValue)(implicit readContext: ReadContext): LoadedTask[T] = {
      // Best-effort id extraction upfront, so that parse failures can be attributed to the task.
      var taskId: Identifier = TaskJsonFormat.taskIdForErrors(value)
      try {
        val dto = TaskDto.parseTaskJson(value)
        val id: Identifier = if(dto.id.nonEmpty) {
          Identifier(dto.id)
        } else {
          // Generate unique ID from label if no ID was supplied
          dto.metadata.flatMap(_.label).filter(_.trim.nonEmpty) match {
            case Some(label) =>
              IdentifierUtils.generateTaskId(label)
            case None =>
              throw BadUserInputException("The label must not be empty if no ID is provided!")
          }
        }
        taskId = id
        // Read the execution variables first, so that parameter templates referencing them resolve against the task's own defaults.
        // Variable templates are resolved like at save time. If the variables are absent, the context's
        // execution scope is kept (seeded with the stored variables on task updates).
        val providedVariables = dto.executionVariables.map(variables => TemplateVariables(variables.map(_.convert)))
        val dataContext = providedVariables.fold(readContext) { v =>
          val resolved = v.resolvedKeepingUnresolved(readContext.templateVariables.all.withoutSensitiveVariables())
          readContext.copy(templateVariables = readContext.templateVariables.withExecutionDefaults(resolved))
        }
        val task = PlainTask(
          id = id,
          data = fromJson[T](objectValue(value, DATA))(dataFormat, dataContext),
          metaData = dto.metadata.map(_.toMetaData).getOrElse(MetaData.empty),
          executionVariables = providedVariables.getOrElse(TemplateVariables.empty)
        )

        LoadedTask.success(task)
      } catch {
        case NonFatal(ex) =>
          LoadedTask.failed(TaskLoadingError(readContext.projectId, taskId, ex, factoryFunction = None, originalParameterValues = None))
      }
    }

    /**
      * Serializes a value by building the [[TaskDto]] wire model.
      */
    override def write(task:  LoadedTask[T])(implicit writeContext: WriteContext[JsValue]): JsValue = {
      // If any of the option defaults is changed, the annotations on TaskFormatOptions need to be updated
      // Serialize the task data with the execution scope seeded, so that parameter templates referencing execution variables evaluate.
      val dataContext = writeContext.copy(templateVariables = writeContext.templateVariables.withExecutionDefaults(task.executionVariables))
      val taskDataJson = toJson(task.data)(dataFormat, dataContext).as[JsObject]
      val dto = TaskDto(
        id = task.id.toString,
        project = writeContext.projectId.map(_.toString),
        metadata = if(options.includeMetaData.getOrElse(true)) Some(MetaDataPlain.fromMetaData(task.metaData)) else None,
        executionVariables = if(task.executionVariables.variables.nonEmpty) Some(task.executionVariables.variables.map(v => TemplateVariableJson(v.forStorage))) else None,
        // The task type is always added at the top level, regardless of whether the task data is included
        taskType = (taskDataJson \ TASKTYPE).asOpt[String],
        data = if(options.includeTaskData.getOrElse(true)) Some(TaskDataDto.fromDataJson(taskDataJson)) else None,
        properties = if(options.includeTaskProperties.getOrElse(false)) Some(TaskPropertyDto.fromTask(task)) else None,
        relations = if(options.includeRelations.getOrElse(false) && userContext.isDefined) Some(TaskRelationsDto.fromTask(task, dependentTaskFormatter)(userContext.get)) else None,
        schemata = if(options.includeSchemata.getOrElse(false)) Some(TaskSchemataDto.fromTask(task)) else None
      )
      Json.toJson(dto)
    }
  }

  object TaskJsonFormat {

    /** Name of the JSON attribute that holds the execution variables of a task. */
    final val EXECUTION_VARIABLES = "executionVariables"

    /** Task id that is reported if the id of a failing task cannot be determined. */
    private val UNKNOWN_TASK_ID = Identifier("__unknown__")

    /**
      * Extracts the task id from the raw JSON for error reporting.
      * Never fails: an id that is missing or not a valid identifier is reported as [[UNKNOWN_TASK_ID]].
      */
    private def taskIdForErrors(value: JsValue): Identifier = {
      (value \ ID).asOpt[String]
        .map(_.trim)
        .filter(id => id.nonEmpty && id.forall(Identifier.isAllowed))
        .map(Identifier(_))
        .getOrElse(UNKNOWN_TASK_ID)
    }
  }

  /**
    * Task serialization options.
    * Should use a format that can be serialized with the Play Json library.
    *
    * @param includeMetaData Include the task meta data.
    * @param includeTaskData Include the task data.
    * @param includeTaskProperties Retrieves a list of properties as key-value pairs to be displayed to the user.
    * @param includeRelations Include relations to other tasks.
    * @param includeSchemata Include the input and output schemata of the task.
    */
  case class TaskFormatOptions(@Schema(
                                 description = "Include the task meta data.",
                                 defaultValue = "true",
                                 implementation = classOf[Boolean]
                               )
                               includeMetaData: Option[Boolean] = None,
                               @Schema(
                                 description = "Include the task data.",
                                 defaultValue = "true",
                                 implementation = classOf[Boolean]
                               )
                               includeTaskData: Option[Boolean] = None,
                               @Schema(
                                 description = "Retrieves a list of properties as key-value pairs to be displayed to the user.",
                                 defaultValue = "false",
                                 implementation = classOf[Boolean]
                               )
                               includeTaskProperties: Option[Boolean] = None,
                               @Schema(
                                 description = "Include relations to other tasks.",
                                 defaultValue = "false",
                                 requiredMode = RequiredMode.NOT_REQUIRED,
                                 implementation = classOf[Boolean]
                               )
                               includeRelations: Option[Boolean] = None,
                               @Schema(
                                 description = "Include the input and output schemata of the task.",
                                 defaultValue = "false",
                                 implementation = classOf[Boolean]
                               )
                               includeSchemata: Option[Boolean] = None)

  /**
    * Dataset Task
    */
  implicit object DatasetTaskJsonFormat extends JsonFormat[DatasetTask] {
    override def read(value: JsValue)(implicit readContext: ReadContext): DatasetTask = {
      val task = new TaskJsonFormat[GenericDatasetSpec].read(value)
      DatasetTask.fromTask(task)
    }
    override def write(value: DatasetTask)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      new TaskJsonFormat[GenericDatasetSpec].write(value)
    }
  }

  /**
    * Transform Task
    */
  implicit object TransformTaskJsonFormat extends JsonFormat[TransformTask] {
    override def read(value: JsValue)(implicit readContext: ReadContext): TransformTask = {
      val task = new TaskJsonFormat[TransformSpec].read(value)
      TransformTask.fromTask(task)
    }
    override def write(value: TransformTask)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      new TaskJsonFormat[TransformSpec].write(value)
    }
  }

  /**
    * Rule block Task
    */
  implicit object RuleBlockTaskJsonFormat extends JsonFormat[RuleBlockTask] {
    override def read(value: JsValue)(implicit readContext: ReadContext): RuleBlockTask = {
      val task = new TaskJsonFormat[RuleBlockSpec].read(value)
      RuleBlockTask(task.id, task.data, task.metaData, task.executionVariables)
    }
    override def write(value: RuleBlockTask)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      new TaskJsonFormat[RuleBlockSpec].write(value)
    }
  }

  /**
    * Generic Task
    */
  implicit object GenericTaskJsonFormat extends JsonFormat[Task[TaskSpec]] {
    override def read(value: JsValue)(implicit readContext: ReadContext): Task[TaskSpec] = {
      new TaskJsonFormat[TaskSpec].read(value)
    }
    override def write(value: Task[TaskSpec])(implicit writeContext: WriteContext[JsValue]): JsValue = {
      new TaskJsonFormat[TaskSpec].write(value)
    }
  }

  /** Vocabulary */
  implicit object GenericInfoJsonFormat extends JsonFormat[GenericInfo] {
    final val DESCRIPTION: String = "description"
    final val LABEL: String = "label"
    final val ALT_LABELS: String = "altLabels"

    override def read(value: JsValue)(implicit readContext: ReadContext): GenericInfo = {
      GenericInfo(
        uri = stringValue(value, URI),
        label = stringValueOption(value, LABEL),
        description = stringValueOption(value, DESCRIPTION),
        altLabels = optionalValue(value, ALT_LABELS).toSeq.flatMap { array =>
          mustBeJsArray(array) { jsArray =>
            jsArray.value.map(_.as[String])
          }
        }
      )
    }

    override def write(value: GenericInfo)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      val altLabels = JsArray(value.altLabels.map(l => JsString(l)))
      JsObject(
        Seq(
          URI -> UriJsonFormat.write(value.uri)
        ) ++ value.label.map { l =>
          LABEL -> JsString(l)
        } ++ value.description.map { d =>
          DESCRIPTION -> JsString(d)
        } ++ Seq(
          ALT_LABELS -> altLabels
        ).filter(_._2.value.nonEmpty)
      )
    }
  }

  implicit object VocabularyCacheValueJsonFormat extends JsonFormat[VocabularyCacheValue] {
    final val VOCABULARIES = "vocabularies"
    override def read(value: JsValue)(implicit readContext: ReadContext): VocabularyCacheValue = {
      throw new RuntimeException("De-serializing VocabularyCacheValue JSON strings is not supported!")
    }

    override def write(value: VocabularyCacheValue)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        VOCABULARIES -> value.vocabularies.map(VocabularyJsonFormat.write)
      )
    }
  }

  implicit object VocabularyJsonFormat extends JsonFormat[Vocabulary] {
    final val CLASSES = "classes"
    final val PROPERTIES = "properties"

    override def read(value: JsValue)(implicit readContext: ReadContext): Vocabulary = {
      throw new RuntimeException("De-serializing Vocabulary JSON strings is not supported!")
    }

    override def write(value: Vocabulary)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        GENERIC_INFO -> GenericInfoJsonFormat.write(value.info),
        CLASSES -> value.classes.map(VocabularyClassJsonFormat.write).toSeq,
        PROPERTIES -> value.properties.map(VocabularyPropertyJsonFormat.write).toSeq
      )
    }
  }

  /** VocabularyProperty */
  implicit object VocabularyPropertyJsonFormat extends JsonFormat[VocabularyProperty] {
    final val DOMAIN = "domain"
    final val RANGE = "range"
    final val PROPERTY_TYPE = "propertyType"

    override def read(value: JsValue)(implicit readContext: ReadContext): VocabularyProperty = {
      throw new RuntimeException("De-serializing VocabularyProperty JSON strings is not supported!")
    }

    override def write(value: VocabularyProperty)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      JsObject(
        Seq(
          GENERIC_INFO -> GenericInfoJsonFormat.write(value.info),
          PROPERTY_TYPE -> JsString(value.propertyType.id)
        ) ++ value.domain.map { d =>
          DOMAIN -> UriJsonFormat.write(d.info.uri)
        } ++ value.range.map { r =>
          RANGE -> UriJsonFormat.write(r.info.uri)
        }
      )
    }
  }

  /** VocabularyClass */
  implicit object VocabularyClassJsonFormat extends JsonFormat[VocabularyClass] {
    override def read(value: JsValue)(implicit readContext: ReadContext): VocabularyClass = {
      throw new RuntimeException("De-serializing VocabularyClass JSON strings is not supported!")
    }

    override def write(value: VocabularyClass)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      JsObject(
        Seq(
          "genericInfo" -> GenericInfoJsonFormat.write(value.info),
          "parentClasses" -> JsArray(value.parentClasses.map(uri => UriJsonFormat.write(uri)).toSeq)
        )
      )
    }
  }

  def toJson[T](value: T)(implicit format: JsonFormat[T], writeContext: WriteContext[JsValue]): JsValue = {
    format.write(value)
  }

  def toJsonOpt[T](value: Option[T])(implicit format: JsonFormat[T], writeContext: WriteContext[JsValue]): JsValue = {
    value match {
      case Some(v) =>
        format.write(v)
      case None =>
        JsNull
    }
  }

  def toJsonEmptyContext[T](value: T)(implicit format: JsonFormat[T]): JsValue = {
    implicit val emptyWriteContext: WriteContext[JsValue] = WriteContext.empty[JsValue]
    format.write(value)
  }

  def fromJson[T](node: JsValue)(implicit format: JsonFormat[T], readContext: ReadContext): T = {
    format.read(node)
  }
}
