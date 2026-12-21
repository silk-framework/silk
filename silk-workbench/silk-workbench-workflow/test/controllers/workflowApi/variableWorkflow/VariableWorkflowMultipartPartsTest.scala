package controllers.workflowApi.variableWorkflow

import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers
import org.silkframework.runtime.validation.BadUserInputException
import play.api.libs.Files.{SingletonTemporaryFileCreator, TemporaryFile}
import play.api.mvc.MultipartFormData
import play.api.mvc.MultipartFormData.FilePart

import java.nio.charset.StandardCharsets
import java.nio.file.Files

class VariableWorkflowMultipartPartsTest extends AnyFlatSpec with Matchers {

  behavior of "VariableWorkflowMultipartParts"

  private val configJson = """{"dataSources": {"customers": {"type": "csv", "parameters": {"separator": ";"}}}}"""

  private def filePart(name: String, fileName: String = "file.csv", content: String = "content"): FilePart[TemporaryFile] = {
    val file = SingletonTemporaryFileCreator.create("variableWorkflowPart", ".tmp")
    Files.writeString(file.path, content, StandardCharsets.UTF_8)
    FilePart(name, fileName, Some("text/csv"), file)
  }

  private def parts(files: Seq[FilePart[TemporaryFile]] = Seq.empty,
                    dataParts: Map[String, Seq[String]] = Map.empty): VariableWorkflowMultipartParts = {
    VariableWorkflowMultipartParts(MultipartFormData(dataParts, files, Seq.empty))
  }

  it should "classify dataset parts by dataset ID" in {
    val result = parts(files = Seq(filePart("dataset:customers"), filePart("dataset:my-data"), filePart("dataset:config")))
    result.datasetFiles.keySet shouldBe Set("customers", "my-data", "config")
    result.isMultiInput shouldBe true
    result.legacyFile shouldBe None
  }

  it should "read the request configuration from a text part" in {
    val result = parts(files = Seq(filePart("dataset:customers")), dataParts = Map("workflow:config" -> Seq(configJson)))
    result.config.map(_.dataSources("customers")) shouldBe Some(VariableWorkflowSourceConfig(Some("csv"), Map("separator" -> ";")))
  }

  it should "read the request configuration from a file part" in {
    val result = parts(files = Seq(filePart("dataset:customers"), filePart("workflow:config", "config.json", configJson)))
    result.config.map(_.dataSources("customers").`type`) shouldBe Some(Some("csv"))
    result.datasetFiles.keySet shouldBe Set("customers")
  }

  private def configFilePart(content: Array[Byte], contentType: String): FilePart[TemporaryFile] = {
    val file = SingletonTemporaryFileCreator.create("variableWorkflowConfig", ".json")
    Files.write(file.path, content)
    FilePart("workflow:config", "config.json", Some(contentType), file)
  }

  private val configWithUmlaut = """{"executionVariables": {"city": "Köln"}}"""

  it should "read a request configuration file in the charset of its content type" in {
    val latin1Config = configFilePart(configWithUmlaut.getBytes(StandardCharsets.ISO_8859_1), "application/json; charset=ISO-8859-1")
    parts(files = Seq(latin1Config)).config.map(_.executionVariables) shouldBe Some(Map("city" -> "Köln"))
    val utf8Config = configFilePart(configWithUmlaut.getBytes(StandardCharsets.UTF_8), "application/json")
    parts(files = Seq(utf8Config)).config.map(_.executionVariables) shouldBe Some(Map("city" -> "Köln"))
  }

  it should "reject a request configuration file that does not match its charset" in {
    val latin1Bytes = configWithUmlaut.getBytes(StandardCharsets.ISO_8859_1)
    a[BadUserInputException] should be thrownBy parts(files = Seq(configFilePart(latin1Bytes, "application/json")))
    a[BadUserInputException] should be thrownBy parts(files = Seq(configFilePart(latin1Bytes, "application/json; charset=UTF-8")))
    a[BadUserInputException] should be thrownBy parts(files = Seq(configFilePart(latin1Bytes, "application/json; charset=no-such-charset")))
  }

  it should "strip parameters from part content types" in {
    VariableWorkflowMultipartParts.mediaTypeWithoutParameters("text/csv; charset=utf-8") shouldBe "text/csv"
    VariableWorkflowMultipartParts.mediaTypeWithoutParameters("application/x-plugin-binaryFile;version=1") shouldBe "application/x-plugin-binaryFile"
    VariableWorkflowMultipartParts.mediaTypeWithoutParameters("not a media type") shouldBe "not a media type"
  }

  it should "use the first part without a part kind as legacy input file" in {
    val first = filePart("file")
    val result = parts(files = Seq(first, filePart("other")), dataParts = Map("comment" -> Seq("ignored")))
    result.isMultiInput shouldBe false
    result.legacyFile.map(_.ref) shouldBe Some(first.ref)
  }

  it should "accept the request configuration without any file" in {
    val result = parts(dataParts = Map("workflow:config" -> Seq("{}")))
    result.legacyFile shouldBe None
    result.config shouldBe Some(VariableWorkflowConfig())
  }

  it should "reject a dataset part that is sent as text part" in {
    a[BadUserInputException] should be thrownBy parts(dataParts = Map("dataset:customers" -> Seq("a,b")))
  }

  it should "reject parts of an unknown part kind together with dataset parts" in {
    val datasetPart = filePart("dataset:customers")
    a[BadUserInputException] should be thrownBy parts(files = Seq(datasetPart, filePart("resource:customers.csv")))
    a[BadUserInputException] should be thrownBy parts(files = Seq(datasetPart), dataParts = Map("resource:customers.csv" -> Seq("a,b")))
    a[BadUserInputException] should be thrownBy parts(files = Seq(datasetPart), dataParts = Map("workflow:other" -> Seq("{}")))
  }

  it should "accept any part names in a legacy request" in {
    val first = filePart("file:1")
    val result = parts(files = Seq(first, filePart("resource:customers.csv")), dataParts = Map("meta:comment" -> Seq("ignored")))
    result.isMultiInput shouldBe false
    result.legacyFile.map(_.ref) shouldBe Some(first.ref)
    result.config shouldBe None
  }

  it should "reject a request configuration file that is too large" in {
    val largeConfig = s"""{"executionVariables": {"myVar": "${"x" * VariableWorkflowMultipartParts.MAX_CONFIG_FILE_SIZE}"}}"""
    a[BadUserInputException] should be thrownBy parts(files = Seq(configFilePart(largeConfig.getBytes(StandardCharsets.UTF_8), "application/json")))
  }

  it should "reject repeated dataset and configuration parts" in {
    a[BadUserInputException] should be thrownBy parts(files = Seq(filePart("dataset:customers"), filePart("dataset:customers")))
    a[BadUserInputException] should be thrownBy parts(dataParts = Map("workflow:config" -> Seq("{}", "{}")))
    a[BadUserInputException] should be thrownBy parts(files = Seq(filePart("workflow:config", "config.json", "{}")),
      dataParts = Map("workflow:config" -> Seq("{}")))
  }

  it should "reject parts without part kind together with dataset parts" in {
    a[BadUserInputException] should be thrownBy parts(files = Seq(filePart("dataset:customers"), filePart("file")))
    a[BadUserInputException] should be thrownBy parts(files = Seq(filePart("dataset:customers")), dataParts = Map("comment" -> Seq("x")))
  }

  behavior of "VariableWorkflowConfig"

  it should "default all fields" in {
    VariableWorkflowConfig.parse("{}") shouldBe VariableWorkflowConfig()
  }

  it should "parse all fields" in {
    val config = VariableWorkflowConfig.parse(
      """{
        |  "dataSources": {
        |    "customers": {"type": "csv", "parameters": {"separator": ";", "linesToSkip": 1, "ignoreBadLines": true}},
        |    "orders": {"autoConfig": true}
        |  },
        |  "dataSink": {"type": "json", "parameters": {"separator": "|"}},
        |  "executionVariables": {"myVar": "value"}
        |}""".stripMargin)
    config shouldBe VariableWorkflowConfig(
      dataSources = Map(
        "customers" -> VariableWorkflowSourceConfig(Some("csv"), Map("separator" -> ";", "linesToSkip" -> "1", "ignoreBadLines" -> "true")),
        "orders" -> VariableWorkflowSourceConfig(autoConfig = true)
      ),
      dataSink = Some(VariableWorkflowSinkConfig(Some("json"), Map("separator" -> "|"))),
      executionVariables = Map("myVar" -> "value")
    )
  }

  it should "reject unknown fields" in {
    a[BadUserInputException] should be thrownBy VariableWorkflowConfig.parse("""{"dataSource": {}}""")
    a[BadUserInputException] should be thrownBy VariableWorkflowConfig.parse("""{"dataSources": {"customers": {"parameter": {}}}}""")
    a[BadUserInputException] should be thrownBy VariableWorkflowConfig.parse("""{"autoConfig": true}""")
    a[BadUserInputException] should be thrownBy VariableWorkflowConfig.parse("""{"dataSink": {"autoConfig": true}}""")
  }

  it should "reject invalid JSON and invalid values" in {
    a[BadUserInputException] should be thrownBy VariableWorkflowConfig.parse("""{"dataSources": """)
    a[BadUserInputException] should be thrownBy VariableWorkflowConfig.parse("""[]""")
    a[BadUserInputException] should be thrownBy VariableWorkflowConfig.parse("""{"dataSources": {"customers": {"parameters": {"separator": [";"]}}}}""")
    a[BadUserInputException] should be thrownBy VariableWorkflowConfig.parse("""{"executionVariables": {"myVar": 1}}""")
    a[BadUserInputException] should be thrownBy VariableWorkflowConfig.parse("""{"dataSources": {"customers": {"autoConfig": "yes"}}}""")
  }
}
