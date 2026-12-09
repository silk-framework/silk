package org.silkframework.serialization.json

import org.scalatest.Assertions
import org.scalatest.matchers.should.Matchers
import play.api.libs.json.{JsValue, Json}

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Paths}

/**
  * Compares JSON against committed fixtures under the 'taskJsonRegression' test resources.
  *
  * To (re-)generate the fixtures, set the environment variable TASK_JSON_REGRESSION_WRITE_DIR to
  * this module's src/test/resources/org/silkframework/serialization/json/taskJsonRegression
  * directory and run the suite once; it will write the fixtures and fail, so that generation cannot
  * silently pass in CI. Review the diff of the generated files before committing: a changed fixture
  * means a changed wire format.
  */
trait JsonFixtureComparison extends Assertions with Matchers {

  private final val regenerateDirEnvVar = "TASK_JSON_REGRESSION_WRITE_DIR"
  private final val fixtureResourceFolder = "taskJsonRegression"

  protected def compareWithFixture(name: String, actual: JsValue): Unit = {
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
