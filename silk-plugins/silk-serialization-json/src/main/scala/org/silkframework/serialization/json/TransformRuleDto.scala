package org.silkframework.serialization.json

import io.swagger.v3.oas.annotations.media.Schema.{AccessMode, RequiredMode}
import io.swagger.v3.oas.annotations.media.{ArraySchema, DiscriminatorMapping, Schema}
import org.silkframework.entity.ValueType
import org.silkframework.serialization.json.JsonSerializers.ObjectMappingJsonFormat.MAPPING_TARGET
import org.silkframework.serialization.json.JsonSerializers._
import org.silkframework.serialization.json.MetaDataSerializers.{MetaDataPlain, metaDataFormat}
import play.api.libs.functional.syntax._
import play.api.libs.json._

/**
  * Canonical JSON format of the mapping rules, produced and accepted by [[JsonSerializers.TransformRuleJsonFormat]].
  * The DTOs define the structure. Resolving prefixes, generating ids and reading the operator tree is left to the formats.
  */
@Schema(
  description = "A mapping rule. The 'type' attribute selects the rule type.",
  discriminatorProperty = "type",
  discriminatorMapping = Array(
    new DiscriminatorMapping(value = "root", schema = classOf[RootRuleDto]),
    new DiscriminatorMapping(value = "object", schema = classOf[ObjectRuleDto]),
    new DiscriminatorMapping(value = "direct", schema = classOf[DirectRuleDto]),
    new DiscriminatorMapping(value = "complex", schema = classOf[ComplexRuleDto]),
    new DiscriminatorMapping(value = "type", schema = classOf[TypeRuleDto]),
    new DiscriminatorMapping(value = "uri", schema = classOf[PatternUriRuleDto]),
    new DiscriminatorMapping(value = "complexUri", schema = classOf[ComplexUriRuleDto])
  ),
  oneOf = Array(classOf[RootRuleDto], classOf[ObjectRuleDto], classOf[DirectRuleDto], classOf[ComplexRuleDto],
    classOf[TypeRuleDto], classOf[PatternUriRuleDto], classOf[ComplexUriRuleDto])
)
sealed trait TransformRuleDto {
  /** Always present in responses. Generated if omitted on requests. */
  def id: Option[String]
  def metadata: Option[MetaDataPlain]
}

object TransformRuleDto {

  private[json] final val ROOT = "root"
  private[json] final val OBJECT = "object"
  private[json] final val DIRECT = "direct"
  private[json] final val COMPLEX = "complex"
  private[json] final val TYPE_RULE = "type"
  private[json] final val PATTERN_URI = "uri"
  private[json] final val COMPLEX_URI = "complexUri"

  private val ruleTypes = Seq(ROOT, TYPE_RULE, PATTERN_URI, COMPLEX_URI, DIRECT, OBJECT, COMPLEX)

  implicit lazy val reads: Reads[TransformRuleDto] = (__ \ TYPE).read[String].flatMap[TransformRuleDto] {
    case ROOT => RootRuleDto.reads.widen
    case OBJECT => ObjectRuleDto.reads.widen
    case DIRECT => DirectRuleDto.reads.widen
    case COMPLEX => ComplexRuleDto.reads.widen
    case TYPE_RULE => TypeRuleDto.reads.widen
    case PATTERN_URI => PatternUriRuleDto.reads.widen
    case COMPLEX_URI => ComplexUriRuleDto.reads.widen
    case unknown => failAt(TYPE, s"unknown mapping rule type '$unknown'. Expected one of: ${ruleTypes.mkString(", ")}")
  }

  implicit lazy val writes: OWrites[TransformRuleDto] = OWrites {
    case rule: RootRuleDto => RootRuleDto.writes.writes(rule)
    case rule: ObjectRuleDto => ObjectRuleDto.writes.writes(rule)
    case rule: DirectRuleDto => DirectRuleDto.writes.writes(rule)
    case rule: ComplexRuleDto => ComplexRuleDto.writes.writes(rule)
    case rule: TypeRuleDto => TypeRuleDto.writes.writes(rule)
    case rule: UriRuleDto => UriRuleDto.writes.writes(rule)
  }

  /** Reads of a rule of a fixed type: 'type' may be omitted, but must not name another type. */
  private[json] def ruleReads[T](ruleType: String)(fields: Reads[T]): Reads[T] = {
    val typeCheck = (__ \ TYPE).readNullable[String].flatMap {
      case Some(other) if other != ruleType => failAt[Unit](TYPE, s"must be '$ruleType', but is '$other'")
      case _ => Reads.pure(())
    }
    typeCheck andKeep fields
  }

  /** Writes the 'type' attribute in front of the other attributes. */
  private[json] def ruleWrites[T](ruleType: String)(fields: OWrites[T]): OWrites[T] = {
    OWrites(rule => Json.obj(TYPE -> ruleType) ++ fields.writes(rule))
  }

  private[json] def failAt[T](attribute: String, message: String): Reads[T] = Reads(_ => JsError(__ \ attribute, message))
}

@Schema(description = "The root rule of a mapping. Type 'root'.")
case class RootRuleDto(@Schema(description = "The rule identifier. Defaults to 'root'.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                       id: Option[String],
                       @Schema(description = "The child rules.", requiredMode = RequiredMode.REQUIRED)
                       rules: MappingRulesDto,
                       @Schema(description = "The target of the root entities. Its value type defaults to URI.",
                         requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MappingTargetDto])
                       mappingTarget: Option[MappingTargetDto],
                       @Schema(description = "Label and description.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MetaDataPlain])
                       metadata: Option[MetaDataPlain]) extends TransformRuleDto

object RootRuleDto {
  implicit lazy val reads: Reads[RootRuleDto] = TransformRuleDto.ruleReads(TransformRuleDto.ROOT)((
    (__ \ ID).readNullable[String] and
    (__ \ RootMappingRuleJsonFormat.RULES_PROPERTY).read[MappingRulesDto] and
    (__ \ MAPPING_TARGET).readNullable[MappingTargetDto] and
    (__ \ METADATA).readNullable[MetaDataPlain]
  )(RootRuleDto.apply _))

  implicit lazy val writes: OWrites[RootRuleDto] = TransformRuleDto.ruleWrites(TransformRuleDto.ROOT)(Json.writes[RootRuleDto])
}

@Schema(description = "A rule that maps to a nested entity, which has rules of its own. Type 'object'.")
case class ObjectRuleDto(@Schema(description = "The rule identifier. Generated from the target property if omitted.",
                           requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                         id: Option[String],
                         @Schema(description = "The path from the parent entity to the nested entities. Empty to stay on the parent entity.",
                           requiredMode = RequiredMode.REQUIRED)
                         sourcePath: String,
                         @Schema(description = "The property that connects the parent entity to the nested entity. Its value type defaults to URI. " +
                           "Omitted if the nested rules write to the parent entity.",
                           requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MappingTargetDto])
                         mappingTarget: Option[MappingTargetDto],
                         @Schema(description = "The child rules.", requiredMode = RequiredMode.REQUIRED)
                         rules: MappingRulesDto,
                         @Schema(description = "Label and description.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MetaDataPlain])
                         metadata: Option[MetaDataPlain]) extends TransformRuleDto

object ObjectRuleDto {
  implicit lazy val reads: Reads[ObjectRuleDto] = TransformRuleDto.ruleReads(TransformRuleDto.OBJECT)((
    (__ \ ID).readNullable[String] and
    (__ \ ObjectMappingJsonFormat.SOURCE_PATH).read[String] and
    (__ \ MAPPING_TARGET).readNullable[MappingTargetDto] and
    (__ \ ObjectMappingJsonFormat.RULES).read[MappingRulesDto] and
    (__ \ METADATA).readNullable[MetaDataPlain]
  )(ObjectRuleDto.apply _))

  implicit lazy val writes: OWrites[ObjectRuleDto] = TransformRuleDto.ruleWrites(TransformRuleDto.OBJECT)(Json.writes[ObjectRuleDto])
}

@Schema(description = "A rule that maps one source path to a target property. Type 'direct'.")
case class DirectRuleDto(@Schema(description = "The rule identifier. Generated from the target property if omitted.",
                           requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                         id: Option[String],
                         @Schema(description = "The source path.", requiredMode = RequiredMode.REQUIRED)
                         sourcePath: String,
                         @Schema(description = "The target property.", requiredMode = RequiredMode.REQUIRED)
                         mappingTarget: MappingTargetDto,
                         @Schema(description = "Label and description.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MetaDataPlain])
                         metadata: Option[MetaDataPlain],
                         @Schema(description = "The identifier of the path operator. Only present if it differs from the rule identifier.",
                           requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                         inputId: Option[String]) extends TransformRuleDto

object DirectRuleDto {
  implicit lazy val reads: Reads[DirectRuleDto] = TransformRuleDto.ruleReads(TransformRuleDto.DIRECT)((
    (__ \ ID).readNullable[String] and
    (__ \ DirectMappingJsonFormat.SOURCE_PATH_PROPERTY).read[String] and
    (__ \ DirectMappingJsonFormat.MAPPING_TARGET_PROPERTY).read[MappingTargetDto] and
    (__ \ METADATA).readNullable[MetaDataPlain] and
    (__ \ DirectMappingJsonFormat.INPUT_ID_PROPERTY).readNullable[String]
  )(DirectRuleDto.apply _))

  implicit lazy val writes: OWrites[DirectRuleDto] = TransformRuleDto.ruleWrites(TransformRuleDto.DIRECT)(Json.writes[DirectRuleDto])
}

@Schema(description = "A rule that maps the result of an operator tree to a target property. Type 'complex'.")
case class ComplexRuleDto(@Schema(description = "The rule identifier. Generated from the target property if omitted.",
                            requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                          id: Option[String],
                          @Schema(description = "The operator tree.", requiredMode = RequiredMode.REQUIRED, `type` = "object")
                          operator: JsObject,
                          @ArraySchema(schema = new Schema(description = "The source paths that the operator tree uses. Derived from the operator, ignored on requests.",
                            requiredMode = RequiredMode.NOT_REQUIRED, accessMode = AccessMode.READ_ONLY, implementation = classOf[String]))
                          sourcePaths: Option[Seq[String]],
                          @Schema(description = "Label and description.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MetaDataPlain])
                          metadata: Option[MetaDataPlain],
                          @Schema(description = "The positions of the operators in the rule editor.", requiredMode = RequiredMode.NOT_REQUIRED, `type` = "object")
                          layout: Option[JsObject],
                          @Schema(description = "Annotations of the rule editor, such as sticky notes.", requiredMode = RequiredMode.NOT_REQUIRED, `type` = "object")
                          uiAnnotations: Option[JsObject],
                          @Schema(description = "The target property.", requiredMode = RequiredMode.REQUIRED)
                          mappingTarget: MappingTargetDto) extends TransformRuleDto

object ComplexRuleDto {
  final val SOURCE_PATHS = "sourcePaths"

  // A rule without target used to be read as URI rule
  private val targetReads: Reads[MappingTargetDto] = (__ \ MAPPING_TARGET).readNullable[MappingTargetDto].flatMap {
    case Some(target) => Reads.pure(target)
    case None => TransformRuleDto.failAt(MAPPING_TARGET, "attribute is missing. A property rule needs a target property, " +
      s"a URI rule is written as type '${TransformRuleDto.COMPLEX_URI}'")
  }

  implicit lazy val reads: Reads[ComplexRuleDto] = TransformRuleDto.ruleReads(TransformRuleDto.COMPLEX)((
    (__ \ ID).readNullable[String] and
    (__ \ OPERATOR).read[JsObject] and
    (__ \ METADATA).readNullable[MetaDataPlain] and
    (__ \ LAYOUT).readNullable[JsObject] and
    (__ \ UI_ANNOTATIONS).readNullable[JsObject] and
    targetReads
  )((id, operator, metadata, layout, uiAnnotations, target) => ComplexRuleDto(id, operator, None, metadata, layout, uiAnnotations, target)))

  implicit lazy val writes: OWrites[ComplexRuleDto] = TransformRuleDto.ruleWrites(TransformRuleDto.COMPLEX)(Json.writes[ComplexRuleDto])
}

@Schema(description = "A rule that adds a type to the entity. Type 'type'.")
case class TypeRuleDto(@Schema(description = "The rule identifier. Generated from the type URI if omitted.",
                         requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                       id: Option[String],
                       @Schema(description = "The URI of the type. Either a full URI in angle brackets or a prefixed name.", requiredMode = RequiredMode.REQUIRED)
                       typeUri: String,
                       @Schema(description = "Label and description.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MetaDataPlain])
                       metadata: Option[MetaDataPlain]) extends TransformRuleDto

object TypeRuleDto {
  implicit lazy val reads: Reads[TypeRuleDto] = TransformRuleDto.ruleReads(TransformRuleDto.TYPE_RULE)((
    (__ \ ID).readNullable[String] and
    (__ \ TypeMappingJsonFormat.TYPE_PROPERTY).read[String] and
    (__ \ METADATA).readNullable[MetaDataPlain]
  )(TypeRuleDto.apply _))

  implicit lazy val writes: OWrites[TypeRuleDto] = TransformRuleDto.ruleWrites(TransformRuleDto.TYPE_RULE)(Json.writes[TypeRuleDto])
}

@Schema(
  description = "A rule that generates the URI of the entity.",
  discriminatorProperty = "type",
  discriminatorMapping = Array(
    new DiscriminatorMapping(value = "uri", schema = classOf[PatternUriRuleDto]),
    new DiscriminatorMapping(value = "complexUri", schema = classOf[ComplexUriRuleDto])
  ),
  oneOf = Array(classOf[PatternUriRuleDto], classOf[ComplexUriRuleDto])
)
sealed trait UriRuleDto extends TransformRuleDto

object UriRuleDto {
  implicit lazy val reads: Reads[UriRuleDto] = (__ \ TYPE).read[String].flatMap[UriRuleDto] {
    case TransformRuleDto.PATTERN_URI => PatternUriRuleDto.reads.widen
    case TransformRuleDto.COMPLEX_URI => ComplexUriRuleDto.reads.widen
    case other => TransformRuleDto.failAt(TYPE, s"a URI rule is of type '${TransformRuleDto.PATTERN_URI}' or " +
      s"'${TransformRuleDto.COMPLEX_URI}', but not '$other'")
  }

  implicit lazy val writes: OWrites[UriRuleDto] = OWrites {
    case rule: PatternUriRuleDto => PatternUriRuleDto.writes.writes(rule)
    case rule: ComplexUriRuleDto => ComplexUriRuleDto.writes.writes(rule)
  }
}

@Schema(description = "A rule that generates the URI of the entity from a pattern. Type 'uri'.")
case class PatternUriRuleDto(@Schema(description = "The rule identifier. Defaults to 'uri'.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                             id: Option[String],
                             @Schema(description = "The URI pattern. Source paths are enclosed in curly braces.",
                               requiredMode = RequiredMode.REQUIRED, example = "http://example.org/person/{id}")
                             pattern: String,
                             @Schema(description = "Label and description.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MetaDataPlain])
                             metadata: Option[MetaDataPlain]) extends UriRuleDto

object PatternUriRuleDto {
  implicit lazy val reads: Reads[PatternUriRuleDto] = TransformRuleDto.ruleReads(TransformRuleDto.PATTERN_URI)((
    (__ \ ID).readNullable[String] and
    (__ \ PatternUriMappingJsonFormat.PATTERN_PROPERTY).read[String] and
    (__ \ METADATA).readNullable[MetaDataPlain]
  )(PatternUriRuleDto.apply _))

  implicit lazy val writes: OWrites[PatternUriRuleDto] = TransformRuleDto.ruleWrites(TransformRuleDto.PATTERN_URI)(Json.writes[PatternUriRuleDto])
}

@Schema(description = "A rule that generates the URI of the entity from an operator tree. Type 'complexUri'.")
case class ComplexUriRuleDto(@Schema(description = "The rule identifier. Defaults to 'uri'.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                             id: Option[String],
                             @Schema(description = "The operator tree.", requiredMode = RequiredMode.REQUIRED, `type` = "object")
                             operator: JsObject,
                             @Schema(description = "Label and description.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MetaDataPlain])
                             metadata: Option[MetaDataPlain],
                             @Schema(description = "The positions of the operators in the rule editor.", requiredMode = RequiredMode.NOT_REQUIRED, `type` = "object")
                             layout: Option[JsObject],
                             @Schema(description = "Annotations of the rule editor, such as sticky notes.", requiredMode = RequiredMode.NOT_REQUIRED, `type` = "object")
                             uiAnnotations: Option[JsObject]) extends UriRuleDto

object ComplexUriRuleDto {
  implicit lazy val reads: Reads[ComplexUriRuleDto] = TransformRuleDto.ruleReads(TransformRuleDto.COMPLEX_URI)((
    (__ \ ID).readNullable[String] and
    (__ \ OPERATOR).read[JsObject] and
    (__ \ METADATA).readNullable[MetaDataPlain] and
    (__ \ LAYOUT).readNullable[JsObject] and
    (__ \ UI_ANNOTATIONS).readNullable[JsObject]
  )(ComplexUriRuleDto.apply _))

  implicit lazy val writes: OWrites[ComplexUriRuleDto] = TransformRuleDto.ruleWrites(TransformRuleDto.COMPLEX_URI)(Json.writes[ComplexUriRuleDto])
}

@Schema(description = "The child rules of a root or object rule.")
case class MappingRulesDto(@Schema(description = "The rule that generates the entity URIs. A default URI is generated if omitted.",
                             requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[UriRuleDto])
                           uriRule: Option[UriRuleDto],
                           @ArraySchema(schema = new Schema(description = "The rules that add types to the entity.",
                             requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[TypeRuleDto]))
                           typeRules: Seq[TypeRuleDto],
                           @ArraySchema(schema = new Schema(description = "The rules that map properties: direct, complex and object rules.",
                             requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[TransformRuleDto]))
                           propertyRules: Seq[TransformRuleDto])

object MappingRulesDto {
  // All three parts are optional: an omitted list is empty.
  implicit lazy val reads: Reads[MappingRulesDto] = (
    (__ \ MappingRulesJsonFormat.URI_RULE).readNullable[UriRuleDto] and
    (__ \ MappingRulesJsonFormat.TYPE_RULES).readWithDefault(Seq.empty[TypeRuleDto]) and
    (__ \ MappingRulesJsonFormat.PROPERTY_RULES).lazyReadNullable(Reads.seq(TransformRuleDto.reads)).map(_.getOrElse(Seq.empty))
  )(MappingRulesDto.apply _)

  implicit lazy val writes: OWrites[MappingRulesDto] = Json.writes[MappingRulesDto]
}

@Schema(description = "The target of a mapping rule.")
case class MappingTargetDto(@Schema(description = "The target property. Either a full URI in angle brackets or a prefixed name.",
                              requiredMode = RequiredMode.REQUIRED, example = "rdfs:label")
                            uri: String,
                            @Schema(description = "The type of the generated values. Defaults to string, for root and object rules to URI.",
                              requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[ValueTypeDto])
                            valueType: Option[ValueTypeDto],
                            @Schema(description = "If true, the property points from the value to the entity.", requiredMode = RequiredMode.NOT_REQUIRED, defaultValue = "false")
                            isBackwardProperty: Boolean,
                            @Schema(description = "If true, the value is written as an attribute. Only used by datasets that know attributes, such as XML.",
                              requiredMode = RequiredMode.NOT_REQUIRED, defaultValue = "false")
                            isAttribute: Boolean)

object MappingTargetDto {
  implicit val reads: Reads[MappingTargetDto] = (
    (__ \ URI).read[String] and
    (__ \ MappingTargetJsonFormat.VALUE_TYPE).readNullable[ValueTypeDto] and
    (__ \ MappingTargetJsonFormat.IS_BACKWARD_PROPERTY).readWithDefault(false) and
    (__ \ MappingTargetJsonFormat.IS_ATTRIBUTE).readWithDefault(false)
  )(MappingTargetDto.apply _)

  implicit val writes: OWrites[MappingTargetDto] = Json.writes[MappingTargetDto]
}

@Schema(description = "The type of the values that a mapping rule generates.")
case class ValueTypeDto(@Schema(description = "The identifier of the value type.", requiredMode = RequiredMode.REQUIRED, example = "StringValueType")
                        nodeType: String,
                        @Schema(description = "The datatype URI. Required by 'CustomValueType', not used by the other types.",
                          requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                        uri: Option[String],
                        @Schema(description = "The language tag. Required by 'LanguageValueType', not used by the other types.",
                          requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String], example = "en")
                        lang: Option[String])

object ValueTypeDto {

  // Without the outdated auto-detect type
  private lazy val nodeTypes: Seq[String] = ValueType.valueTypeIdMapByClass.values.toSeq.sorted

  private val nodeTypeReads: Reads[String] = Reads.StringReads.flatMap { nodeType =>
    if(nodeTypes.contains(nodeType)) {
      Reads.pure(nodeType)
    } else {
      Reads(_ => JsError(s"unknown value type '$nodeType'. Valid values: ${nodeTypes.mkString(", ")}"))
    }
  }

  implicit val reads: Reads[ValueTypeDto] = (
    (__ \ ValueTypeJsonFormat.NODE_TYPE).read[String](nodeTypeReads) and
    (__ \ URI).readNullable[String] and
    (__ \ ValueTypeJsonFormat.LANG).readNullable[String]
  )(ValueTypeDto.apply _).flatMap {
    case ValueTypeDto(ValueType.CUSTOM_VALUE_TYPE_ID, None, _) => TransformRuleDto.failAt(URI, "error.path.missing")
    case ValueTypeDto(ValueType.LANGUAGE_VALUE_TYPE_ID, _, None) => TransformRuleDto.failAt(ValueTypeJsonFormat.LANG, "error.path.missing")
    case valueType => Reads.pure(valueType)
  }

  implicit val writes: OWrites[ValueTypeDto] = Json.writes[ValueTypeDto]
}
