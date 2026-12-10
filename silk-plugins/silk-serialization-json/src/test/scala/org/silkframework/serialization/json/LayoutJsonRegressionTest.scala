package org.silkframework.serialization.json

import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers
import org.silkframework.rule.{NodePosition, RuleLayout}
import org.silkframework.runtime.serialization.{ReadContext, TestReadContext, TestWriteContext, WriteContext}
import org.silkframework.serialization.json.JsonSerializers.{RuleLayoutJsonFormat, UiAnnotationsJsonFormat}
import org.silkframework.workspace.annotation.{StickyNote, UiAnnotations}
import play.api.libs.json.JsValue

/**
  * Locks the JSON format of the rule layout and the UI annotations.
  * See [[JsonFixtureComparison]] for how to (re-)generate the fixtures.
  */
class LayoutJsonRegressionTest extends AnyFlatSpec with Matchers with JsonFixtureComparison {

  behavior of "Layout and annotation JSON"

  private implicit val writeContext: WriteContext[JsValue] = TestWriteContext[JsValue]()

  private val layout = RuleLayout(Map(
    "positionOnly" -> NodePosition(1, 2),
    "withWidth" -> NodePosition(-30, 4, Some(120), None),
    "withSize" -> NodePosition(5, 6, 100, 200)
  ))

  private val uiAnnotations = UiAnnotations(Seq(
    StickyNote("sized", "content with\nnew\n\nlines", "#fff", NodePosition(3, 6, 20, 24)),
    StickyNote("unsized", "other", "#000", NodePosition(7, 8))
  ))

  // Both accept unknown attributes by decision: only the editors write them.
  it should "stay stable for a layout" in {
    checkFixture("layout", layout, lenient = Set("") ++ layout.nodePositions.keys.map("nodePositions." + _))
  }

  it should "stay stable for UI annotations" in {
    checkFixture("uiAnnotations", uiAnnotations, lenient = Set("", "stickyNotes", "stickyNotes.position"))
  }

  /** Serializes the value, compares it against the committed fixture and checks read/write round-trip stability. */
  private def checkFixture[T](name: String, value: T, lenient: Set[String])(implicit format: JsonFormat[T]): Unit = {
    val actual = format.write(value)
    implicit val readContext: ReadContext = TestReadContext()
    compareWithFixture(name, actual, lenient)(format.read)
    val readBack = format.read(actual)
    readBack shouldBe value
    format.write(readBack) shouldBe actual
  }
}
