package org.silkframework.serialization.json

import org.scalatest.Assertions
import org.scalatest.matchers.should.Matchers
import play.api.libs.json.{JsArray, JsObject, JsString, JsValue, Json}

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Paths}
import scala.util.{Failure, Success, Try}

/**
  * Compares JSON against committed fixtures under the 'taskJsonRegression' test resources.
  *
  * To (re-)generate the fixtures, set the environment variable TASK_JSON_REGRESSION_WRITE_DIR to
  * this module's src/test/resources/org/silkframework/serialization/json/taskJsonRegression
  * directory and run the suite once; it will write the fixtures and fail, so that generation cannot
  * silently pass in CI. Review the diff of the generated files before committing: a changed fixture
  * means a changed wire format.
  *
  * Every fixture is also read with an unknown attribute in each of its objects, which must be rejected:
  * an ignored attribute is how a misspelled one gets lost without an error. The objects that still
  * accept one are listed by the suites, so the gaps stay visible.
  */
trait JsonFixtureComparison extends Assertions with Matchers {

  private final val regenerateDirEnvVar = "TASK_JSON_REGRESSION_WRITE_DIR"
  private final val fixtureResourceFolder = "taskJsonRegression"

  private final val unknownAttribute = "unknownAttribute"

  /** Layout and annotations accept unknown attributes by decision, only the editors write them. Nothing below them is checked. */
  private final val uncheckedAttributes: Set[String] = Set("layout", "uiAnnotations")

  /**
    * Compares the JSON with the fixture and checks that the reader rejects an unknown attribute in every object of it.
    *
    * @param lenient The objects that accept an unknown attribute, by their path without array indices, e.g. 'data.parameters.operators'.
    *                The root is the empty path. An object that is listed and rejects one fails as well, so the list cannot go stale.
    */
  protected def compareWithFixture(name: String, actual: JsValue, lenient: Set[String] = Set.empty)(read: JsValue => Any): Unit = {
    compareWithStoredFixture(name, actual)
    val accepted = for {
      (attributes, path, json) <- withUnknownAttribute(actual, Seq.empty, "") if !attributes.exists(uncheckedAttributes)
      problem <- Try(read(json)) match {
        case Failure(ex) if Option(ex.getMessage).exists(_.contains(unknownAttribute)) => None
        case Failure(ex) => Some(s"fails without naming it: $ex")
        case Success(_) => Some("is ignored")
      }
    } yield (attributes.mkString("."), s"At '$path': $problem")
    val unexpected = accepted.collect { case (lenientPath, problem) if !lenient.contains(lenientPath) => problem }
    withClue(s"Unknown attributes in '$name' that are not rejected:\n${unexpected.mkString("\n")}\n") {
      unexpected shouldBe empty
    }
    withClue(s"Objects of '$name' that are listed as lenient, but reject an unknown attribute:") {
      lenient -- accepted.map(_._1) shouldBe empty
    }
  }

  /** Each object of the JSON in turn with an unknown attribute: the attributes that lead to the object, its path and the changed JSON. */
  private def withUnknownAttribute(json: JsValue, attributes: Seq[String], path: String): Seq[(Seq[String], String, JsValue)] = {
    json match {
      case obj: JsObject =>
        val nested = obj.fields.toSeq.flatMap { case (attribute, value) =>
          withUnknownAttribute(value, attributes :+ attribute, if(path.isEmpty) attribute else s"$path.$attribute")
            .map { case (as, p, changed) => (as, p, obj + (attribute -> changed)) }
        }
        (attributes, path, obj + (unknownAttribute -> JsString("value"))) +: nested
      case JsArray(values) =>
        values.zipWithIndex.toSeq.flatMap { case (value, index) =>
          withUnknownAttribute(value, attributes, s"$path[$index]")
            .map { case (as, p, changed) => (as, p, JsArray(values.updated(index, changed))) }
        }
      case _ =>
        Seq.empty
    }
  }

  private def compareWithStoredFixture(name: String, actual: JsValue): Unit = {
    sys.env.get(regenerateDirEnvVar) match {
      case Some(dir) =>
        val file = Paths.get(dir).resolve(s"$name.json")
        Files.createDirectories(file.getParent)
        Files.write(file, Json.prettyPrint(actual).getBytes(StandardCharsets.UTF_8))
        fail(s"Fixture '$name' has been (re-)written to $file. Review the diff and re-run without $regenerateDirEnvVar set.")
      case None =>
        // Resolved relative to this trait, i.e. src/test/resources/org/silkframework/serialization/json/
        val resourcePath = s"$fixtureResourceFolder/$name.json"
        Option(classOf[JsonFixtureComparison].getResourceAsStream(resourcePath)) match {
          case Some(stream) =>
            val expected = try { Json.parse(stream) } finally { stream.close() }
            actual shouldBe expected
          case None =>
            fail(s"Missing fixture '$resourcePath'. Set $regenerateDirEnvVar to the fixture resource " +
              s"directory of this module (see JsonFixtureComparison) and re-run to generate it. Actual JSON:\n${Json.prettyPrint(actual)}")
        }
    }
  }
}
