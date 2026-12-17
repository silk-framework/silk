package org.silkframework.serialization.json

import io.swagger.v3.oas.annotations.media.Schema.RequiredMode
import io.swagger.v3.oas.annotations.media.{ArraySchema, Schema}
import org.silkframework.rule.{NodePosition, RuleLayout}
import org.silkframework.runtime.serialization.{ReadContext, WriteContext}
import org.silkframework.workspace.annotation.{StickyNote, UiAnnotations}
import play.api.libs.json._

/**
  * Canonical JSON format of the layout and the annotations of a rule or workflow editor.
  * Registered as JSON formats in [[JsonSerializers]].
  */
@Schema(description = "The positions of the operators in the rule editor.")
case class RuleLayoutDto(@Schema(description = "The position of each operator, by operator id.", requiredMode = RequiredMode.REQUIRED)
                         nodePositions: Map[String, NodePositionDto])

object RuleLayoutDto extends JsonCompanion[RuleLayout, RuleLayoutDto] {

  override protected def jsonName: String = "layout"

  override implicit lazy val jsonFormat: OFormat[RuleLayoutDto] = Json.format[RuleLayoutDto]

  override def read(dto: RuleLayoutDto)(implicit readContext: ReadContext): RuleLayout = {
    RuleLayout(dto.nodePositions.view.mapValues(NodePositionDto.read).toMap)
  }

  override def write(value: RuleLayout)(implicit writeContext: WriteContext[JsValue]): RuleLayoutDto = {
    RuleLayoutDto(value.nodePositions.view.mapValues(NodePositionDto.write).toMap)
  }
}

@Schema(description = "The position and the size of a node. All values are integers.")
case class NodePositionDto(@Schema(requiredMode = RequiredMode.REQUIRED)
                           x: Int,
                           @Schema(requiredMode = RequiredMode.REQUIRED)
                           y: Int,
                           @Schema(description = "The width set by the user. Chosen by the editor if omitted.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[Int])
                           width: Option[Int],
                           @Schema(description = "The height set by the user. Chosen by the editor if omitted.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[Int])
                           height: Option[Int])

object NodePositionDto {

  implicit lazy val jsonFormat: OFormat[NodePositionDto] = Json.format[NodePositionDto]

  def read(dto: NodePositionDto): NodePosition = NodePosition(dto.x, dto.y, dto.width, dto.height)

  def write(value: NodePosition): NodePositionDto = NodePositionDto(value.x, value.y, value.width, value.height)
}

@Schema(description = "Annotations of an editor, such as sticky notes.")
case class UiAnnotationsDto(@ArraySchema(schema = new Schema(implementation = classOf[StickyNoteDto], requiredMode = RequiredMode.REQUIRED))
                            stickyNotes: Seq[StickyNoteDto])

object UiAnnotationsDto extends JsonCompanion[UiAnnotations, UiAnnotationsDto] {

  override protected def jsonName: String = "UI annotations"

  override implicit lazy val jsonFormat: OFormat[UiAnnotationsDto] = Json.format[UiAnnotationsDto]

  override def read(dto: UiAnnotationsDto)(implicit readContext: ReadContext): UiAnnotations = {
    UiAnnotations(dto.stickyNotes.map(StickyNoteDto.read))
  }

  override def write(value: UiAnnotations)(implicit writeContext: WriteContext[JsValue]): UiAnnotationsDto = {
    UiAnnotationsDto(value.stickyNotes.map(StickyNoteDto.write))
  }
}

@Schema(description = "A note that is shown in an editor.")
case class StickyNoteDto(@Schema(requiredMode = RequiredMode.REQUIRED)
                         id: String,
                         @Schema(description = "The text of the note. May contain Markdown.", requiredMode = RequiredMode.REQUIRED)
                         content: String,
                         @Schema(description = "The colour of the note.", requiredMode = RequiredMode.REQUIRED, example = "#fff")
                         color: String,
                         @Schema(requiredMode = RequiredMode.REQUIRED)
                         position: NodePositionDto)

object StickyNoteDto {

  implicit lazy val jsonFormat: OFormat[StickyNoteDto] = Json.format[StickyNoteDto]

  def read(dto: StickyNoteDto): StickyNote = StickyNote(dto.id, dto.content, dto.color, NodePositionDto.read(dto.position))

  def write(value: StickyNote): StickyNoteDto = {
    StickyNoteDto(value.id, value.content, value.color, NodePositionDto.write(value.position))
  }
}
