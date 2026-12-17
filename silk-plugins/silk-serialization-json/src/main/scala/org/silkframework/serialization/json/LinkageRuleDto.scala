package org.silkframework.serialization.json

import io.swagger.v3.oas.annotations.media.Schema.RequiredMode
import io.swagger.v3.oas.annotations.media.{ArraySchema, DiscriminatorMapping, Schema}
import org.silkframework.rule.similarity._
import org.silkframework.rule.{LinkFilter, LinkageRule, RuleLayout}
import org.silkframework.runtime.plugin.{PluginBackwardCompatibility, PluginRegistry}
import org.silkframework.runtime.serialization.{ReadContext, WriteContext}
import org.silkframework.runtime.validation.ValidationException
import org.silkframework.serialization.json.JsonHelpers.{failAt, identifier, strictReads, typedReads, typedWrites}
import org.silkframework.serialization.json.JsonSerializers._
import org.silkframework.serialization.json.PluginSerializers.ParameterValuesJsonFormat
import org.silkframework.util.{DPair, Uri}
import org.silkframework.workspace.annotation.UiAnnotations
import play.api.libs.functional.syntax._
import play.api.libs.json._

/**
  * Canonical JSON format of a linkage rule.
  * The case classes define the structure, their companions convert from and to the rule.
  * Registered as JSON formats in [[JsonSerializers]].
  */
@Schema(description = "A linkage rule: decides for a pair of entities whether a link is generated.")
case class LinkageRuleDto(@Schema(description = "The tree of comparisons and aggregations. A rule without it generates no links.",
                            requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[SimilarityOperatorDto])
                          operator: Option[SimilarityOperatorDto],
                          @Schema(description = "Filters the generated links.", requiredMode = RequiredMode.REQUIRED)
                          filter: LinkFilterDto,
                          @Schema(description = "The property of the generated links. Either a full URI or a prefixed name.", requiredMode = RequiredMode.REQUIRED,
                            example = "http://www.w3.org/2002/07/owl#sameAs")
                          linkType: String,
                          @Schema(description = "The property of an additional link from the target entity to the source entity.",
                            requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                          inverseLinkType: Option[String],
                          @Schema(description = "If true, an entity is not linked to itself. False if omitted.", requiredMode = RequiredMode.NOT_REQUIRED)
                          excludeSelfReferences: Boolean,
                          @Schema(description = "The positions of the operators in the rule editor.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[RuleLayoutDto])
                          layout: Option[RuleLayoutDto],
                          @Schema(description = "Annotations of the rule editor, such as sticky notes.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[UiAnnotationsDto])
                          uiAnnotations: Option[UiAnnotationsDto])

object LinkageRuleDto extends JsonCompanion[LinkageRule, LinkageRuleDto] {
  final val FILTER = "filter"
  final val LINK_TYPE = "linkType"
  final val INVERSE_LINK_TYPE = "inverseLinkType"
  final val EXCLUDE_SELF_REFERENCES = "excludeSelfReferences"

  override protected def jsonName: String = "linkage rule"

  private val reads: Reads[LinkageRuleDto] = strictReads((
    (__ \ OPERATOR).readNullable[SimilarityOperatorDto] and
    (__ \ FILTER).read[LinkFilterDto] and
    (__ \ LINK_TYPE).read[String] and
    (__ \ INVERSE_LINK_TYPE).readNullable[String] and
    (__ \ EXCLUDE_SELF_REFERENCES).readNullable[Boolean].map(_.getOrElse(false)) and
    (__ \ LAYOUT).readNullable[RuleLayoutDto] and
    (__ \ UI_ANNOTATIONS).readNullable[UiAnnotationsDto]
  )(LinkageRuleDto.apply _))

  override implicit lazy val jsonFormat: OFormat[LinkageRuleDto] = OFormat(reads, Json.writes[LinkageRuleDto])

  override def read(dto: LinkageRuleDto)(implicit readContext: ReadContext): LinkageRule = {
    LinkageRule(
      operator = dto.operator.map(SimilarityOperatorDto.read),
      filter = LinkFilter(dto.filter.limit, dto.filter.unambiguous),
      linkType = Uri.parse(dto.linkType, readContext.prefixes),
      inverseLinkType = dto.inverseLinkType.map(Uri.parse(_, readContext.prefixes)),
      excludeSelfReferences = dto.excludeSelfReferences,
      layout = dto.layout.map(RuleLayoutDto.read).getOrElse(RuleLayout()),
      uiAnnotations = dto.uiAnnotations.map(UiAnnotationsDto.read).getOrElse(UiAnnotations())
    )
  }

  override def write(value: LinkageRule)(implicit writeContext: WriteContext[JsValue]): LinkageRuleDto = {
    LinkageRuleDto(
      operator = value.operator.map(SimilarityOperatorDto.write),
      filter = LinkFilterDto(value.filter.limit, value.filter.unambiguous),
      linkType = writeContext.prefixes.shorten(value.linkType.uri),
      inverseLinkType = value.inverseLinkType.map(uri => writeContext.prefixes.shorten(uri.uri)),
      excludeSelfReferences = value.excludeSelfReferences,
      layout = Some(RuleLayoutDto.write(value.layout)),
      uiAnnotations = Some(UiAnnotationsDto.write(value.uiAnnotations))
    )
  }
}

@Schema(description = "Filters the generated links.")
case class LinkFilterDto(@Schema(description = "The number of links that are kept for each source entity, the best ones. Unlimited if omitted.",
                           requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[Int])
                         limit: Option[Int],
                         @Schema(description = "If true, only links are kept whose target entity is linked from one source entity.",
                           requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[Boolean])
                         unambiguous: Option[Boolean])

object LinkFilterDto {
  final val LIMIT = "limit"
  final val UNAMBIGUOUS = "unambiguous"

  implicit lazy val reads: Reads[LinkFilterDto] = strictReads((
    (__ \ LIMIT).readNullable[Int] and
    (__ \ UNAMBIGUOUS).readNullable[Boolean]
  )(LinkFilterDto.apply _))

  implicit lazy val writes: OWrites[LinkFilterDto] = Json.writes[LinkFilterDto]
}

@Schema(
  description = "A node of the operator tree of a linkage rule. The 'type' attribute selects the operator type.",
  discriminatorProperty = "type",
  discriminatorMapping = Array(
    new DiscriminatorMapping(value = "Comparison", schema = classOf[ComparisonDto]),
    new DiscriminatorMapping(value = "Aggregation", schema = classOf[AggregationDto])
  ),
  oneOf = Array(classOf[ComparisonDto], classOf[AggregationDto])
)
sealed trait SimilarityOperatorDto

object SimilarityOperatorDto extends JsonCompanion[SimilarityOperator, SimilarityOperatorDto] {
  final val COMPARISON = "Comparison"
  final val AGGREGATION = "Aggregation"
  final val WEIGHT = "weight"

  lazy val reads: Reads[SimilarityOperatorDto] = (__ \ TYPE).read[String].flatMap[SimilarityOperatorDto] {
    case COMPARISON => ComparisonDto.reads.widen
    case AGGREGATION => AggregationDto.reads.widen
    case unknown => failAt(TYPE, s"unknown operator type '$unknown'. Expected one of: $COMPARISON, $AGGREGATION")
  }

  lazy val writes: OWrites[SimilarityOperatorDto] = OWrites {
    case comparison: ComparisonDto => ComparisonDto.writes.writes(comparison)
    case aggregation: AggregationDto => AggregationDto.writes.writes(aggregation)
  }

  override protected def jsonName: String = "linkage rule operator"

  override implicit lazy val jsonFormat: OFormat[SimilarityOperatorDto] = OFormat(reads, writes)

  override def read(dto: SimilarityOperatorDto)(implicit readContext: ReadContext): SimilarityOperator = {
    dto match {
      case comparison: ComparisonDto => ComparisonDto.read(comparison)
      case aggregation: AggregationDto => AggregationDto.read(aggregation)
    }
  }

  override def write(value: SimilarityOperator)(implicit writeContext: WriteContext[JsValue]): SimilarityOperatorDto = {
    value match {
      case comparison: Comparison => ComparisonDto.write(comparison)
      case aggregation: Aggregation => AggregationDto.write(aggregation)
    }
  }
}

@Schema(description = "Compares the values of two operator trees with a distance measure plugin. Type 'Comparison'.")
case class ComparisonDto(@Schema(description = "The operator identifier. Unique within the rule. Generated if omitted.",
                           requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                         id: Option[String],
                         @Schema(description = "The weight in a weighted aggregation. Greater than 0.", requiredMode = RequiredMode.REQUIRED, example = "1")
                         weight: Int,
                         @Schema(description = "The maximum distance of two values that match. 0.0 if omitted.", requiredMode = RequiredMode.NOT_REQUIRED, example = "0.0")
                         threshold: Double,
                         @Schema(description = "If true, the values are indexed, so that not every pair of entities is compared.", requiredMode = RequiredMode.REQUIRED)
                         indexing: Boolean,
                         @Schema(description = "The identifier of the distance measure plugin.", requiredMode = RequiredMode.REQUIRED, example = "levenshteinDistance")
                         metric: String,
                         @Schema(description = "The operator tree that reads the values of the source entity.", requiredMode = RequiredMode.REQUIRED)
                         sourceInput: InputDto,
                         @Schema(description = "The operator tree that reads the values of the target entity.", requiredMode = RequiredMode.REQUIRED)
                         targetInput: InputDto,
                         @Schema(description = "The parameters of the distance measure. The available keys are defined by the plugin.",
                           requiredMode = RequiredMode.REQUIRED, `type` = "object")
                         parameters: JsObject,
                         @Schema(description = "Template expressions for the parameters. A templated parameter appears in both objects: " +
                           "evaluated under 'parameters' and as expression under 'templates'.",
                           requiredMode = RequiredMode.NOT_REQUIRED, `type` = "object")
                         templates: Option[JsObject]) extends SimilarityOperatorDto

object ComparisonDto {
  final val THRESHOLD = "threshold"
  final val INDEXING = "indexing"
  final val METRIC = "metric"
  final val SOURCE_INPUT = "sourceInput"
  final val TARGET_INPUT = "targetInput"

  implicit lazy val reads: Reads[ComparisonDto] = typedReads(SimilarityOperatorDto.COMPARISON)((
    (__ \ ID).readNullable[String] and
    (__ \ SimilarityOperatorDto.WEIGHT).read[Int] and
    (__ \ THRESHOLD).readNullable[Double].map(_.getOrElse(0.0)) and
    (__ \ INDEXING).read[Boolean] and
    (__ \ METRIC).read[String] and
    (__ \ SOURCE_INPUT).read[InputDto] and
    (__ \ TARGET_INPUT).read[InputDto] and
    (__ \ PARAMETERS).read[JsObject] and
    (__ \ TEMPLATES).readNullable[JsObject]
  )(ComparisonDto.apply _))

  implicit lazy val writes: OWrites[ComparisonDto] = typedWrites(SimilarityOperatorDto.COMPARISON)(Json.writes[ComparisonDto])

  /** A failing distance measure is reported with the operator id. A parameter that it does not have is rejected. */
  def read(dto: ComparisonDto)(implicit readContext: ReadContext): Comparison = {
    val id = identifier(dto.id, "comparison")
    val metric =
      try {
        val pluginId = PluginBackwardCompatibility.distanceMeasureIdMapping.getOrElse(dto.metric, dto.metric)
        val parameters = ParameterValuesJsonFormat.read(dto.parameters, dto.templates)
        PluginRegistry.create[DistanceMeasure](pluginId, parameters, ignoreNonExistingParameters = false)
      } catch {
        case ex: Exception => throw new ValidationException(ex.getMessage, id, "Comparison")
      }
    Comparison(id, dto.weight, dto.threshold, dto.indexing, metric, DPair(InputDto.read(dto.sourceInput), InputDto.read(dto.targetInput)))
  }

  def write(value: Comparison)(implicit writeContext: WriteContext[JsValue]): ComparisonDto = {
    val parameters = ParameterValuesJsonFormat.write(value.metric.parameters)
    ComparisonDto(
      id = Some(value.id),
      weight = value.weight,
      threshold = value.threshold,
      indexing = value.indexing,
      metric = value.metric.pluginSpec.id,
      sourceInput = InputDto.write(value.inputs.source),
      targetInput = InputDto.write(value.inputs.target),
      parameters = (parameters \ PARAMETERS).as[JsObject],
      templates = (parameters \ TEMPLATES).asOpt[JsObject]
    )
  }
}

@Schema(description = "Combines the scores of its operators with an aggregator plugin. Type 'Aggregation'.")
case class AggregationDto(@Schema(description = "The operator identifier. Unique within the rule. Generated if omitted.",
                            requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                          id: Option[String],
                          @Schema(description = "The weight in a weighted aggregation. Greater than 0.", requiredMode = RequiredMode.REQUIRED, example = "1")
                          weight: Int,
                          @Schema(description = "The identifier of the aggregator plugin.", requiredMode = RequiredMode.REQUIRED, example = "min")
                          aggregator: String,
                          @ArraySchema(schema = new Schema(description = "The comparisons and aggregations whose scores are combined.",
                            requiredMode = RequiredMode.REQUIRED, implementation = classOf[SimilarityOperatorDto]))
                          inputs: Seq[SimilarityOperatorDto],
                          @Schema(description = "The parameters of the aggregator. The available keys are defined by the plugin.",
                            requiredMode = RequiredMode.REQUIRED, `type` = "object")
                          parameters: JsObject,
                          @Schema(description = "Template expressions for the parameters. A templated parameter appears in both objects: " +
                            "evaluated under 'parameters' and as expression under 'templates'.",
                            requiredMode = RequiredMode.NOT_REQUIRED, `type` = "object")
                          templates: Option[JsObject]) extends SimilarityOperatorDto

object AggregationDto {
  final val AGGREGATOR = "aggregator"
  final val INPUTS = "inputs"

  implicit lazy val reads: Reads[AggregationDto] = typedReads(SimilarityOperatorDto.AGGREGATION)((
    (__ \ ID).readNullable[String] and
    (__ \ SimilarityOperatorDto.WEIGHT).read[Int] and
    (__ \ AGGREGATOR).read[String] and
    (__ \ INPUTS).lazyRead(Reads.seq(SimilarityOperatorDto.reads)) and
    (__ \ PARAMETERS).read[JsObject] and
    (__ \ TEMPLATES).readNullable[JsObject]
  )(AggregationDto.apply _))

  implicit lazy val writes: OWrites[AggregationDto] = typedWrites(SimilarityOperatorDto.AGGREGATION)(Json.writes[AggregationDto])

  /** A failing aggregator is reported with the operator id. A parameter that it does not have is rejected. */
  def read(dto: AggregationDto)(implicit readContext: ReadContext): Aggregation = {
    // Read first, so that a generated id does not clash with the id of an input
    val inputs = dto.inputs.map(SimilarityOperatorDto.read)
    val id = identifier(dto.id, "aggregation")
    val aggregator =
      try {
        val parameters = ParameterValuesJsonFormat.read(dto.parameters, dto.templates)
        PluginRegistry.create[Aggregator](dto.aggregator, parameters, ignoreNonExistingParameters = false)
      } catch {
        case ex: Exception => throw new ValidationException(ex.getMessage, id, "Aggregation")
      }
    Aggregation(id, dto.weight, aggregator, inputs)
  }

  def write(value: Aggregation)(implicit writeContext: WriteContext[JsValue]): AggregationDto = {
    val parameters = ParameterValuesJsonFormat.write(value.aggregator.parameters)
    AggregationDto(
      id = Some(value.id),
      weight = value.weight,
      aggregator = value.aggregator.pluginSpec.id,
      inputs = value.operators.map(SimilarityOperatorDto.write),
      parameters = (parameters \ PARAMETERS).as[JsObject],
      templates = (parameters \ TEMPLATES).asOpt[JsObject]
    )
  }
}
