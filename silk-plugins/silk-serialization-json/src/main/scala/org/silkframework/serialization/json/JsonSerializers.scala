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
import org.silkframework.rule.util.UriPatternParser
import org.silkframework.rule.vocab.{GenericInfo, Vocabulary, VocabularyClass, VocabularyProperty}
import org.silkframework.runtime.activity.UserContext
import org.silkframework.runtime.templating.{TemplateVariables, TemplateVariablesParameter}
import org.silkframework.runtime.plugin._
import org.silkframework.runtime.serialization.{ReadContext, Serialization, WriteContext}
import org.silkframework.runtime.validation.{BadUserInputException, TaskValidationException, ValidationException}
import org.silkframework.serialization.json.EntitySerializers.EntitySchemaJsonFormat
import org.silkframework.serialization.json.InputJsonSerializer._
import org.silkframework.serialization.json.JsonHelpers._
import org.silkframework.serialization.json.JsonSerializers.ObjectMappingJsonFormat.MAPPING_TARGET
import org.silkframework.serialization.json.JsonSerializers._
import org.silkframework.serialization.json.LinkingSerializers._
import org.silkframework.serialization.json.MetaDataSerializers._
import org.silkframework.serialization.json.PluginSerializers.{ParameterValuesJsonFormat, PluginJsonFormat}
import org.silkframework.util.{DPair, Identifier, IdentifierUtils, Uri}
import org.silkframework.workspace.activity.transform.{CachedEntitySchemata, VocabularyCacheValue}
import org.silkframework.workspace.annotation.{StickyNote, UiAnnotations}
import org.silkframework.workspace.{LoadedTask, TaskLoadingError}
import play.api.libs.json._

import scala.reflect.ClassTag
import scala.util.control.NonFatal
import scala.util.{Failure, Try}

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


  /** Sticky note */
  implicit object StickyNoteJsonFormat extends JsonFormat[StickyNote] {
    final val CONTENT = "content"
    final val COLOR = "color"
    final val POSITION = "position"
    final val DIMENSION = "dimension"

    override def read(json: JsValue)(implicit readContext: ReadContext): StickyNote = {
      val id = stringValue(json, ID)
      val content = stringValue(json, CONTENT)
      val color = stringValue(json, COLOR)
      val positionObject = mustBeDefined(json, POSITION)
      var position = NodePositionJsonFormat.read(positionObject)
      // For backward compatibility
      if(positionObject.isInstanceOf[JsArray]) {
        optionalValue(json, DIMENSION).map(fromJsonValidated[(Double, Double)]).foreach { case (width, height) =>
          position = position.copy(width = Some(width.toInt), height = Some(height.toInt))
        }
      }
      StickyNote(id, content, color, position)
    }

    override def write(stickyNote: StickyNote)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        ID -> stickyNote.id,
        CONTENT -> stickyNote.content,
        COLOR -> stickyNote.color,
        POSITION -> NodePositionJsonFormat.write(stickyNote.position)
      )
    }
  }

  implicit object UiAnnotationsJsonFormat extends JsonFormat[UiAnnotations] {
    final val STICKY_NOTES = "stickyNotes"

    override def read(value: JsValue)(implicit readContext: ReadContext): UiAnnotations = {
      val stickyNotesJson = arrayValue(value, STICKY_NOTES)
      val stickyNotes = stickyNotesJson.value.map(value => fromJson[StickyNote](value)).toIndexedSeq
      UiAnnotations(stickyNotes)
    }

    override def write(value: UiAnnotations)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        STICKY_NOTES -> JsArray(value.stickyNotes.map(toJson[StickyNote]))
      )
    }
  }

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

  /**
    * PathInput
    */
  implicit object PathInputJsonFormat extends JsonFormat[PathInput] {
    final val PATH = "path"

    override def read(value: JsValue)(implicit readContext: ReadContext): PathInput = {
      val id = stringValue(value, ID)
      val pathStr = stringValue(value, PATH)
      PathInput(id, silkPath(id, pathStr))
    }

    override def write(value: PathInput)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      JsObject(
        Seq(
          TYPE -> JsString(PATH_INPUT),
          ID -> JsString(value.id.toString),
          PATH -> JsString(value.path.serialize()(writeContext.prefixes))
        )
      )
    }
  }

  /**
    * Input Port Input
    */
  implicit object InputPortInputJsonFormat extends JsonFormat[InputPortInput] {
    final val PORT_ID = "portId"

    override def read(value: JsValue)(implicit readContext: ReadContext): InputPortInput = {
      InputPortInput(
        id = Identifier(stringValue(value, ID)),
        portId = Identifier(stringValue(value, PORT_ID))
      )
    }

    override def write(value: InputPortInput)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      JsObject(
        Seq(
          TYPE -> JsString(INPUT_PORT_INPUT),
          ID -> JsString(value.id.toString),
          PORT_ID -> JsString(value.portId.toString)
        )
      )
    }
  }

  /**
    * Transform Input
    */
  implicit object TransformInputJsonFormat extends JsonFormat[TransformInput] {
    final val INPUTS = "inputs"
    final val FUNCTION = "function"

    override def read(value: JsValue)(implicit readContext: ReadContext): TransformInput = {
      val id = stringValue(value, ID)
      val inputs = mustBeJsArray(mustBeDefined(value, INPUTS)) { jsArray =>
        jsArray.value.map(fromJson[Input](_)(InputJsonSerializer.InputJsonFormat, readContext))
      }
      try {
        val transformerPluginId = stringValue(value, FUNCTION)
        val transformer = Transformer(PluginBackwardCompatibility.transformerIdMapping.getOrElse(transformerPluginId, transformerPluginId), ParameterValuesJsonFormat.read(value))
        TransformInput(id, transformer, inputs.toIndexedSeq)
      } catch {
        case ex: Exception => throw new ValidationException(ex.getMessage, id, "Transformation")
      }
    }

    override def write(value: TransformInput)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      JsObject(
        Seq(
          TYPE -> JsString(TRANSFORM_INPUT),
          ID -> JsString(value.id),
          FUNCTION -> JsString(value.transformer.pluginSpec.id),
          INPUTS -> JsArray(value.inputs.map(toJson[Input])),
        )
      ) ++ ParameterValuesJsonFormat.write(value.transformer.parameters)
    }
  }

  /**
    * Rule block binding
    */
  implicit object RuleBlockBindingJsonFormat extends JsonFormat[RuleBlockBinding] {
    final val PORT_ID = "portId"
    final val INPUT = "input"

    override def read(value: JsValue)(implicit readContext: ReadContext): RuleBlockBinding = {
      RuleBlockBinding(
        portId = Identifier(stringValue(value, PORT_ID)),
        input = fromJson[Input](mustBeDefined(value, INPUT))
      )
    }

    override def write(value: RuleBlockBinding)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        PORT_ID -> value.portId.toString,
        INPUT -> toJson(value.input)
      )
    }
  }

  /**
    * Rule block Input
    */
  implicit object RuleBlockInputJsonFormat extends JsonFormat[RuleBlockInput] {
    final val RULE_BLOCK_ID = "ruleBlockId"
    final val BINDINGS = "bindings"

    override def read(value: JsValue)(implicit readContext: ReadContext): RuleBlockInput = {
      RuleBlockInput(
        id = Identifier(stringValue(value, ID)),
        ruleBlockId = Identifier(stringValue(value, RULE_BLOCK_ID)),
        bindings = arrayValueOption(value, BINDINGS)
          .map(_.value.map(fromJson[RuleBlockBinding]).toIndexedSeq)
          .getOrElse(IndexedSeq.empty[RuleBlockBinding])
      )
    }

    override def write(value: RuleBlockInput)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        TYPE -> JsString(RULE_BLOCK_INPUT),
        ID -> value.id.toString,
        RULE_BLOCK_ID -> value.ruleBlockId.toString,
        BINDINGS -> JsArray(value.bindings.map(toJson[RuleBlockBinding]))
      )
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

  /**
    * Value Type
    */
  implicit object ValueTypeJsonFormat extends JsonFormat[ValueType] {
    final val LANG = "lang"
    final val NODE_TYPE = "nodeType"

    override def read(value: JsValue)(implicit readContext: ReadContext): ValueType = {
      fromDto(parseDto[ValueTypeDto](value, "value type"))
    }

    override def write(value: ValueType)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(value))
    }

    def fromDto(dto: ValueTypeDto)(implicit readContext: ReadContext): ValueType = {
      dto match {
        case ValueTypeDto(ValueType.CUSTOM_VALUE_TYPE_ID, Some(uri), _) =>
          CustomValueType(Uri.parse(uri, readContext.prefixes).uri)
        case ValueTypeDto(ValueType.LANGUAGE_VALUE_TYPE_ID, _, Some(lang)) =>
          LanguageValueType(lang)
        case ValueTypeDto(nodeType, _, _) =>
          ValueType.valueTypeById(nodeType).getOrElse(throw new ValidationException(s"Value type '$nodeType' lacks its attribute."))
      }
    }

    def toDto(value: ValueType)(implicit writeContext: WriteContext[JsValue]): ValueTypeDto = {
      value match {
        case CustomValueType(typeUri) =>
          ValueTypeDto(value.id, uri = Some(writeContext.prefixes.shorten(typeUri)), lang = None)
        case LanguageValueType(lang) =>
          ValueTypeDto(value.id, uri = None, lang = Some(lang))
        case _ =>
          ValueTypeDto(value.id, uri = None, lang = None)
      }
    }
  }

  /**
    * Mapping Target JSON format
    */
  implicit object MappingTargetJsonFormat extends JsonFormat[MappingTarget] {
    final val VALUE_TYPE = "valueType"
    final val IS_BACKWARD_PROPERTY = "isBackwardProperty"
    final val IS_ATTRIBUTE = "isAttribute"

    override def read(value: JsValue)(implicit readContext: ReadContext): MappingTarget = {
      fromDto(parseDto[MappingTargetDto](value, "mapping target"))
    }

    override def write(value: MappingTarget)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(value))
    }

    /** An omitted value type falls back to the default: URI for object and root rules. */
    def fromDto(dto: MappingTargetDto, defaultValueType: ValueType = ValueType.STRING)(implicit readContext: ReadContext): MappingTarget = {
      val valueType = dto.valueType.map(ValueTypeJsonFormat.fromDto).getOrElse(defaultValueType)
      MappingTarget(Uri.parse(dto.uri, readContext.prefixes), valueType, dto.isBackwardProperty, dto.isAttribute)
    }

    def toDto(value: MappingTarget)(implicit writeContext: WriteContext[JsValue]): MappingTargetDto = {
      MappingTargetDto(
        uri = value.propertyUri.serialize(writeContext.prefixes),
        valueType = Some(ValueTypeJsonFormat.toDto(value.valueType)),
        isBackwardProperty = value.isBackwardProperty,
        isAttribute = value.isAttribute
      )
    }
  }

  /**
    * Mapping Rules
    */
  implicit object MappingRulesJsonFormat extends JsonFormat[MappingRules] {
    final val URI_RULE: String = "uriRule"
    final val TYPE_RULES: String = "typeRules"
    final val PROPERTY_RULES: String = "propertyRules"

    override def read(value: JsValue)(implicit readContext: ReadContext): MappingRules = {
      fromDto(parseDto[MappingRulesDto](value, "mapping rules"))
    }

    override def write(value: MappingRules)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(value))
    }

    def fromDto(dto: MappingRulesDto)(implicit readContext: ReadContext): MappingRules = {
      val uriRule = dto.uriRule.map(UriMappingJsonFormat.fromDto)
      val typeRules = dto.typeRules.map(TypeMappingJsonFormat.fromDto)
      val propertyRules = dto.propertyRules.map(TransformRuleJsonFormat.fromDto)
      MappingRules.fromSeq(uriRule.toSeq ++ typeRules ++ propertyRules)
    }

    def toDto(value: MappingRules)(implicit writeContext: WriteContext[JsValue]): MappingRulesDto = {
      MappingRulesDto(
        uriRule = value.uriRule.map(UriMappingJsonFormat.toDto),
        typeRules = value.typeRules.map(TypeMappingJsonFormat.toDto),
        propertyRules = value.propertyRules.map(TransformRuleJsonFormat.toDto)
      )
    }
  }

  /**
    * Root Mapping
    */
  implicit object RootMappingRuleJsonFormat extends JsonFormat[RootMappingRule] {
    final val RULES_PROPERTY: String = "rules"

    override def read(value: JsValue)(implicit readContext: ReadContext): RootMappingRule = {
      fromDto(parseDto[RootRuleDto](value, "mapping rule"))
    }

    override def write(value: RootMappingRule)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(value))
    }

    def fromDto(dto: RootRuleDto)(implicit readContext: ReadContext): RootMappingRule = {
      val mappingRules = MappingRulesJsonFormat.fromDto(dto.rules)
      val id = identifier(dto.id, RootMappingRule.defaultId)
      val mappingTarget = dto.mappingTarget.map(MappingTargetJsonFormat.fromDto(_, ValueType.URI))
        .getOrElse(RootMappingRule.defaultMappingTarget)
      RootMappingRule(id = id, rules = mappingRules, mappingTarget = mappingTarget, metaData = metaData(dto))
    }

    def toDto(value: RootMappingRule)(implicit writeContext: WriteContext[JsValue]): RootRuleDto = {
      RootRuleDto(
        id = Some(value.id),
        rules = MappingRulesJsonFormat.toDto(value.rules),
        mappingTarget = Some(MappingTargetJsonFormat.toDto(value.mappingTarget)),
        metadata = metaDataDto(value)
      )
    }
  }

  /**
    * Type Mapping
    */
  implicit object TypeMappingJsonFormat extends JsonFormat[TypeMapping] {
    final val TYPE_PROPERTY: String = "typeUri"

    override def read(value: JsValue)(implicit readContext: ReadContext): TypeMapping = {
      fromDto(parseDto[TypeRuleDto](value, "mapping rule"))
    }

    override def write(value: TypeMapping)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(value))
    }

    def fromDto(dto: TypeRuleDto)(implicit readContext: ReadContext): TypeMapping = {
      val typeUri = Uri.parse(dto.typeUri, readContext.prefixes)
      val id = identifier(dto.id, typeUri.localName.getOrElse("type"))
      TypeMapping(id, typeUri, metaData(dto))
    }

    def toDto(value: TypeMapping)(implicit writeContext: WriteContext[JsValue]): TypeRuleDto = {
      TypeRuleDto(Some(value.id), value.typeUri.serialize(writeContext.prefixes), metaDataDto(value))
    }
  }

  /**
    * Pattern URI Mapping
    */
  implicit object PatternUriMappingJsonFormat extends JsonFormat[PatternUriMapping] {
    final val PATTERN_PROPERTY: String = "pattern"

    override def read(value: JsValue)(implicit readContext: ReadContext): PatternUriMapping = {
      fromDto(parseDto[PatternUriRuleDto](value, "mapping rule"))
    }

    override def write(value: PatternUriMapping)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(value))
    }

    def fromDto(dto: PatternUriRuleDto)(implicit readContext: ReadContext): PatternUriMapping = {
      implicit val prefixes: Prefixes = readContext.prefixes
      val id = identifier(dto.id, "uri")
      val pattern = dto.pattern.trim
      if(readContext.validationEnabled) {
        UriPatternParser.parseIntoSegments(pattern, allowIncompletePattern = false).validateAndThrow()
      }
      PatternUriMapping(id, pattern, metaData(dto), readContext.prefixes)
    }

    def toDto(value: PatternUriMapping): PatternUriRuleDto = {
      PatternUriRuleDto(Some(value.id), value.pattern, metaDataDto(value))
    }
  }

  implicit object NodePositionJsonFormat extends JsonFormat[NodePosition] {

    override def read(value: JsValue)(implicit readContext: ReadContext): NodePosition = {
      value match {
        case node: JsObject =>
          NodePosition(
            x = numberValue(node , "x").toInt,
            y = numberValue(node, "y").toInt,
            width = numberValueOption(node, "width").map(_.toInt),
            height = numberValueOption(node, "height").map(_.toInt)
          )
        case JsArray(IndexedSeq(JsNumber(x), JsNumber(y)))  =>
          NodePosition(x.toInt, y.toInt)
        case _ =>
          throw JsonParseException("Invalid node position (must either be an array with two integers or an object): " + value)
      }
    }

    override def write(value: NodePosition)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        "x" -> value.x,
        "y" -> value.y,
        "width" -> value.width,
        "height" -> value.height
      )
    }
  }

  /** Rule layout */
  implicit object RuleLayoutJsonFormat extends JsonFormat[RuleLayout] {
    final val NODE_POSITIONS = "nodePositions"

    override def read(value: JsValue)(implicit readContext: ReadContext): RuleLayout = {
      val nodePositions = objectValue(value, NODE_POSITIONS).value.view.mapValues(NodePositionJsonFormat.read).toMap
      RuleLayout(nodePositions)
    }

    override def write(value: RuleLayout)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        NODE_POSITIONS -> JsObject(value.nodePositions.view.mapValues(NodePositionJsonFormat.write).toSeq)
      )
    }
  }

  /**
    * Complex URI Mapping
    */
  implicit object ComplexUriMappingJsonFormat extends JsonFormat[ComplexUriMapping] {

    override def read(value: JsValue)(implicit readContext: ReadContext): ComplexUriMapping = {
      fromDto(parseDto[ComplexUriRuleDto](value, "mapping rule"))
    }

    override def write(rule: ComplexUriMapping)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(rule))
    }

    def fromDto(dto: ComplexUriRuleDto)(implicit readContext: ReadContext): ComplexUriMapping = {
      ComplexUriMapping(
        id = identifier(dto.id, "uri"),
        operator = fromJson[Input](dto.operator),
        metaData = metaData(dto),
        layout = dto.layout.map(fromJson[RuleLayout]).getOrElse(RuleLayout()),
        uiAnnotations = dto.uiAnnotations.map(fromJson[UiAnnotations]).getOrElse(UiAnnotations())
      )
    }

    def toDto(rule: ValueTransformRule)(implicit writeContext: WriteContext[JsValue]): ComplexUriRuleDto = {
      ComplexUriRuleDto(
        id = Some(rule.id),
        operator = toJson(rule.operator).as[JsObject],
        metadata = metaDataDto(rule),
        layout = Some(toJson(rule.layout).as[JsObject]),
        uiAnnotations = Some(toJson(rule.uiAnnotations).as[JsObject])
      )
    }
  }

  /**
    * URI Mapping.
    * Delegates serialization to the corresponding actual sub type.
    */
  implicit object UriMappingJsonFormat extends JsonFormat[UriMapping] {

    override def read(value: JsValue)(implicit readContext: ReadContext): UriMapping = {
      fromDto(parseDto[UriRuleDto](value, "mapping rule"))
    }

    override def write(value: UriMapping)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(value))
    }

    def fromDto(dto: UriRuleDto)(implicit readContext: ReadContext): UriMapping = {
      dto match {
        case pattern: PatternUriRuleDto => PatternUriMappingJsonFormat.fromDto(pattern)
        case complex: ComplexUriRuleDto => ComplexUriMappingJsonFormat.fromDto(complex)
      }
    }

    def toDto(value: UriMapping)(implicit writeContext: WriteContext[JsValue]): UriRuleDto = {
      value match {
        case pattern: PatternUriMapping => PatternUriMappingJsonFormat.toDto(pattern)
        case complex: ComplexUriMapping => ComplexUriMappingJsonFormat.toDto(complex)
      }
    }
  }

  /**
    * Direct Mapping
    */
  implicit object DirectMappingJsonFormat extends JsonFormat[DirectMapping] {
    final val SOURCE_PATH_PROPERTY: String = "sourcePath"
    final val MAPPING_TARGET_PROPERTY: String = "mappingTarget"
    /** The id of the path operator, present only when it differs from the rule id. */
    final val INPUT_ID_PROPERTY: String = "inputId"

    override def read(value: JsValue)(implicit readContext: ReadContext): DirectMapping = {
      fromDto(parseDto[DirectRuleDto](value, "mapping rule"))
    }

    override def write(value: DirectMapping)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(value))
    }

    def fromDto(dto: DirectRuleDto)(implicit readContext: ReadContext): DirectMapping = {
      val mappingTarget = MappingTargetJsonFormat.fromDto(dto.mappingTarget)
      val id = identifier(dto.id, mappingTarget.propertyUri.localName.getOrElse("ValueMapping"))
      val sourcePath = silkPath(id, dto.sourcePath)
      // As in TransformRule.simplify: an input id equal to the rule id is the default and is not kept
      val inputId = dto.inputId.map(Identifier(_)).filter(_ != id)
      DirectMapping(id, sourcePath, mappingTarget, metaData(dto), inputId)
    }

    def toDto(value: DirectMapping)(implicit writeContext: WriteContext[JsValue]): DirectRuleDto = {
      DirectRuleDto(
        id = Some(value.id),
        sourcePath = value.sourcePath.serialize()(writeContext.prefixes),
        mappingTarget = MappingTargetJsonFormat.toDto(value.mappingTarget),
        metadata = metaDataDto(value),
        inputId = value.inputId.map(_.toString)
      )
    }
  }

  /**
    * Object Mapping
    */
  implicit object ObjectMappingJsonFormat extends JsonFormat[ObjectMapping] {
    final val SOURCE_PATH: String = "sourcePath"
    final val MAPPING_TARGET: String = "mappingTarget"
    final val RULES: String = "rules"

    override def read(value: JsValue)(implicit readContext: ReadContext): ObjectMapping = {
      fromDto(parseDto[ObjectRuleDto](value, "mapping rule"))
    }

    override def write(value: ObjectMapping)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(value))
    }

    def fromDto(dto: ObjectRuleDto)(implicit readContext: ReadContext): ObjectMapping = {
      val children = MappingRulesJsonFormat.fromDto(dto.rules)
      val mappingTarget = dto.mappingTarget.map(MappingTargetJsonFormat.fromDto(_, ValueType.URI))
      val id = identifier(dto.id, mappingTarget.flatMap(_.propertyUri.localName).getOrElse("ObjectMapping"))
      val sourcePath = silkPath(id, dto.sourcePath)
      ObjectMapping(id, sourcePath, mappingTarget, children, metaData(dto), readContext.prefixes)
    }

    def toDto(value: ObjectMapping)(implicit writeContext: WriteContext[JsValue]): ObjectRuleDto = {
      ObjectRuleDto(
        id = Some(value.id),
        sourcePath = value.sourcePath.serialize()(writeContext.prefixes),
        mappingTarget = value.target.map(MappingTargetJsonFormat.toDto),
        rules = MappingRulesJsonFormat.toDto(value.rules),
        metadata = metaDataDto(value)
      )
    }
  }

  /**
    * Transform Rule JSON Format
    */
  implicit object TransformRuleJsonFormat extends JsonFormat[TransformRule] {

    override def read(jsValue: JsValue)(implicit readContext: ReadContext): TransformRule = {
      fromDto(parseDto[TransformRuleDto](jsValue, "mapping rule"))
    }

    override def write(rule: TransformRule)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(rule))
    }

    def fromDto(dto: TransformRuleDto)(implicit readContext: ReadContext): TransformRule = {
      dto match {
        case root: RootRuleDto => RootMappingRuleJsonFormat.fromDto(root)
        case obj: ObjectRuleDto => ObjectMappingJsonFormat.fromDto(obj)
        case direct: DirectRuleDto => DirectMappingJsonFormat.fromDto(direct)
        // Becomes a direct or a type rule if it is as simple as one
        case complex: ComplexRuleDto => TransformRule.simplify(ComplexMappingJsonFormat.fromDto(complex))(readContext.prefixes)
        case typeRule: TypeRuleDto => TypeMappingJsonFormat.fromDto(typeRule)
        case uriRule: UriRuleDto => UriMappingJsonFormat.fromDto(uriRule)
      }
    }

    def toDto(rule: TransformRule)(implicit writeContext: WriteContext[JsValue]): TransformRuleDto = {
      rule match {
        case root: RootMappingRule => RootMappingRuleJsonFormat.toDto(root)
        case obj: ObjectMapping => ObjectMappingJsonFormat.toDto(obj)
        case direct: DirectMapping => DirectMappingJsonFormat.toDto(direct)
        case typeRule: TypeMapping => TypeMappingJsonFormat.toDto(typeRule)
        case uriRule: UriMapping => UriMappingJsonFormat.toDto(uriRule)
        case valueRule: ValueTransformRule => ComplexMappingJsonFormat.toDto(valueRule)
      }
    }
  }

  implicit object ComplexMappingJsonFormat extends JsonFormat[ComplexMapping] {

    override def read(jsValue: JsValue)(implicit readContext: ReadContext): ComplexMapping = {
      fromDto(parseDto[ComplexRuleDto](jsValue, "mapping rule"))
    }

    override def write(complexMapping: ComplexMapping)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.toJson(toDto(complexMapping))
    }

    def fromDto(dto: ComplexRuleDto)(implicit readContext: ReadContext): ComplexMapping = {
      val mappingTarget = MappingTargetJsonFormat.fromDto(dto.mappingTarget)
      val id = identifier(dto.id, mappingTarget.propertyUri.localName.getOrElse("ValueMapping"))
      ComplexMapping(
        id = id,
        operator = fromJson[Input](dto.operator),
        target = Some(mappingTarget),
        metaData = metaData(dto),
        layout = dto.layout.map(fromJson[RuleLayout]).getOrElse(RuleLayout()),
        uiAnnotations = dto.uiAnnotations.map(fromJson[UiAnnotations]).getOrElse(UiAnnotations())
      )
    }

    /** A value rule in its complex form. Without a target it is a URI rule and written as 'complexUri'. */
    def toDto(rule: ValueTransformRule)(implicit writeContext: WriteContext[JsValue]): TransformRuleDto = {
      rule.target match {
        case Some(target) =>
          ComplexRuleDto(
            id = Some(rule.id),
            operator = toJson(rule.operator).as[JsObject],
            sourcePaths = Some(rule.sourcePaths.map(_.toUntypedPath.serialize()(writeContext.prefixes))),
            metadata = metaDataDto(rule),
            layout = Some(toJson(rule.layout).as[JsObject]),
            uiAnnotations = Some(toJson(rule.uiAnnotations).as[JsObject]),
            mappingTarget = MappingTargetJsonFormat.toDto(target)
          )
        case None =>
          ComplexUriMappingJsonFormat.toDto(rule)
      }
    }
  }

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

  implicit object ComparisonJsonFormat extends JsonFormat[Comparison] {
    final val WEIGHT = "weight"
    final val THRESHOLD = "threshold"
    final val INDEXING = "indexing"
    final val METRIC = "metric"
    final val SOURCEINPUT = "sourceInput"
    final val TARGETINPUT = "targetInput"
    final val COMPARISON_TYPE = "Comparison"

    override def typeNames: Set[String] = Set(COMPARISON_TYPE)

    override def read(value: JsValue)(implicit readContext: ReadContext): Comparison = {
      val metricPluginId = stringValue(value, METRIC)
      val metric = DistanceMeasure(PluginBackwardCompatibility.distanceMeasureIdMapping.getOrElse(metricPluginId, metricPluginId), ParameterValuesJsonFormat.read(value))

      Comparison(
        id = identifier(value, "comparison"),
        weight = numberValue(value, WEIGHT).intValue,
        threshold = numberValueOption(value, THRESHOLD).map(_.doubleValue).getOrElse(0.0),
        indexing = booleanValue(value, INDEXING),
        metric = metric,
        inputs =
          DPair(
            fromJson[Input](mustBeDefined(value, SOURCEINPUT)),
            fromJson[Input](mustBeDefined(value, TARGETINPUT))
          )
      )
    }

    override def write(value: Comparison)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        ID -> value.id.toString,
        TYPE -> COMPARISON_TYPE,
        WEIGHT -> value.weight,
        THRESHOLD -> value.threshold,
        INDEXING -> value.indexing,
        METRIC -> value.metric.pluginSpec.id.toString,
        SOURCEINPUT -> toJson(value.inputs.source),
        TARGETINPUT -> toJson(value.inputs.target)
      ) ++ ParameterValuesJsonFormat.write(value.metric.parameters)
    }
  }

  implicit object AggregationJsonFormat extends JsonFormat[Aggregation] {
    final val REQUIRED = "required"
    final val WEIGHT = "weight"
    final val AGGREGATOR = "aggregator"
    final val OPERATORS = "inputs"
    final val AGGREGATION_TYPE = "Aggregation"

    override def typeNames: Set[String] = Set(AGGREGATION_TYPE)

    override def read(value: JsValue)(implicit readContext: ReadContext): Aggregation = {
      val aggregator = Aggregator(stringValue(value, AGGREGATOR), ParameterValuesJsonFormat.read(value))
      val inputs = mustBeJsArray(mustBeDefined(value, OPERATORS)) { jsArray =>
        jsArray.value.map(fromJson[SimilarityOperator](_)(SimilarityOperatorJsonFormat, readContext))
      }

      Aggregation(
        id = identifier(value, "aggregation"),
        weight = numberValue(value, WEIGHT).intValue,
        aggregator = aggregator,
        operators = inputs.toIndexedSeq
      )
    }

    override def write(value: Aggregation)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        ID -> value.id.toString,
        TYPE -> AGGREGATION_TYPE,
        WEIGHT -> value.weight,
        AGGREGATOR -> value.aggregator.pluginSpec.id.toString,
        OPERATORS -> value.operators.map(toJson(_))
      ) ++ ParameterValuesJsonFormat.write(value.aggregator.parameters)
    }
  }

  implicit object SimilarityOperatorJsonFormat extends JsonFormat[SimilarityOperator] {

    override def read(value: JsValue)(implicit readContext: ReadContext): SimilarityOperator = {
      stringValue(value, TYPE) match {
        case ComparisonJsonFormat.COMPARISON_TYPE =>
          ComparisonJsonFormat.read(value)
        case AggregationJsonFormat.AGGREGATION_TYPE =>
          AggregationJsonFormat.read(value)
        case typeName =>
          throw JsonParseException(s"Invalid type name $typeName")
      }
    }

    override def write(value: SimilarityOperator)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      value match {
        case comparison: Comparison => toJson(comparison)
        case aggregation: Aggregation => toJson(aggregation)
      }
    }
  }

  implicit object LinkFilterJsonFormat extends JsonFormat[LinkFilter] {
    final val LIMIT = "limit"
    final val THRESHOLD = "threshold"
    final val UNAMBIGUOUS = "unambiguous"

    override def read(value: JsValue)(implicit readContext: ReadContext): LinkFilter = {
      LinkFilter(
        limit = numberValueOption(value, LIMIT).map(_.intValue),
        unambiguous = booleanValueOption(value, UNAMBIGUOUS)
      )
    }

    override def write(value: LinkFilter)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        LIMIT -> value.limit.map(JsNumber(_)),
        UNAMBIGUOUS -> value.unambiguous.map(JsBoolean)
      )
    }
  }


  implicit object LinkageRuleJsonFormat extends JsonFormat[LinkageRule] {
    final val OPERATOR = "operator"
    final val FILTER = "filter"
    final val LINKTYPE = "linkType"
    final val INVERSELINKTYPE = "inverseLinkType"
    final val EXCLUDE_SELF_REFERENCES = "excludeSelfReferences"
    final val UI_ANNOTATIONS = "uiAnnotations"

    override def read(value: JsValue)(implicit readContext: ReadContext): LinkageRule = {
      LinkageRule(
        operator = optionalValue(value, OPERATOR).map(fromJson[SimilarityOperator]),
        filter = fromJson[LinkFilter](mustBeDefined(value, FILTER)),
        linkType = fromJson[Uri](mustBeDefined(value, LINKTYPE)),
        inverseLinkType = optionalValue(value, INVERSELINKTYPE).map(fromJson[Uri](_)),
        excludeSelfReferences = booleanValueOption(value, EXCLUDE_SELF_REFERENCES).getOrElse(false),
        layout = optionalValue(value, LAYOUT).map(fromJson[RuleLayout]).getOrElse(RuleLayout()),
        uiAnnotations = optionalValue(value, UI_ANNOTATIONS).map(fromJson[UiAnnotations]).getOrElse(UiAnnotations())
      )
    }

    override def write(value: LinkageRule)(implicit writeContext: WriteContext[JsValue]): JsObject = {
      Json.obj(
        OPERATOR -> value.operator.map(toJson(_)),
        FILTER -> toJson(value.filter),
        LINKTYPE -> toJson(value.linkType),
        INVERSELINKTYPE -> toJsonOpt(value.inverseLinkType),
        EXCLUDE_SELF_REFERENCES -> value.excludeSelfReferences,
        LAYOUT -> toJson(value.layout),
        UI_ANNOTATIONS -> toJson(value.uiAnnotations)
      )
    }
  }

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

  implicit object RuleBlockPortJsonFormat extends JsonFormat[RuleBlockPort] {
    final val LABEL = "label"
    final val DESCRIPTION = "description"
    final val DISPLAY_ORDER = "displayOrder"
    final val DEPRECATED = "deprecated"

    override def read(value: JsValue)(implicit readContext: ReadContext): RuleBlockPort = {
      val portId = stringValueOption(value, ID).map(Identifier.apply).getOrElse(Operator.generateId)
      val label = stringValueOption(value, LABEL).filter(_.nonEmpty)
      val displayOrder = numberValueOption(value, DISPLAY_ORDER).map(_.intValue)
      val missing = Seq(LABEL -> label, DISPLAY_ORDER -> displayOrder).collect { case (field, None) => s"'$field'" }
      if(missing.nonEmpty) {
        val fields = if(missing.size > 1) "fields" else "field"
        throw new TaskValidationException(s"Rule block port '$portId' is missing required $fields ${missing.mkString(", ")} in JSON.")
      }
      RuleBlockPort(
        id = portId,
        label = label.get,
        description = stringValueOption(value, DESCRIPTION).getOrElse(""),
        displayOrder = displayOrder.get,
        deprecated = booleanValueOption(value, DEPRECATED).getOrElse(false)
      )
    }

    override def write(value: RuleBlockPort)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        ID -> value.id.toString,
        LABEL -> value.label,
        DESCRIPTION -> value.description,
        DISPLAY_ORDER -> value.displayOrder,
        DEPRECATED -> value.deprecated
      )
    }
  }

  implicit object RuleBlockInputExampleJsonFormat extends JsonFormat[RuleBlockInputExample] {
    final val LABEL = "label"
    final val INPUTS = "inputs"

    override def read(value: JsValue)(implicit readContext: ReadContext): RuleBlockInputExample = {
      val inputs = optionalValue(value, INPUTS)
        .map(objectValue => mustBeJsObject(objectValue) { jsObject =>
          jsObject.fields.map { case (portId, jsValues) =>
            Identifier(portId) -> mustBeJsArray(jsValues)(_.value.map(_.as[String]).toSeq)
          }.toMap
        })
        .getOrElse(Map.empty[Identifier, Seq[String]])
      RuleBlockInputExample(
        id = stringValueOption(value, ID).map(Identifier.apply).getOrElse(Operator.generateId),
        label = stringValueOption(value, LABEL).filter(_.nonEmpty),
        inputs = inputs
      )
    }

    override def write(value: RuleBlockInputExample)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        ID -> value.id.toString,
        INPUTS -> JsObject(value.inputs.toSeq.sortBy(_._1.toString).map { case (portId, values) =>
          portId.toString -> JsArray(values.map(JsString))
        })
      ) ++ value.label.filter(_.nonEmpty).map(label => Json.obj(LABEL -> label)).getOrElse(Json.obj())
    }
  }

  implicit object RuleBlockContentJsonFormat extends JsonFormat[RuleBlockModel] {
    final val PORTS = "ports"
    final val INPUT_EXAMPLES = "inputExamples"
    final val OPERATOR_TREE = "operatorTree"

    override def read(value: JsValue)(implicit readContext: ReadContext): RuleBlockModel = {
      RuleBlockModel(
        ports = arrayValueOption(value, PORTS)
          .map(array => readAllPorts(array.value.toIndexedSeq))
          .getOrElse(IndexedSeq.empty[RuleBlockPort]),
        inputExamples = arrayValueOption(value, INPUT_EXAMPLES)
          .map(_.value.map(fromJson[RuleBlockInputExample]).toIndexedSeq)
          .getOrElse(IndexedSeq.empty[RuleBlockInputExample]),
        operator = optionalValue(value, OPERATOR_TREE).map(fromJson[Input]),
        layout = optionalValue(value, LAYOUT).map(fromJson[RuleLayout]).getOrElse(RuleLayout()),
        uiAnnotations = optionalValue(value, UI_ANNOTATIONS).map(fromJson[UiAnnotations]).getOrElse(UiAnnotations())
      )
    }

    /** Reads every port, reporting the problems of all of them at once instead of one per round trip.
      * Only validation failures are aggregated; any other failure (a parse error, a crash) keeps its type. */
    private def readAllPorts(ports: IndexedSeq[JsValue])(implicit readContext: ReadContext): IndexedSeq[RuleBlockPort] = {
      val results = ports.map(port => Try(fromJson[RuleBlockPort](port)))
      results.collectFirst {
        case Failure(ex) if !ex.isInstanceOf[TaskValidationException] && !ex.isInstanceOf[ValidationException] => ex
      }.foreach(ex => throw ex)
      val errors = results.collect { case Failure(ex) => Option(ex.getMessage).filter(_.nonEmpty).getOrElse(ex.toString) }
      if(errors.nonEmpty) {
        throw new TaskValidationException(errors.mkString(" "))
      }
      results.map(_.get)
    }

    override def write(value: RuleBlockModel)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        PORTS -> JsArray(value.ports.map(toJson[RuleBlockPort])),
        INPUT_EXAMPLES -> JsArray(value.inputExamples.map(toJson[RuleBlockInputExample])),
        OPERATOR_TREE -> toJsonOpt(value.operator),
        LAYOUT -> toJson(value.layout),
        UI_ANNOTATIONS -> toJson(value.uiAnnotations)
      )
    }
  }

  implicit object RuleBlockInspectionSnapshotJsonFormat extends WriteOnlyJsonFormat[RuleBlockInspectionSnapshot] {
    final val PORTS = "ports"
    final val OPERATOR_TREE = "operatorTree"

    override def write(value: RuleBlockInspectionSnapshot)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        PORTS -> JsArray(value.ports.map(toJson[RuleBlockPort])),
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

  /**
    * Reads meta data.
    *
    * @param json The json to read the meta data from.
    * @param identifier If no label is provided in the json, use this identifier to generate a label.
    */
  private def metaData(json: JsValue)(implicit readContext: ReadContext): MetaData = {
    optionalValue(json, METADATA) match {
      case Some(metaDataJson) =>
        fromJson[MetaData](metaDataJson)
      case None =>
        MetaData.empty
    }
  }

  private def metaData(dto: TransformRuleDto): MetaData = dto.metadata.map(_.toMetaData).getOrElse(MetaData.empty)

  private def metaDataDto(rule: TransformRule): Option[MetaDataPlain] = Some(MetaDataPlain.fromMetaData(rule.metaData))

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

object InputJsonSerializer {
  final val PATH_INPUT: String ="pathInput"
  final val TRANSFORM_INPUT: String = "transformInput"
  final val INPUT_PORT_INPUT: String = "inputPortInput"
  final val RULE_BLOCK_INPUT: String = "ruleBlockInput"

  implicit object InputJsonFormat extends JsonFormat[Input] {

    override def read(value: JsValue)(implicit readContext: ReadContext): Input = {
      mustBeJsObject(value) { jsObject =>
        jsObject.value.get(TYPE) match {
          case Some(typ: JsString) =>
            typ.value match {
              case PATH_INPUT =>
                fromJson[PathInput](jsObject)
              case TRANSFORM_INPUT =>
                fromJson[TransformInput](jsObject)
              case INPUT_PORT_INPUT =>
                fromJson[InputPortInput](jsObject)
              case RULE_BLOCK_INPUT =>
                fromJson[RuleBlockInput](jsObject)
              case unknown =>
                throw JsonParseException(s"Unknown input type '$unknown'. Expected one of: " +
                  s"$PATH_INPUT, $TRANSFORM_INPUT, $INPUT_PORT_INPUT, $RULE_BLOCK_INPUT.")
            }
          case _ =>
            throw JsonParseException("Input JSON object has no 'type' attribute! Instead found: " + jsObject.value.keys.mkString(", "))
        }
      }
    }

    override def write(value: Input)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      value match {
        case path: PathInput => toJson(path)
        case transform: TransformInput => toJson(transform)
        case inputPort: InputPortInput => toJson(inputPort)
        case ruleBlock: RuleBlockInput => toJson(ruleBlock)
      }
    }
  }

  implicit object CachedEntitySchemataJsonFormat extends WriteOnlyJsonFormat[CachedEntitySchemata] {

    override def write(value: CachedEntitySchemata)(implicit writeContext: WriteContext[JsValue]): JsValue = {
      Json.obj(
        "configured" -> EntitySchemaJsonFormat.write(value.configuredSchema),
        "untyped" -> value.untypedSchema.map(EntitySchemaJsonFormat.write)
      )
    }
  }
}
