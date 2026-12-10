package org.silkframework.serialization.json

import io.swagger.v3.oas.annotations.media.Schema.RequiredMode
import io.swagger.v3.oas.annotations.media.{ArraySchema, DiscriminatorMapping, Schema}
import org.silkframework.rule.input._
import org.silkframework.runtime.plugin.PluginRegistry
import org.silkframework.runtime.serialization.{ReadContext, WriteContext}
import org.silkframework.runtime.validation.ValidationException
import org.silkframework.serialization.json.InputJsonSerializer._
import org.silkframework.serialization.json.JsonHelpers.{failAt, silkPath, strictReads, typedReads, typedWrites}
import org.silkframework.serialization.json.JsonSerializers._
import org.silkframework.serialization.json.PluginSerializers.ParameterValuesJsonFormat
import org.silkframework.util.Identifier
import play.api.libs.functional.syntax._
import play.api.libs.json._

/**
  * Canonical JSON format of the operator tree of a rule.
  * The case classes define the structure, their companions convert from and to the operators.
  * Registered as JSON format by [[InputJsonSerializer.InputJsonFormat]].
  */
@Schema(
  description = "A node of an operator tree. The 'type' attribute selects the operator type.",
  discriminatorProperty = "type",
  discriminatorMapping = Array(
    new DiscriminatorMapping(value = "pathInput", schema = classOf[PathInputDto]),
    new DiscriminatorMapping(value = "transformInput", schema = classOf[TransformInputDto]),
    new DiscriminatorMapping(value = "inputPortInput", schema = classOf[InputPortInputDto]),
    new DiscriminatorMapping(value = "ruleBlockInput", schema = classOf[RuleBlockInputDto])
  ),
  oneOf = Array(classOf[PathInputDto], classOf[TransformInputDto], classOf[InputPortInputDto], classOf[RuleBlockInputDto])
)
sealed trait InputDto {
  def id: String
}

object InputDto extends JsonCompanion[Input, InputDto] {

  private val inputTypes = Seq(PATH_INPUT, TRANSFORM_INPUT, INPUT_PORT_INPUT, RULE_BLOCK_INPUT)

  lazy val reads: Reads[InputDto] = (__ \ TYPE).read[String].flatMap[InputDto] {
    case PATH_INPUT => PathInputDto.reads.widen
    case TRANSFORM_INPUT => TransformInputDto.reads.widen
    case INPUT_PORT_INPUT => InputPortInputDto.reads.widen
    case RULE_BLOCK_INPUT => RuleBlockInputDto.reads.widen
    case unknown => failAt(TYPE, s"unknown operator type '$unknown'. Expected one of: ${inputTypes.mkString(", ")}")
  }

  lazy val writes: OWrites[InputDto] = OWrites {
    case input: PathInputDto => PathInputDto.writes.writes(input)
    case input: TransformInputDto => TransformInputDto.writes.writes(input)
    case input: InputPortInputDto => InputPortInputDto.writes.writes(input)
    case input: RuleBlockInputDto => RuleBlockInputDto.writes.writes(input)
  }

  override protected def jsonName: String = "operator"

  override implicit lazy val jsonFormat: OFormat[InputDto] = OFormat(reads, writes)

  override def read(dto: InputDto)(implicit readContext: ReadContext): Input = {
    dto match {
      case path: PathInputDto => PathInputDto.read(path)
      case transform: TransformInputDto => TransformInputDto.read(transform)
      case inputPort: InputPortInputDto => InputPortInputDto.read(inputPort)
      case ruleBlock: RuleBlockInputDto => RuleBlockInputDto.read(ruleBlock)
    }
  }

  override def write(value: Input)(implicit writeContext: WriteContext[JsValue]): InputDto = {
    value match {
      case path: PathInput => PathInputDto.write(path)
      case transform: TransformInput => TransformInputDto.write(transform)
      case inputPort: InputPortInput => InputPortInputDto.write(inputPort)
      case ruleBlock: RuleBlockInput => RuleBlockInputDto.write(ruleBlock)
    }
  }
}

@Schema(description = "Reads the values of a path. Type 'pathInput'.")
case class PathInputDto(@Schema(description = "The operator identifier. Unique within the rule.", requiredMode = RequiredMode.REQUIRED)
                        id: String,
                        @Schema(description = "The path. Empty for the entity itself.", requiredMode = RequiredMode.REQUIRED, example = "address/city")
                        path: String) extends InputDto

object PathInputDto {
  final val PATH = "path"

  implicit lazy val reads: Reads[PathInputDto] = typedReads(PATH_INPUT)((
    (__ \ ID).read[String] and
    (__ \ PATH).read[String]
  )(PathInputDto.apply _))

  implicit lazy val writes: OWrites[PathInputDto] = typedWrites(PATH_INPUT)(Json.writes[PathInputDto])

  def read(dto: PathInputDto)(implicit readContext: ReadContext): PathInput = {
    PathInput(dto.id, silkPath(dto.id, dto.path))
  }

  def write(value: PathInput)(implicit writeContext: WriteContext[JsValue]): PathInputDto = {
    PathInputDto(value.id, value.path.serialize()(writeContext.prefixes))
  }
}

@Schema(description = "Transforms the values of its inputs with a transformer plugin. Type 'transformInput'.")
case class TransformInputDto(@Schema(description = "The operator identifier. Unique within the rule.", requiredMode = RequiredMode.REQUIRED)
                             id: String,
                             @Schema(description = "The identifier of the transformer plugin.", requiredMode = RequiredMode.REQUIRED, example = "lowerCase")
                             function: String,
                             @ArraySchema(schema = new Schema(description = "The operators whose values are transformed.",
                               requiredMode = RequiredMode.REQUIRED, implementation = classOf[InputDto]))
                             inputs: Seq[InputDto],
                             @Schema(description = "The parameters of the transformer. The available keys are defined by the plugin.",
                               requiredMode = RequiredMode.REQUIRED, `type` = "object")
                             parameters: JsObject,
                             @Schema(description = "Template expressions for the parameters. A templated parameter appears in both objects: " +
                               "evaluated under 'parameters' and as expression under 'templates'.",
                               requiredMode = RequiredMode.NOT_REQUIRED, `type` = "object")
                             templates: Option[JsObject]) extends InputDto

object TransformInputDto {
  final val FUNCTION = "function"
  final val INPUTS = "inputs"

  implicit lazy val reads: Reads[TransformInputDto] = typedReads(TRANSFORM_INPUT)((
    (__ \ ID).read[String] and
    (__ \ FUNCTION).read[String] and
    (__ \ INPUTS).lazyRead(Reads.seq(InputDto.reads)) and
    (__ \ PARAMETERS).read[JsObject] and
    (__ \ TEMPLATES).readNullable[JsObject]
  )(TransformInputDto.apply _))

  implicit lazy val writes: OWrites[TransformInputDto] = typedWrites(TRANSFORM_INPUT)(Json.writes[TransformInputDto])

  /** A failing transformer is reported with the operator id. A parameter that the transformer does not have is rejected. */
  def read(dto: TransformInputDto)(implicit readContext: ReadContext): TransformInput = {
    val inputs = dto.inputs.map(InputDto.read).toIndexedSeq
    try {
      val parameters = ParameterValuesJsonFormat.read(dto.parameters, dto.templates)
      val transformer = PluginRegistry.create[Transformer](dto.function, parameters, ignoreNonExistingParameters = false)
      TransformInput(dto.id, transformer, inputs)
    } catch {
      case ex: Exception => throw new ValidationException(ex.getMessage, dto.id, "Transformation")
    }
  }

  def write(value: TransformInput)(implicit writeContext: WriteContext[JsValue]): TransformInputDto = {
    val parameters = ParameterValuesJsonFormat.write(value.transformer.parameters)
    TransformInputDto(
      id = value.id,
      function = value.transformer.pluginSpec.id,
      inputs = value.inputs.map(InputDto.write),
      parameters = (parameters \ PARAMETERS).as[JsObject],
      templates = (parameters \ TEMPLATES).asOpt[JsObject]
    )
  }
}

@Schema(description = "Reads the values that are bound to a port of the rule block. Only valid in a rule block. Type 'inputPortInput'.")
case class InputPortInputDto(@Schema(description = "The operator identifier. Unique within the rule.", requiredMode = RequiredMode.REQUIRED)
                             id: String,
                             @Schema(description = "The identifier of the rule block port.", requiredMode = RequiredMode.REQUIRED)
                             portId: String) extends InputDto

object InputPortInputDto {
  final val PORT_ID = "portId"

  implicit lazy val reads: Reads[InputPortInputDto] = typedReads(INPUT_PORT_INPUT)((
    (__ \ ID).read[String] and
    (__ \ PORT_ID).read[String]
  )(InputPortInputDto.apply _))

  implicit lazy val writes: OWrites[InputPortInputDto] = typedWrites(INPUT_PORT_INPUT)(Json.writes[InputPortInputDto])

  def read(dto: InputPortInputDto): InputPortInput = {
    InputPortInput(id = Identifier(dto.id), portId = Identifier(dto.portId))
  }

  def write(value: InputPortInput): InputPortInputDto = {
    InputPortInputDto(value.id, value.portId)
  }
}

@Schema(description = "Uses a rule block task. Type 'ruleBlockInput'.")
case class RuleBlockInputDto(@Schema(description = "The operator identifier. Unique within the rule.", requiredMode = RequiredMode.REQUIRED)
                             id: String,
                             @Schema(description = "The identifier of the rule block task.", requiredMode = RequiredMode.REQUIRED)
                             ruleBlockId: String,
                             @ArraySchema(schema = new Schema(description = "The operators that feed the ports of the rule block.",
                               requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[RuleBlockBindingDto]))
                             bindings: Seq[RuleBlockBindingDto]) extends InputDto

object RuleBlockInputDto {
  final val RULE_BLOCK_ID = "ruleBlockId"
  final val BINDINGS = "bindings"

  implicit lazy val reads: Reads[RuleBlockInputDto] = typedReads(RULE_BLOCK_INPUT)((
    (__ \ ID).read[String] and
    (__ \ RULE_BLOCK_ID).read[String] and
    (__ \ BINDINGS).lazyReadNullable(Reads.seq(RuleBlockBindingDto.reads)).map(_.getOrElse(Seq.empty))
  )(RuleBlockInputDto.apply _))

  implicit lazy val writes: OWrites[RuleBlockInputDto] = typedWrites(RULE_BLOCK_INPUT)(Json.writes[RuleBlockInputDto])

  def read(dto: RuleBlockInputDto)(implicit readContext: ReadContext): RuleBlockInput = {
    RuleBlockInput(
      id = Identifier(dto.id),
      ruleBlockId = Identifier(dto.ruleBlockId),
      bindings = dto.bindings.map(RuleBlockBindingDto.read).toIndexedSeq
    )
  }

  def write(value: RuleBlockInput)(implicit writeContext: WriteContext[JsValue]): RuleBlockInputDto = {
    RuleBlockInputDto(value.id, value.ruleBlockId, value.bindings.map(RuleBlockBindingDto.write))
  }
}

@Schema(description = "Feeds a port of a rule block.")
case class RuleBlockBindingDto(@Schema(description = "The identifier of the rule block port.", requiredMode = RequiredMode.REQUIRED)
                               portId: String,
                               @Schema(description = "The operator tree that provides the values. Neither an input port nor another rule block.",
                                 requiredMode = RequiredMode.REQUIRED)
                               input: InputDto)

object RuleBlockBindingDto {
  final val PORT_ID = "portId"
  final val INPUT = "input"

  implicit lazy val reads: Reads[RuleBlockBindingDto] = strictReads((
    (__ \ PORT_ID).read[String] and
    (__ \ INPUT).lazyRead(InputDto.reads)
  )(RuleBlockBindingDto.apply _))

  implicit lazy val writes: OWrites[RuleBlockBindingDto] = Json.writes[RuleBlockBindingDto]

  def read(dto: RuleBlockBindingDto)(implicit readContext: ReadContext): RuleBlockBinding = {
    RuleBlockBinding(portId = Identifier(dto.portId), input = InputDto.read(dto.input))
  }

  def write(value: RuleBlockBinding)(implicit writeContext: WriteContext[JsValue]): RuleBlockBindingDto = {
    RuleBlockBindingDto(value.portId, InputDto.write(value.input))
  }
}
