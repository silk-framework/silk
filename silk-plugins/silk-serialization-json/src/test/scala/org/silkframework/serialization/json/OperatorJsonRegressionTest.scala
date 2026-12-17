package org.silkframework.serialization.json

import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers
import org.silkframework.entity.paths.UntypedPath
import org.silkframework.rule.input._
import org.silkframework.rule.plugins.transformer.normalize.LowerCaseTransformer
import org.silkframework.rule.plugins.transformer.replace.ReplaceTransformer
import org.silkframework.runtime.serialization.{ReadContext, TestReadContext, TestWriteContext, WriteContext}
import org.silkframework.serialization.json.InputJsonSerializer.InputJsonFormat
import play.api.libs.json.JsValue

/**
  * Locks the JSON format of the operator tree, one fixture per input type.
  * See [[JsonFixtureComparison]] for how to (re-)generate the fixtures.
  */
class OperatorJsonRegressionTest extends AnyFlatSpec with Matchers with JsonFixtureComparison {

  behavior of "Operator tree JSON"

  private implicit val writeContext: WriteContext[JsValue] = TestWriteContext[JsValue]()

  private val path = PathInput("namePath", UntypedPath.parse("address/name"))

  private val transform = TransformInput(
    id = "replace",
    transformer = ReplaceTransformer(search = "a", replace = "b"),
    inputs = IndexedSeq(
      path,
      TransformInput("lowerCase", LowerCaseTransformer(), IndexedSeq(PathInput("cityPath", UntypedPath("city"))))
    )
  )

  private val inputPort = InputPortInput("portInput", "firstInput")

  private val ruleBlock = RuleBlockInput(
    id = "ruleBlock",
    ruleBlockId = "someRuleBlock",
    bindings = IndexedSeq(
      RuleBlockBinding("firstInput", path),
      RuleBlockBinding("secondInput", transform.copy(inputs = IndexedSeq(PathInput("zipPath", UntypedPath("zip")))))
    )
  )

  it should "stay stable for path inputs" in {
    checkFixture("operator-pathInput", path)
  }

  it should "stay stable for transform inputs" in {
    checkFixture("operator-transformInput", transform)
  }

  it should "stay stable for input port inputs" in {
    checkFixture("operator-inputPortInput", inputPort)
  }

  it should "stay stable for rule block inputs" in {
    checkFixture("operator-ruleBlockInput", ruleBlock)
  }

  /** Serializes the operator, compares it against the committed fixture and checks read/write round-trip stability. */
  private def checkFixture(name: String, operator: Input): Unit = {
    val actual = InputJsonFormat.write(operator)
    implicit val readContext: ReadContext = TestReadContext()
    compareWithFixture(name, actual)(InputJsonFormat.read)
    val readBack = InputJsonFormat.read(actual)
    readBack shouldBe operator
    InputJsonFormat.write(readBack) shouldBe actual
  }
}
