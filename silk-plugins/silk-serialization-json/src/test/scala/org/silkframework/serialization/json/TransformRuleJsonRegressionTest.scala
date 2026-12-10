package org.silkframework.serialization.json

import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers
import org.silkframework.config.MetaData
import org.silkframework.entity.paths.UntypedPath
import org.silkframework.entity.{CustomValueType, LanguageValueType, ValueType}
import org.silkframework.rule._
import org.silkframework.rule.input.{PathInput, TransformInput}
import org.silkframework.rule.plugins.transformer.normalize.LowerCaseTransformer
import org.silkframework.runtime.serialization.{ReadContext, TestReadContext, TestWriteContext, WriteContext}
import org.silkframework.serialization.json.JsonSerializers._
import org.silkframework.util.Uri
import org.silkframework.workspace.annotation.{StickyNote, UiAnnotations}
import play.api.libs.json.JsValue

/**
  * Locks the JSON format of the mapping rules, one fixture per rule type.
  * See [[JsonFixtureComparison]] for how to (re-)generate the fixtures.
  */
class TransformRuleJsonRegressionTest extends AnyFlatSpec with Matchers with JsonFixtureComparison {

  behavior of "Mapping rule JSON"

  private implicit val writeContext: WriteContext[JsValue] = TestWriteContext[JsValue]()

  private val metaData = MetaData(label = Some("Rule label"), description = Some("Rule description"))

  private val lowerCaseName = TransformInput("lowerCase", LowerCaseTransformer(), IndexedSeq(PathInput("namePath", UntypedPath("name"))))

  private val layout = RuleLayout(Map("lowerCase" -> NodePosition(10, 20, Some(120), None), "namePath" -> NodePosition(1, 2)))

  private val uiAnnotations = UiAnnotations(Seq(StickyNote("note", "Some note", "#fff", NodePosition(3, 6, 20, 24))))

  private val direct = DirectMapping(
    id = "name",
    sourcePath = UntypedPath("name"),
    mappingTarget = MappingTarget(Uri("urn:prop:name"), ValueType.INT, isAttribute = true),
    metaData = metaData,
    inputId = Some("namePath")
  )

  private val complex = ComplexMapping(
    id = "lowerName",
    operator = lowerCaseName,
    target = Some(MappingTarget(Uri("urn:prop:lowerName"), LanguageValueType("en"))),
    metaData = metaData,
    layout = layout,
    uiAnnotations = uiAnnotations
  )

  private val typeRule = TypeMapping("personType", Uri("urn:type:Person"), metaData)

  private val patternUri = PatternUriMapping("uri", "urn:person:{id}", metaData)

  private val complexUri = ComplexUriMapping("complexUri", lowerCaseName, metaData, layout, uiAnnotations)

  private val objectRule = ObjectMapping(
    id = "address",
    sourcePath = UntypedPath("address"),
    target = Some(MappingTarget(Uri("urn:prop:address"), ValueType.URI, isBackwardProperty = true)),
    rules = MappingRules(
      uriRule = Some(patternUri),
      typeRules = Seq(typeRule),
      propertyRules = Seq(
        direct,
        // Neither a target nor a URI rule
        ObjectMapping(id = "nested", sourcePath = UntypedPath("nested"), target = None, rules = MappingRules())
      )
    ),
    metaData = metaData
  )

  private val root = RootMappingRule(
    rules = MappingRules(
      // Ids are unique in the whole tree, so the root has a type rule of its own
      typeRules = Seq(TypeMapping("rootType", Uri("urn:type:Root"))),
      propertyRules = Seq(
        DirectMapping("code", UntypedPath("code"), MappingTarget(Uri("urn:prop:code"), CustomValueType("urn:datatype:code"))),
        objectRule
      )
    ),
    metaData = metaData
  )

  it should "stay stable for direct rules" in {
    checkFixture("rule-direct", direct)
  }

  it should "stay stable for complex rules" in {
    checkFixture("rule-complex", complex)
  }

  it should "stay stable for type rules" in {
    checkFixture("rule-type", typeRule)
  }

  it should "stay stable for pattern URI rules" in {
    checkFixture("rule-uri", patternUri)
  }

  it should "stay stable for complex URI rules" in {
    checkFixture("rule-complexUri", complexUri)
  }

  it should "stay stable for object rules" in {
    checkFixture("rule-object", objectRule)
  }

  it should "stay stable for root rules" in {
    checkFixture("rule-root", root)
  }

  /** Serializes the rule, compares it against the committed fixture and checks read/write round-trip stability. */
  private def checkFixture(name: String, rule: TransformRule): Unit = {
    val actual = TransformRuleJsonFormat.write(rule)
    // A fresh context per read: ids of an earlier read must not be taken.
    compareWithFixture(name, actual)(TransformRuleJsonFormat.read(_)(TestReadContext()))
    implicit val readContext: ReadContext = TestReadContext()
    val readBack = TransformRuleJsonFormat.read(actual)
    readBack shouldBe rule
    TransformRuleJsonFormat.write(readBack) shouldBe actual
  }
}
