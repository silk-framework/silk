package org.silkframework.serialization.json

import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers
import org.silkframework.config.MetaData
import org.silkframework.entity.{LanguageValueType, ValueType}
import org.silkframework.entity.paths.UntypedPath
import org.silkframework.rule._
import org.silkframework.rule.input.{PathInput, TransformInput}
import org.silkframework.rule.plugins.transformer.normalize.LowerCaseTransformer
import org.silkframework.runtime.serialization.{ReadContext, TestReadContext, TestWriteContext, WriteContext}
import org.silkframework.runtime.validation.BadUserInputException
import org.silkframework.serialization.json.JsonSerializers.TransformRuleJsonFormat
import org.silkframework.util.Uri
import play.api.libs.json.{JsObject, JsValue, Json}

class TransformRulePatchTest extends AnyFlatSpec with Matchers {

  behavior of "TransformRulePatch"

  private implicit val writeContext: WriteContext[JsValue] = TestWriteContext[JsValue]()

  private val metaData = MetaData(label = Some("Rule label"), description = Some("Rule description"))

  private val lowerCaseName = TransformInput("lowerCase", LowerCaseTransformer(), IndexedSeq(PathInput("namePath", UntypedPath("name"))))

  private val direct = DirectMapping("name", UntypedPath("name"), MappingTarget(Uri("urn:prop:name"), ValueType.INT), metaData)

  private val complex = ComplexMapping(
    id = "lowerName",
    operator = lowerCaseName,
    target = Some(MappingTarget(Uri("urn:prop:lowerName"))),
    metaData = metaData,
    layout = RuleLayout(Map("lowerCase" -> NodePosition(10, 20), "namePath" -> NodePosition(1, 2)))
  )

  private val patternUri = PatternUriMapping("uri", "urn:person:{id}", metaData)

  private val objectRule = ObjectMapping(
    id = "address",
    sourcePath = UntypedPath("address"),
    target = Some(MappingTarget(Uri("urn:prop:address"), ValueType.URI)),
    rules = MappingRules(patternUri, TypeMapping("addressType", Uri("urn:type:Address")), direct)
  )

  it should "keep what the patch omits" in {
    val patched = patch(direct, """{"mappingTarget": {"uri": "<urn:prop:other>"}}""")
    read(patched) shouldBe direct.copy(mappingTarget = direct.mappingTarget.copy(propertyUri = Uri("urn:prop:other")))
  }

  it should "remove an attribute that the patch sets to null" in {
    val patched = patch(objectRule, """{"rules": {"uriRule": null}, "metadata": {"description": null}}""")
    (patched \ "rules").as[JsObject].keys should not contain "uriRule"
    (patched \ "metadata").as[JsObject].keys should not contain "description"
    val patchedRule = read(patched).asInstanceOf[ObjectMapping]
    patchedRule.rules.uriRule shouldBe None
    patchedRule.rules.typeRules shouldBe objectRule.rules.typeRules
    patchedRule.rules.propertyRules shouldBe objectRule.rules.propertyRules
  }

  it should "drop the attributes of the old type if the type changes" in {
    val toComplex = patch(direct, s"""{"type": "complex", "operator": $operatorJson}""")
    toComplex.keys shouldBe Set("type", "id", "mappingTarget", "metadata", "operator")
    read(toComplex).operator shouldBe lowerCaseName

    val toDirect = patch(complex, """{"type": "direct", "sourcePath": "name"}""")
    toDirect.keys shouldBe Set("type", "id", "mappingTarget", "metadata", "sourcePath")
    read(toDirect) shouldBe a[DirectMapping]
  }

  it should "handle a type change of the URI rule" in {
    val toComplexUri = patch(patternUri, s"""{"type": "complexUri", "operator": $operatorJson}""")
    toComplexUri.keys shouldBe Set("type", "id", "metadata", "operator")

    val nested = patch(objectRule, s"""{"rules": {"uriRule": {"type": "complexUri", "operator": $operatorJson}}}""")
    (nested \ "rules" \ "uriRule").as[JsObject].keys shouldBe Set("type", "id", "metadata", "operator")
    read(nested).asInstanceOf[ObjectMapping].rules.uriRule.get shouldBe a[ComplexUriMapping]
  }

  it should "replace the operator tree and the layout as a whole" in {
    val patched = patch(complex, """{
      "operator": {"type": "pathInput", "id": "cityPath", "path": "city"},
      "layout": {"nodePositions": {"cityPath": {"x": 5, "y": 6}}}
    }""")
    (patched \ "operator").as[JsObject].keys shouldBe Set("type", "id", "path")
    (patched \ "layout" \ "nodePositions").as[JsObject].keys shouldBe Set("cityPath")
  }

  it should "replace the value type as a whole" in {
    val languageRule = direct.copy(mappingTarget = direct.mappingTarget.copy(valueType = LanguageValueType("en")))
    val patched = patch(languageRule, """{"mappingTarget": {"valueType": {"nodeType": "StringValueType"}}}""")
    (patched \ "mappingTarget" \ "valueType").as[JsObject].keys shouldBe Set("nodeType")
    (patched \ "mappingTarget" \ "uri").as[String] shouldBe "<urn:prop:name>"
  }

  it should "accept a rule that was fetched in its complex form" in {
    for(rule <- Seq[ValueTransformRule](direct, patternUri)) {
      val complexForm = json(rule.asComplexMapping)
      val patched = patch(rule, complexForm.toString)
      patched shouldBe complexForm
      read(patched).operator shouldBe rule.operator
    }
  }

  it should "reject the read-only source paths without the operator tree" in {
    val ex = the[BadUserInputException] thrownBy patch(complex, """{"sourcePaths": ["city"]}""")
    ex.getMessage should include ("At 'sourcePaths': attribute is read-only")
  }

  private def json(rule: TransformRule): JsObject = TransformRuleJsonFormat.write(rule).as[JsObject]

  private def operatorJson: JsValue = (json(complex) \ "operator").get

  private def patch(rule: TransformRule, patch: String): JsObject = TransformRulePatch(json(rule), Json.parse(patch).as[JsObject])

  private def read(json: JsObject): TransformRule = {
    implicit val readContext: ReadContext = TestReadContext()
    TransformRuleJsonFormat.read(json)
  }
}
