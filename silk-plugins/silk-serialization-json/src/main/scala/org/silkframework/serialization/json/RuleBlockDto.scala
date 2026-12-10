package org.silkframework.serialization.json

import io.swagger.v3.oas.annotations.media.Schema.RequiredMode
import io.swagger.v3.oas.annotations.media.{ArraySchema, Schema}
import org.silkframework.rule.{Operator, RuleBlockInputExample, RuleBlockModel, RuleBlockPort, RuleLayout}
import org.silkframework.runtime.serialization.{ReadContext, WriteContext}
import org.silkframework.serialization.json.JsonHelpers.strictReads
import org.silkframework.serialization.json.JsonSerializers.{ID, LAYOUT, UI_ANNOTATIONS}
import org.silkframework.util.Identifier
import org.silkframework.workspace.annotation.UiAnnotations
import play.api.libs.functional.syntax._
import play.api.libs.json._

import scala.collection.immutable.TreeMap

/**
  * Canonical JSON format of the model of a rule block.
  * Registered as JSON format by [[JsonSerializers.RuleBlockContentJsonFormat]].
  */
@Schema(description = "The model of a rule block: its ports, input examples, operator tree, layout and annotations.")
case class RuleBlockModelDto(@ArraySchema(schema = new Schema(description = "The input ports of the rule block.",
                               requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[RuleBlockPortDto]))
                             ports: Seq[RuleBlockPortDto],
                             @ArraySchema(schema = new Schema(description = "Example values for the ports.",
                               requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[RuleBlockInputExampleDto]))
                             inputExamples: Seq[RuleBlockInputExampleDto],
                             @Schema(description = "The operator tree. Reads its values from the ports, a path input is not valid here.",
                               requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[InputDto])
                             operatorTree: Option[InputDto],
                             @Schema(description = "The positions of the operators in the rule editor.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[RuleLayoutDto])
                             layout: Option[RuleLayoutDto],
                             @Schema(description = "Annotations of the rule editor, such as sticky notes.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[UiAnnotationsDto])
                             uiAnnotations: Option[UiAnnotationsDto])

object RuleBlockModelDto extends JsonCompanion[RuleBlockModel, RuleBlockModelDto] {
  final val PORTS = "ports"
  final val INPUT_EXAMPLES = "inputExamples"
  final val OPERATOR_TREE = "operatorTree"

  override protected def jsonName: String = "rule block model"

  private val reads: Reads[RuleBlockModelDto] = strictReads((
    (__ \ PORTS).readNullable[Seq[RuleBlockPortDto]].map(_.getOrElse(Seq.empty)) and
    (__ \ INPUT_EXAMPLES).readNullable[Seq[RuleBlockInputExampleDto]].map(_.getOrElse(Seq.empty)) and
    (__ \ OPERATOR_TREE).readNullable[InputDto] and
    (__ \ LAYOUT).readNullable[RuleLayoutDto] and
    (__ \ UI_ANNOTATIONS).readNullable[UiAnnotationsDto]
  )(RuleBlockModelDto.apply _))

  override implicit lazy val jsonFormat: OFormat[RuleBlockModelDto] = OFormat(reads, Json.writes[RuleBlockModelDto])

  override def read(dto: RuleBlockModelDto)(implicit readContext: ReadContext): RuleBlockModel = {
    RuleBlockModel(
      ports = dto.ports.map(RuleBlockPortDto.read).toIndexedSeq,
      inputExamples = dto.inputExamples.map(RuleBlockInputExampleDto.read).toIndexedSeq,
      operator = dto.operatorTree.map(InputDto.read),
      layout = dto.layout.map(RuleLayoutDto.read).getOrElse(RuleLayout()),
      uiAnnotations = dto.uiAnnotations.map(UiAnnotationsDto.read).getOrElse(UiAnnotations())
    )
  }

  override def write(value: RuleBlockModel)(implicit writeContext: WriteContext[JsValue]): RuleBlockModelDto = {
    RuleBlockModelDto(
      ports = value.ports.map(RuleBlockPortDto.write),
      inputExamples = value.inputExamples.map(RuleBlockInputExampleDto.write),
      operatorTree = value.operator.map(InputDto.write),
      layout = Some(RuleLayoutDto.write(value.layout)),
      uiAnnotations = Some(UiAnnotationsDto.write(value.uiAnnotations))
    )
  }
}

@Schema(description = "An input port of a rule block.")
case class RuleBlockPortDto(@Schema(description = "The port identifier. Generated if omitted.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                            id: Option[String],
                            @Schema(description = "The label of the port. Not empty.", requiredMode = RequiredMode.REQUIRED)
                            label: String,
                            @Schema(description = "Empty if omitted.", requiredMode = RequiredMode.NOT_REQUIRED)
                            description: String,
                            @Schema(description = "The position of the port among the ports of the rule block. Unique within the rule block.",
                              requiredMode = RequiredMode.REQUIRED)
                            displayOrder: Int,
                            @Schema(description = "A deprecated port is kept for the rules that use it. False if omitted.", requiredMode = RequiredMode.NOT_REQUIRED)
                            deprecated: Boolean)

object RuleBlockPortDto {
  final val LABEL = "label"
  final val DESCRIPTION = "description"
  final val DISPLAY_ORDER = "displayOrder"
  final val DEPRECATED = "deprecated"

  private val nonEmptyString: Reads[String] = Reads.StringReads.filter(JsonValidationError("must not be empty"))(_.nonEmpty)

  implicit lazy val reads: Reads[RuleBlockPortDto] = strictReads((
    (__ \ ID).readNullable[String] and
    (__ \ LABEL).read[String](nonEmptyString) and
    (__ \ DESCRIPTION).readNullable[String].map(_.getOrElse("")) and
    (__ \ DISPLAY_ORDER).read[Int] and
    (__ \ DEPRECATED).readNullable[Boolean].map(_.getOrElse(false))
  )(RuleBlockPortDto.apply _))

  implicit lazy val writes: OWrites[RuleBlockPortDto] = Json.writes[RuleBlockPortDto]

  def read(dto: RuleBlockPortDto): RuleBlockPort = {
    RuleBlockPort(
      id = dto.id.map(Identifier(_)).getOrElse(Operator.generateId),
      label = dto.label,
      description = dto.description,
      displayOrder = dto.displayOrder,
      deprecated = dto.deprecated
    )
  }

  def write(value: RuleBlockPort): RuleBlockPortDto = {
    RuleBlockPortDto(Some(value.id), value.label, value.description, value.displayOrder, value.deprecated)
  }
}

@Schema(description = "Example values for the ports of a rule block.")
case class RuleBlockInputExampleDto(@Schema(description = "The example identifier. Generated if omitted.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                                    id: Option[String],
                                    @Schema(requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                                    label: Option[String],
                                    @Schema(description = "The values of each port, by port id.", requiredMode = RequiredMode.NOT_REQUIRED,
                                      example = """{"firstInput": ["value 1", "value 2"]}""")
                                    inputs: Map[String, Seq[String]])

object RuleBlockInputExampleDto {
  final val LABEL = "label"
  final val INPUTS = "inputs"

  implicit lazy val reads: Reads[RuleBlockInputExampleDto] = strictReads((
    (__ \ ID).readNullable[String] and
    (__ \ LABEL).readNullable[String] and
    (__ \ INPUTS).readNullable[Map[String, Seq[String]]].map(_.getOrElse(Map.empty))
  )(RuleBlockInputExampleDto.apply _))

  implicit lazy val writes: OWrites[RuleBlockInputExampleDto] = Json.writes[RuleBlockInputExampleDto]

  def read(dto: RuleBlockInputExampleDto): RuleBlockInputExample = {
    RuleBlockInputExample(
      id = dto.id.map(Identifier(_)).getOrElse(Operator.generateId),
      label = dto.label.filter(_.nonEmpty),
      inputs = dto.inputs.map { case (portId, values) => Identifier(portId) -> values }
    )
  }

  /** The ports are written in the order of their ids. */
  def write(value: RuleBlockInputExample): RuleBlockInputExampleDto = {
    RuleBlockInputExampleDto(
      id = Some(value.id),
      label = value.label.filter(_.nonEmpty),
      inputs = TreeMap.from(value.inputs.map { case (portId, values) => portId.toString -> values })
    )
  }
}
