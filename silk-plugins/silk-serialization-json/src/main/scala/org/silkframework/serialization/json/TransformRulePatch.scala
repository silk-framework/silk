package org.silkframework.serialization.json

import org.silkframework.runtime.validation.BadUserInputException
import org.silkframework.serialization.json.JsonSerializers.{LAYOUT, OPERATOR, TYPE, UI_ANNOTATIONS}
import play.api.libs.json.{JsNull, JsObject}

/**
  * Applies a partial rule JSON to the JSON of a mapping rule.
  * Follows JSON Merge Patch (RFC 7386): omitted attributes are kept, objects are merged, a null removes the attribute.
  *
  * Two additions keep attributes of the old value from staying behind:
  *  - The operator tree, the value type, the layout and the UI annotations are replaced as a whole.
  *  - If the patch changes the rule type, the attributes that the new type does not have are dropped.
  *
  * The read-only source paths are only accepted together with the operator tree that they are derived from.
  */
object TransformRulePatch {

  private val replacedAttributes = Set(OPERATOR, MappingTargetDto.VALUE_TYPE, LAYOUT, UI_ANNOTATIONS)

  def apply(rule: JsObject, patch: JsObject): JsObject = {
    if(patch.keys.contains(ComplexRuleDto.SOURCE_PATHS) && !patch.keys.contains(OPERATOR)) {
      throw BadUserInputException(s"The mapping rule JSON is invalid. At '${ComplexRuleDto.SOURCE_PATHS}': attribute is read-only. " +
        s"The source paths are derived from the operator tree, change the paths in '$OPERATOR'.")
    }
    val newType = (patch \ TYPE).asOpt[String].filterNot((rule \ TYPE).asOpt[String].contains)
    val keptRule = newType.flatMap(TransformRuleDto.attributes.get) match {
      case Some(attributes) => JsObject(rule.fields.filter { case (attribute, _) => attributes.contains(attribute) })
      case None => rule
    }
    merge(keptRule, patch)
  }

  private def merge(target: JsObject, patch: JsObject): JsObject = {
    patch.fields.foldLeft(target) {
      case (merged, (attribute, JsNull)) =>
        merged - attribute
      case (merged, (attribute, value: JsObject)) if !replacedAttributes.contains(attribute) =>
        val current = (merged \ attribute).asOpt[JsObject].getOrElse(JsObject.empty)
        // The URI rule is a rule of its own, whose type may change as well
        val mergedValue = if(attribute == MappingRulesDto.URI_RULE) apply(current, value) else merge(current, value)
        merged + (attribute -> mergedValue)
      case (merged, (attribute, value)) =>
        merged + (attribute -> value)
    }
  }
}
