package org.silkframework.serialization.json

import io.swagger.v3.oas.annotations.media.Schema.{AccessMode, RequiredMode}
import io.swagger.v3.oas.annotations.media.{ArraySchema, DiscriminatorMapping, Schema}
import org.silkframework.config.{MetaData, Prefixes}
import org.silkframework.entity.{CustomValueType, LanguageValueType, ValueType}
import org.silkframework.rule._
import org.silkframework.rule.util.UriPatternParser
import org.silkframework.runtime.serialization.{ReadContext, WriteContext}
import org.silkframework.runtime.validation.ValidationException
import org.silkframework.serialization.json.JsonHelpers.{attributesOf, failAt, identifier, silkPath, strictReads, typedReads, typedWrites}
import org.silkframework.serialization.json.JsonSerializers._
import org.silkframework.serialization.json.MetaDataSerializers.{MetaDataPlain, metaDataFormat, strictMetaDataReads}
import org.silkframework.serialization.json.TransformRuleDto.{MAPPING_TARGET, RULES, SOURCE_PATH, metaData, metaDataDto, metaDataReads}
import org.silkframework.util.{Identifier, Uri}
import org.silkframework.workspace.annotation.UiAnnotations
import play.api.libs.functional.syntax._
import play.api.libs.json._

/**
  * Canonical JSON format of the mapping rules.
  * The case classes define the structure, their companions convert from and to the rules:
  * they resolve prefixes, generate ids and parse paths.
  * Registered as JSON formats in [[JsonSerializers]], e.g., [[JsonSerializers.TransformRuleJsonFormat]].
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

object TransformRuleDto extends JsonCompanion[TransformRule, TransformRuleDto] {

  final val MAPPING_TARGET = "mappingTarget"
  final val SOURCE_PATH = "sourcePath"
  final val RULES = "rules"

  // The values of the 'type' attribute
  final val ROOT = "root"
  final val OBJECT = "object"
  final val DIRECT = "direct"
  final val COMPLEX = "complex"
  final val TYPE_RULE = "type"
  final val PATTERN_URI = "uri"
  final val COMPLEX_URI = "complexUri"

  private val ruleTypes = Seq(ROOT, TYPE_RULE, PATTERN_URI, COMPLEX_URI, DIRECT, OBJECT, COMPLEX)

  /** The attributes of each rule type. */
  private[json] lazy val attributes: Map[String, Set[String]] = Map(
    ROOT -> attributesOf[RootRuleDto],
    OBJECT -> attributesOf[ObjectRuleDto],
    DIRECT -> attributesOf[DirectRuleDto],
    COMPLEX -> attributesOf[ComplexRuleDto],
    TYPE_RULE -> attributesOf[TypeRuleDto],
    PATTERN_URI -> attributesOf[PatternUriRuleDto],
    COMPLEX_URI -> attributesOf[ComplexUriRuleDto]
  ).view.mapValues(_ + TYPE).toMap

  lazy val reads: Reads[TransformRuleDto] = (__ \ TYPE).read[String].flatMap[TransformRuleDto] {
    case ROOT => RootRuleDto.reads.widen
    case OBJECT => ObjectRuleDto.reads.widen
    case DIRECT => DirectRuleDto.reads.widen
    case COMPLEX => ComplexRuleDto.reads.widen
    case TYPE_RULE => TypeRuleDto.reads.widen
    case PATTERN_URI => PatternUriRuleDto.reads.widen
    case COMPLEX_URI => ComplexUriRuleDto.reads.widen
    case unknown => failAt(TYPE, s"unknown mapping rule type '$unknown'. Expected one of: ${ruleTypes.mkString(", ")}")
  }

  lazy val writes: OWrites[TransformRuleDto] = OWrites {
    case rule: RootRuleDto => RootRuleDto.writes.writes(rule)
    case rule: ObjectRuleDto => ObjectRuleDto.writes.writes(rule)
    case rule: DirectRuleDto => DirectRuleDto.writes.writes(rule)
    case rule: ComplexRuleDto => ComplexRuleDto.writes.writes(rule)
    case rule: TypeRuleDto => TypeRuleDto.writes.writes(rule)
    case rule: UriRuleDto => UriRuleDto.writes.writes(rule)
  }

  override protected def jsonName: String = "mapping rule"

  override implicit lazy val jsonFormat: OFormat[TransformRuleDto] = OFormat(reads, writes)

  override def read(dto: TransformRuleDto)(implicit readContext: ReadContext): TransformRule = {
    dto match {
      case root: RootRuleDto => RootRuleDto.read(root)
      case obj: ObjectRuleDto => ObjectRuleDto.read(obj)
      case direct: DirectRuleDto => DirectRuleDto.read(direct)
      // Becomes a direct or a type rule if it is as simple as one
      case complex: ComplexRuleDto => TransformRule.simplify(ComplexRuleDto.read(complex))(readContext.prefixes)
      case typeRule: TypeRuleDto => TypeRuleDto.read(typeRule)
      case uriRule: UriRuleDto => UriRuleDto.read(uriRule)
    }
  }

  override def write(rule: TransformRule)(implicit writeContext: WriteContext[JsValue]): TransformRuleDto = {
    rule match {
      case root: RootMappingRule => RootRuleDto.write(root)
      case obj: ObjectMapping => ObjectRuleDto.write(obj)
      case direct: DirectMapping => DirectRuleDto.write(direct)
      case typeRule: TypeMapping => TypeRuleDto.write(typeRule)
      case uriRule: UriMapping => UriRuleDto.write(uriRule)
      // A value rule in its complex form. Without a target it is a URI rule.
      case valueRule: ValueTransformRule =>
        valueRule.target match {
          case Some(target) => ComplexRuleDto.write(valueRule, target)
          case None => ComplexUriRuleDto.write(valueRule)
        }
    }
  }

  private[json] val metaDataReads: Reads[Option[MetaDataPlain]] = (__ \ METADATA).readNullable(strictMetaDataReads)

  private[json] def metaData(dto: TransformRuleDto): MetaData = dto.metadata.map(_.toMetaData).getOrElse(MetaData.empty)

  private[json] def metaDataDto(rule: TransformRule): Option[MetaDataPlain] = Some(MetaDataPlain.fromMetaData(rule.metaData))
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

object RootRuleDto extends JsonCompanion[RootMappingRule, RootRuleDto] {
  lazy val reads: Reads[RootRuleDto] = typedReads(TransformRuleDto.ROOT)((
    (__ \ ID).readNullable[String] and
    (__ \ RULES).read[MappingRulesDto] and
    (__ \ MAPPING_TARGET).readNullable[MappingTargetDto] and
    metaDataReads
  )(RootRuleDto.apply _))

  lazy val writes: OWrites[RootRuleDto] = typedWrites(TransformRuleDto.ROOT)(Json.writes[RootRuleDto])

  override protected def jsonName: String = "mapping rule"

  override implicit lazy val jsonFormat: OFormat[RootRuleDto] = OFormat(reads, writes)

  override def read(dto: RootRuleDto)(implicit readContext: ReadContext): RootMappingRule = {
    val mappingRules = MappingRulesDto.read(dto.rules)
    val id = identifier(dto.id, RootMappingRule.defaultId)
    val mappingTarget = dto.mappingTarget.map(MappingTargetDto.read(_, ValueType.URI))
      .getOrElse(RootMappingRule.defaultMappingTarget)
    RootMappingRule(id = id, rules = mappingRules, mappingTarget = mappingTarget, metaData = metaData(dto))
  }

  override def write(value: RootMappingRule)(implicit writeContext: WriteContext[JsValue]): RootRuleDto = {
    RootRuleDto(
      id = Some(value.id),
      rules = MappingRulesDto.write(value.rules),
      mappingTarget = Some(MappingTargetDto.write(value.mappingTarget)),
      metadata = metaDataDto(value)
    )
  }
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
  implicit lazy val reads: Reads[ObjectRuleDto] = typedReads(TransformRuleDto.OBJECT)((
    (__ \ ID).readNullable[String] and
    (__ \ SOURCE_PATH).read[String] and
    (__ \ MAPPING_TARGET).readNullable[MappingTargetDto] and
    (__ \ RULES).read[MappingRulesDto] and
    metaDataReads
  )(ObjectRuleDto.apply _))

  implicit lazy val writes: OWrites[ObjectRuleDto] = typedWrites(TransformRuleDto.OBJECT)(Json.writes[ObjectRuleDto])

  def read(dto: ObjectRuleDto)(implicit readContext: ReadContext): ObjectMapping = {
    val children = MappingRulesDto.read(dto.rules)
    val mappingTarget = dto.mappingTarget.map(MappingTargetDto.read(_, ValueType.URI))
    val id = identifier(dto.id, mappingTarget.flatMap(_.propertyUri.localName).getOrElse("ObjectMapping"))
    val sourcePath = silkPath(id, dto.sourcePath)
    ObjectMapping(id, sourcePath, mappingTarget, children, metaData(dto), readContext.prefixes)
  }

  def write(value: ObjectMapping)(implicit writeContext: WriteContext[JsValue]): ObjectRuleDto = {
    ObjectRuleDto(
      id = Some(value.id),
      sourcePath = value.sourcePath.serialize()(writeContext.prefixes),
      mappingTarget = value.target.map(MappingTargetDto.write),
      rules = MappingRulesDto.write(value.rules),
      metadata = metaDataDto(value)
    )
  }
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
  final val INPUT_ID = "inputId"

  implicit lazy val reads: Reads[DirectRuleDto] = typedReads(TransformRuleDto.DIRECT)((
    (__ \ ID).readNullable[String] and
    (__ \ SOURCE_PATH).read[String] and
    (__ \ MAPPING_TARGET).read[MappingTargetDto] and
    metaDataReads and
    (__ \ INPUT_ID).readNullable[String]
  )(DirectRuleDto.apply _))

  implicit lazy val writes: OWrites[DirectRuleDto] = typedWrites(TransformRuleDto.DIRECT)(Json.writes[DirectRuleDto])

  def read(dto: DirectRuleDto)(implicit readContext: ReadContext): DirectMapping = {
    val mappingTarget = MappingTargetDto.read(dto.mappingTarget)
    val id = identifier(dto.id, mappingTarget.propertyUri.localName.getOrElse("ValueMapping"))
    val sourcePath = silkPath(id, dto.sourcePath)
    // As in TransformRule.simplify: an input id equal to the rule id is the default and is not kept
    val inputId = dto.inputId.map(Identifier(_)).filter(_ != id)
    DirectMapping(id, sourcePath, mappingTarget, metaData(dto), inputId)
  }

  def write(value: DirectMapping)(implicit writeContext: WriteContext[JsValue]): DirectRuleDto = {
    DirectRuleDto(
      id = Some(value.id),
      sourcePath = value.sourcePath.serialize()(writeContext.prefixes),
      mappingTarget = MappingTargetDto.write(value.mappingTarget),
      metadata = metaDataDto(value),
      inputId = value.inputId.map(_.toString)
    )
  }
}

@Schema(description = "A rule that maps the result of an operator tree to a target property. Type 'complex'.")
case class ComplexRuleDto(@Schema(description = "The rule identifier. Generated from the target property if omitted.",
                            requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                          id: Option[String],
                          @Schema(description = "The operator tree.", requiredMode = RequiredMode.REQUIRED)
                          operator: InputDto,
                          @ArraySchema(arraySchema = new Schema(description = "The source paths that the operator tree uses. Derived from the operator, ignored on requests.",
                            requiredMode = RequiredMode.NOT_REQUIRED, accessMode = AccessMode.READ_ONLY), schema = new Schema(implementation = classOf[String]))
                          sourcePaths: Option[Seq[String]],
                          @Schema(description = "Label and description.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MetaDataPlain])
                          metadata: Option[MetaDataPlain],
                          @Schema(description = "The positions of the operators in the rule editor.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[RuleLayoutDto])
                          layout: Option[RuleLayoutDto],
                          @Schema(description = "Annotations of the rule editor, such as sticky notes.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[UiAnnotationsDto])
                          uiAnnotations: Option[UiAnnotationsDto],
                          @Schema(description = "The target property.", requiredMode = RequiredMode.REQUIRED)
                          mappingTarget: MappingTargetDto) extends TransformRuleDto

object ComplexRuleDto {
  final val SOURCE_PATHS = "sourcePaths"

  // A rule without target used to be read as URI rule
  private val targetReads: Reads[MappingTargetDto] = (__ \ MAPPING_TARGET).readNullable[MappingTargetDto].flatMap {
    case Some(target) => Reads.pure(target)
    case None => failAt(MAPPING_TARGET, "attribute is missing. A property rule needs a target property, " +
      s"a URI rule is written as type '${TransformRuleDto.COMPLEX_URI}'")
  }

  implicit lazy val reads: Reads[ComplexRuleDto] = typedReads(TransformRuleDto.COMPLEX)((
    (__ \ ID).readNullable[String] and
    (__ \ OPERATOR).read[InputDto] and
    metaDataReads and
    (__ \ LAYOUT).readNullable[RuleLayoutDto] and
    (__ \ UI_ANNOTATIONS).readNullable[UiAnnotationsDto] and
    targetReads
  )((id, operator, metadata, layout, uiAnnotations, target) => ComplexRuleDto(id, operator, None, metadata, layout, uiAnnotations, target)))

  implicit lazy val writes: OWrites[ComplexRuleDto] = typedWrites(TransformRuleDto.COMPLEX)(Json.writes[ComplexRuleDto])

  def read(dto: ComplexRuleDto)(implicit readContext: ReadContext): ComplexMapping = {
    val mappingTarget = MappingTargetDto.read(dto.mappingTarget)
    val id = identifier(dto.id, mappingTarget.propertyUri.localName.getOrElse("ValueMapping"))
    ComplexMapping(
      id = id,
      operator = InputDto.read(dto.operator),
      target = Some(mappingTarget),
      metaData = metaData(dto),
      layout = dto.layout.map(RuleLayoutDto.read).getOrElse(RuleLayout()),
      uiAnnotations = dto.uiAnnotations.map(UiAnnotationsDto.read).getOrElse(UiAnnotations())
    )
  }

  /** Any value rule in its complex form. */
  def write(rule: ValueTransformRule, target: MappingTarget)(implicit writeContext: WriteContext[JsValue]): ComplexRuleDto = {
    ComplexRuleDto(
      id = Some(rule.id),
      operator = InputDto.write(rule.operator),
      sourcePaths = Some(rule.sourcePaths.map(_.toUntypedPath.serialize()(writeContext.prefixes))),
      metadata = metaDataDto(rule),
      layout = Some(RuleLayoutDto.write(rule.layout)),
      uiAnnotations = Some(UiAnnotationsDto.write(rule.uiAnnotations)),
      mappingTarget = MappingTargetDto.write(target)
    )
  }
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
  final val TYPE_URI = "typeUri"

  implicit lazy val reads: Reads[TypeRuleDto] = typedReads(TransformRuleDto.TYPE_RULE)((
    (__ \ ID).readNullable[String] and
    (__ \ TYPE_URI).read[String] and
    metaDataReads
  )(TypeRuleDto.apply _))

  implicit lazy val writes: OWrites[TypeRuleDto] = typedWrites(TransformRuleDto.TYPE_RULE)(Json.writes[TypeRuleDto])

  def read(dto: TypeRuleDto)(implicit readContext: ReadContext): TypeMapping = {
    val typeUri = Uri.parse(dto.typeUri, readContext.prefixes)
    val id = identifier(dto.id, typeUri.localName.getOrElse("type"))
    TypeMapping(id, typeUri, metaData(dto))
  }

  def write(value: TypeMapping)(implicit writeContext: WriteContext[JsValue]): TypeRuleDto = {
    TypeRuleDto(Some(value.id), value.typeUri.serialize(writeContext.prefixes), metaDataDto(value))
  }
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
    case other => failAt(TYPE, s"a URI rule is of type '${TransformRuleDto.PATTERN_URI}' or " +
      s"'${TransformRuleDto.COMPLEX_URI}', but not '$other'")
  }

  implicit lazy val writes: OWrites[UriRuleDto] = OWrites {
    case rule: PatternUriRuleDto => PatternUriRuleDto.writes.writes(rule)
    case rule: ComplexUriRuleDto => ComplexUriRuleDto.writes.writes(rule)
  }

  def read(dto: UriRuleDto)(implicit readContext: ReadContext): UriMapping = {
    dto match {
      case pattern: PatternUriRuleDto => PatternUriRuleDto.read(pattern)
      case complex: ComplexUriRuleDto => ComplexUriRuleDto.read(complex)
    }
  }

  def write(value: UriMapping)(implicit writeContext: WriteContext[JsValue]): UriRuleDto = {
    value match {
      case pattern: PatternUriMapping => PatternUriRuleDto.write(pattern)
      case complex: ComplexUriMapping => ComplexUriRuleDto.write(complex)
    }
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
  final val PATTERN = "pattern"

  implicit lazy val reads: Reads[PatternUriRuleDto] = typedReads(TransformRuleDto.PATTERN_URI)((
    (__ \ ID).readNullable[String] and
    (__ \ PATTERN).read[String] and
    metaDataReads
  )(PatternUriRuleDto.apply _))

  implicit lazy val writes: OWrites[PatternUriRuleDto] = typedWrites(TransformRuleDto.PATTERN_URI)(Json.writes[PatternUriRuleDto])

  def read(dto: PatternUriRuleDto)(implicit readContext: ReadContext): PatternUriMapping = {
    implicit val prefixes: Prefixes = readContext.prefixes
    val id = identifier(dto.id, "uri")
    val pattern = dto.pattern.trim
    if(readContext.validationEnabled) {
      UriPatternParser.parseIntoSegments(pattern, allowIncompletePattern = false).validateAndThrow()
    }
    PatternUriMapping(id, pattern, metaData(dto), readContext.prefixes)
  }

  def write(value: PatternUriMapping): PatternUriRuleDto = {
    PatternUriRuleDto(Some(value.id), value.pattern, metaDataDto(value))
  }
}

@Schema(description = "A rule that generates the URI of the entity from an operator tree. Type 'complexUri'.")
case class ComplexUriRuleDto(@Schema(description = "The rule identifier. Defaults to 'uri'.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                             id: Option[String],
                             @Schema(description = "The operator tree.", requiredMode = RequiredMode.REQUIRED)
                             operator: InputDto,
                             @Schema(description = "Label and description.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[MetaDataPlain])
                             metadata: Option[MetaDataPlain],
                             @Schema(description = "The positions of the operators in the rule editor.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[RuleLayoutDto])
                             layout: Option[RuleLayoutDto],
                             @Schema(description = "Annotations of the rule editor, such as sticky notes.", requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[UiAnnotationsDto])
                             uiAnnotations: Option[UiAnnotationsDto]) extends UriRuleDto

object ComplexUriRuleDto {
  implicit lazy val reads: Reads[ComplexUriRuleDto] = typedReads(TransformRuleDto.COMPLEX_URI)((
    (__ \ ID).readNullable[String] and
    (__ \ OPERATOR).read[InputDto] and
    metaDataReads and
    (__ \ LAYOUT).readNullable[RuleLayoutDto] and
    (__ \ UI_ANNOTATIONS).readNullable[UiAnnotationsDto]
  )(ComplexUriRuleDto.apply _))

  implicit lazy val writes: OWrites[ComplexUriRuleDto] = typedWrites(TransformRuleDto.COMPLEX_URI)(Json.writes[ComplexUriRuleDto])

  def read(dto: ComplexUriRuleDto)(implicit readContext: ReadContext): ComplexUriMapping = {
    ComplexUriMapping(
      id = identifier(dto.id, "uri"),
      operator = InputDto.read(dto.operator),
      metaData = metaData(dto),
      layout = dto.layout.map(RuleLayoutDto.read).getOrElse(RuleLayout()),
      uiAnnotations = dto.uiAnnotations.map(UiAnnotationsDto.read).getOrElse(UiAnnotations())
    )
  }

  /** Any value rule without target is a URI rule. */
  def write(rule: ValueTransformRule)(implicit writeContext: WriteContext[JsValue]): ComplexUriRuleDto = {
    ComplexUriRuleDto(
      id = Some(rule.id),
      operator = InputDto.write(rule.operator),
      metadata = metaDataDto(rule),
      layout = Some(RuleLayoutDto.write(rule.layout)),
      uiAnnotations = Some(UiAnnotationsDto.write(rule.uiAnnotations))
    )
  }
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

object MappingRulesDto extends JsonCompanion[MappingRules, MappingRulesDto] {
  final val URI_RULE = "uriRule"
  final val TYPE_RULES = "typeRules"
  final val PROPERTY_RULES = "propertyRules"

  // All three parts are optional: an omitted list is empty.
  lazy val reads: Reads[MappingRulesDto] = strictReads((
    (__ \ URI_RULE).readNullable[UriRuleDto] and
    (__ \ TYPE_RULES).readWithDefault(Seq.empty[TypeRuleDto]) and
    (__ \ PROPERTY_RULES).lazyReadNullable(Reads.seq(TransformRuleDto.reads)).map(_.getOrElse(Seq.empty))
  )(MappingRulesDto.apply _))

  lazy val writes: OWrites[MappingRulesDto] = Json.writes[MappingRulesDto]

  override protected def jsonName: String = "mapping rules"

  override implicit lazy val jsonFormat: OFormat[MappingRulesDto] = OFormat(reads, writes)

  override def read(dto: MappingRulesDto)(implicit readContext: ReadContext): MappingRules = {
    val uriRule = dto.uriRule.map(UriRuleDto.read)
    val typeRules = dto.typeRules.map(TypeRuleDto.read)
    val propertyRules = dto.propertyRules.map(TransformRuleDto.read)
    MappingRules.fromSeq(uriRule.toSeq ++ typeRules ++ propertyRules)
  }

  override def write(value: MappingRules)(implicit writeContext: WriteContext[JsValue]): MappingRulesDto = {
    MappingRulesDto(
      uriRule = value.uriRule.map(UriRuleDto.write),
      typeRules = value.typeRules.map(TypeRuleDto.write),
      propertyRules = value.propertyRules.map(TransformRuleDto.write)
    )
  }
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

object MappingTargetDto extends JsonCompanion[MappingTarget, MappingTargetDto] {
  final val VALUE_TYPE = "valueType"
  final val IS_BACKWARD_PROPERTY = "isBackwardProperty"
  final val IS_ATTRIBUTE = "isAttribute"

  lazy val reads: Reads[MappingTargetDto] = strictReads((
    (__ \ URI).read[String] and
    (__ \ VALUE_TYPE).readNullable[ValueTypeDto] and
    (__ \ IS_BACKWARD_PROPERTY).readWithDefault(false) and
    (__ \ IS_ATTRIBUTE).readWithDefault(false)
  )(MappingTargetDto.apply _))

  lazy val writes: OWrites[MappingTargetDto] = Json.writes[MappingTargetDto]

  override protected def jsonName: String = "mapping target"

  override implicit lazy val jsonFormat: OFormat[MappingTargetDto] = OFormat(reads, writes)

  override def read(dto: MappingTargetDto)(implicit readContext: ReadContext): MappingTarget = {
    read(dto, ValueType.STRING)
  }

  /** An omitted value type falls back to the default: URI for object and root rules. */
  def read(dto: MappingTargetDto, defaultValueType: ValueType)(implicit readContext: ReadContext): MappingTarget = {
    val targetType = dto.valueType.map(ValueTypeDto.read).getOrElse(defaultValueType)
    MappingTarget(Uri.parse(dto.uri, readContext.prefixes), targetType, dto.isBackwardProperty, dto.isAttribute)
  }

  override def write(value: MappingTarget)(implicit writeContext: WriteContext[JsValue]): MappingTargetDto = {
    MappingTargetDto(
      uri = value.propertyUri.serialize(writeContext.prefixes),
      valueType = Some(ValueTypeDto.write(value.valueType)),
      isBackwardProperty = value.isBackwardProperty,
      isAttribute = value.isAttribute
    )
  }
}

@Schema(description = "The type of the values that a mapping rule generates.")
case class ValueTypeDto(@Schema(description = "The identifier of the value type.", requiredMode = RequiredMode.REQUIRED, example = "StringValueType")
                        nodeType: String,
                        @Schema(description = "The datatype URI. Required by 'CustomValueType', rejected for the other types.",
                          requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String])
                        uri: Option[String],
                        @Schema(description = "The language tag. Required by 'LanguageValueType', rejected for the other types.",
                          requiredMode = RequiredMode.NOT_REQUIRED, implementation = classOf[String], example = "en")
                        lang: Option[String])

object ValueTypeDto extends JsonCompanion[ValueType, ValueTypeDto] {
  final val NODE_TYPE = "nodeType"
  final val LANG = "lang"

  // Without the outdated auto-detect type
  private lazy val nodeTypes: Seq[String] = ValueType.valueTypeIdMapByClass.values.toSeq.sorted

  private val nodeTypeReads: Reads[String] = Reads.StringReads.flatMap { nodeType =>
    if(nodeTypes.contains(nodeType)) {
      Reads.pure(nodeType)
    } else {
      Reads(_ => JsError(s"unknown value type '$nodeType'. Valid values: ${nodeTypes.mkString(", ")}"))
    }
  }

  lazy val reads: Reads[ValueTypeDto] = strictReads((
    (__ \ NODE_TYPE).read[String](nodeTypeReads) and
    (__ \ URI).readNullable[String] and
    (__ \ LANG).readNullable[String]
  )(ValueTypeDto.apply _).flatMap {
    case ValueTypeDto(ValueType.CUSTOM_VALUE_TYPE_ID, None, _) => failAt(URI, "error.path.missing")
    case ValueTypeDto(ValueType.LANGUAGE_VALUE_TYPE_ID, _, None) => failAt(LANG, "error.path.missing")
    // Would be dropped silently otherwise
    case ValueTypeDto(nodeType, Some(_), _) if nodeType != ValueType.CUSTOM_VALUE_TYPE_ID => failAt(URI, unusedBy(nodeType, ValueType.CUSTOM_VALUE_TYPE_ID))
    case ValueTypeDto(nodeType, _, Some(_)) if nodeType != ValueType.LANGUAGE_VALUE_TYPE_ID => failAt(LANG, unusedBy(nodeType, ValueType.LANGUAGE_VALUE_TYPE_ID))
    case dto => Reads.pure(dto)
  })

  private def unusedBy(nodeType: String, usedBy: String): String = s"attribute is not used by value type '$nodeType', only by '$usedBy'"

  lazy val writes: OWrites[ValueTypeDto] = Json.writes[ValueTypeDto]

  override protected def jsonName: String = "value type"

  override implicit lazy val jsonFormat: OFormat[ValueTypeDto] = OFormat(reads, writes)

  override def read(dto: ValueTypeDto)(implicit readContext: ReadContext): ValueType = {
    dto match {
      case ValueTypeDto(ValueType.CUSTOM_VALUE_TYPE_ID, Some(uri), _) =>
        CustomValueType(Uri.parse(uri, readContext.prefixes).uri)
      case ValueTypeDto(ValueType.LANGUAGE_VALUE_TYPE_ID, _, Some(lang)) =>
        LanguageValueType(lang)
      case ValueTypeDto(nodeType, _, _) =>
        ValueType.valueTypeById(nodeType).getOrElse(throw new ValidationException(s"Value type '$nodeType' lacks its attribute."))
    }
  }

  override def write(value: ValueType)(implicit writeContext: WriteContext[JsValue]): ValueTypeDto = {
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
