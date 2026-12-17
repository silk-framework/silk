
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers
import org.silkframework.config.{PlainTask, Task, TaskSpec}
import org.silkframework.dataset._
import org.silkframework.entity.ValueType
import org.silkframework.rule.input.{Input, RuleBlockInput, TransformInput}
import org.silkframework.rule.plugins.transformer.value.ConstantTransformer
import org.silkframework.rule.vocab._
import org.silkframework.rule._
import org.silkframework.runtime.activity.UserContext
import org.silkframework.runtime.plugin.{ClassPluginDescription, PluginRegistry}
import org.silkframework.runtime.serialization._
import org.silkframework.runtime.templating.{SimpleSubstitutionTemplateEngine, TemplateVariable, TemplateVariables, VariableScope}
import org.silkframework.runtime.validation.{BadUserInputException, ValidationError, ValidationException}
import org.silkframework.util.ConfigTestTrait
import org.silkframework.execution.report.{EntitySample, SampleEntities, SampleEntitiesSchema}
import org.silkframework.rule.execution.TransformReport
import org.silkframework.rule.execution.TransformReport.{RuleError, RuleResult}
import org.silkframework.serialization.json.ExecutionReportSerializers.{ExecutionReportJsonFormat, TransformReportJsonFormat, WorkflowExecutionReportJsonFormat}
import org.silkframework.serialization.json.ReportDetail
import org.silkframework.serialization.json.JsonSerializers._
import org.silkframework.serialization.json.WorkflowSerializers._
import org.silkframework.serialization.json.InputJsonSerializer.InputJsonFormat
import org.silkframework.serialization.json.{InputJsonSerializer, JsonFormat, JsonSerialization}
import org.silkframework.util.Identifier
import org.silkframework.workspace.activity.transform.VocabularyCacheValue
import org.silkframework.serialization.json.WorkflowSerializers._
import org.silkframework.execution.{ExecutionReport, OperationType, SimpleExecutionReport}
import org.silkframework.workspace.activity.workflow.{Workflow, WorkflowExecutionReport, WorkflowTaskReport, WorkflowTest}
import org.silkframework.workspace.activity.workflow.WorkflowTest.{DS_A1, OUTPUT, testWorkflow}
import org.silkframework.workspace.activity.workflow.WorkflowTest.{DS_A1, OUTPUT, testWorkflow}
import org.silkframework.workspace.activity.workflow.{WorkflowExecutionReport, WorkflowTest}
import org.silkframework.workspace.annotation.{StickyNote, UiAnnotations}
import play.api.libs.json.{JsArray, JsNull, JsObject, JsString, JsValue, Json}

import scala.reflect.ClassTag

class JsonSerializersTest  extends AnyFlatSpec with Matchers with ConfigTestTrait {

  // Use the dependency-free substitution engine, so that parameter templates can be evaluated in this module's tests.
  override def propertyMap: Map[String, Option[String]] = Map(
    "config.variables.engine" -> Some(SimpleSubstitutionTemplateEngine.id)
  )

  "ExecutionReport" should "round-trip an explicit title" in {
    val report: ExecutionReport = SimpleExecutionReport(
      task = PlainTask("dataset", WorkflowTest.testWorkflow),
      title = Some("Read LineItem at /items from Orders dataset"),
      isDone = true
    )

    JsonSerialization.fromJson[ExecutionReport](JsonSerialization.toJson(report)) shouldBe report
  }

  "JsonDatasetSpecFormat" should "serialize JsonTaskFormats" in {
    PluginRegistry.registerPlugin(classOf[SomeDatasetPlugin])
    verify(new DatasetSpec(SomeDatasetPlugin("stringValue", 6.0)))
  }

  val mime = "application/json"
  private implicit val readContext: ReadContext = TestReadContext()
  private implicit val writeContext: WriteContext[Any] = TestWriteContext[Any]()

  private def verify[T: ClassTag](value: T) = {
    val format = Serialization.formatForMime[T](mime)
    val serialized = format.toString(value, mime)
    val deserialized = format.fromString(serialized, mime)
    value should be (deserialized)
  }

  private def toJsonString[T: ClassTag](value: T): String = {
    val format = Serialization.formatForMime[T](mime)
    format.toString(value, mime)
  }

  "MappingTargetJsonFormat" should "serialize MappingTarget" in {
    val mappingTarget = MappingTarget("http://dot.com/prop", ValueType.URI, isBackwardProperty = true)
    verify(mappingTarget)
  }

  "DatasetSelectionJsonFormat" should "round-trip a blank dataset selection" in {
    implicit val jsonWriteContext: WriteContext[JsValue] = TestWriteContext[JsValue]()
    val json = DatasetSelectionJsonFormat.write(DatasetSelection.empty)
    (json \ "inputId").as[String] shouldBe ""
    DatasetSelectionJsonFormat.read(json).inputTaskId shouldBe None
  }

  it should "read a dataset selection with a missing inputId field" in {
    val json = Json.obj("typeUri" -> "", "restriction" -> "")
    DatasetSelectionJsonFormat.read(json).inputTaskId shouldBe None
  }

  "TransformSpecJsonFormat" should "round-trip a transform spec with a blank input" in {
    verify(TransformSpec())
  }

  "LinkSpecJsonFormat" should "round-trip a link spec with blank inputs" in {
    verify(LinkSpec())
  }

  "VocabularyCacheValue" should "be serializable to JSON" in {
    val vocClass = VocabularyClass(GenericInfo("http://class"), Seq("http://parentClass"))
    val vocabularyCacheValue = new VocabularyCacheValue(Seq(
      Vocabulary(
        GenericInfo("http://vocUri", Some("Voc label"), Some("Voc description"), Seq("voc alt label")),
        Seq(vocClass),
        Seq(VocabularyProperty(GenericInfo("http://property"), DatatypePropertyType, Some(vocClass), Some(vocClass)))
      )
    ), Some(System.currentTimeMillis()))
    val json = Json.parse(toJsonString(vocabularyCacheValue))
    (json \ VocabularyCacheValueJsonFormat.VOCABULARIES \ VocabularyJsonFormat.CLASSES \\ GenericInfoJsonFormat.LABEL).
        headOption.map(_.as[String]) shouldBe vocClass.info.label
  }

  "RuleLayout" should "be serializable to and from JSON" in {
    val layout = RuleLayout(
      Map(
        "nodeA" -> NodePosition(1, 2),
        "nodeB" -> NodePosition(3, 4, Some(10), None),
        "nodeC" -> NodePosition(5, 6, None, Some(10)),
        "nodeD" -> NodePosition(7, 8, Some(100), Some(200))
      )
    )
    testSerialization(layout)
  }

  private val stickyNote = StickyNote(
    "sticky ID",
    "content with\nnew\n\nlines",
    "#fff",
    NodePosition(3, 6, 20, 24)
  )

  "UiAnnotations" should "serialize to and from JSON" in {
    testSerialization(UiAnnotations(Seq(stickyNote, stickyNote.copy(id = "other Id"))))
  }

  "Workflows" should "serialize to and from JSON" in {
    val workflow = testWorkflow.copy(
      replaceableInputs = Seq(DS_A1),
      replaceableOutputs = Seq(OUTPUT)
    )
    testSerialization(workflow)
  }

  it should "drop stale replaceable dataset IDs of removed datasets when deserializing" in {
    // Clients like the workflow editor may still send IDs of datasets that were removed from the workflow
    val staleJson = JsonSerialization.toJson(testWorkflow).as[JsObject].deepMerge(
      Json.obj("parameters" -> Json.obj(
        "replaceableInputs" -> Seq(DS_A1, "removedDataset"),
        "replaceableOutputs" -> Seq(OUTPUT, "removedDataset"))))
    val workflow = JsonSerialization.fromJson[Workflow](staleJson)
    workflow.replaceableInputs.taskIds shouldBe Seq(DS_A1)
    workflow.replaceableOutputs.taskIds shouldBe Seq(OUTPUT)
  }

  "WorkflowExecutionReport" should "serialize auth diagnostics as a JSON object" in {
    val authDiagnostics = Json.obj(
      "scope" -> "read",
      "refreshTokenPresent" -> true
    )
    val report = WorkflowExecutionReport(
      task = PlainTask("workflowReport", WorkflowTest.testWorkflow),
      authDiagnostics = Some(Json.stringify(authDiagnostics))
    )

    val reportJson = JsonSerialization.toJson(report)
    (reportJson \ "authDiagnostics").as[JsObject] shouldBe authDiagnostics

    val roundTrip = JsonSerialization.fromJson[WorkflowExecutionReport](reportJson)
    roundTrip shouldBe report
  }

  it should "round-trip workflow-level warnings" in {
    val report = WorkflowExecutionReport(
      task = PlainTask("workflowReport", WorkflowTest.testWorkflow),
      workflowWarnings = Seq("Dataset 'output' is cleared without a defined execution order.")
    )

    val reportJson = JsonSerialization.toJson(report)
    val roundTrip = JsonSerialization.fromJson[WorkflowExecutionReport](reportJson)
    roundTrip shouldBe report
  }

  "WorkflowExecutionReport (slim)" should "recurse into nested-workflow sub-reports without embedding task definitions" in {
    implicit val jsonWriteContext: WriteContext[play.api.libs.json.JsValue] =
      TestWriteContext[play.api.libs.json.JsValue]()

    // Parent workflow -> nested child workflow -> one leaf node.
    val leafReport = SimpleExecutionReport(
      task = PlainTask("leaf", WorkflowTest.testWorkflow), entityCount = 5, isDone = true,
      operationDesc = "entities written")
    val nestedWorkflowReport = WorkflowExecutionReport(
      task = PlainTask("childWf", WorkflowTest.testWorkflow),
      taskReports = IndexedSeq(WorkflowTaskReport(nodeId = "leaf", report = leafReport)),
      isDone = true)
    val parentReport = WorkflowExecutionReport(
      task = PlainTask("parentWf", WorkflowTest.testWorkflow),
      taskReports = IndexedSeq(WorkflowTaskReport(nodeId = "childWf", report = nestedWorkflowReport)),
      isDone = true)

    val slimJson = WorkflowExecutionReportJsonFormat.write(parentReport, ReportDetail.Compact)

    val childNode = (slimJson \ "taskReports")(0)
    (childNode \ "nodeId").as[String] shouldBe "childWf"
    // The nested workflow's own per-node reports must survive the compact form.
    val leafNode = (childNode \ "taskReports")(0)
    (leafNode \ "nodeId").as[String] shouldBe "leaf"
    (leafNode \ "entityCount").as[Int] shouldBe 5
    // Compact form must not embed the full task definition at any level.
    Json.stringify(slimJson) should not include "\"parameters\""
  }

  it should "omit auth diagnostics in the slim form unless the run failed" in {
    implicit val jsonWriteContext: WriteContext[play.api.libs.json.JsValue] =
      TestWriteContext[play.api.libs.json.JsValue]()
    val report = WorkflowExecutionReport(
      task = PlainTask("workflowReport", WorkflowTest.testWorkflow),
      authDiagnostics = Some("""{"scope":"read"}"""))

    (WorkflowExecutionReportJsonFormat.write(report, ReportDetail.Compact) \ "authDiagnostics").toOption shouldBe empty
    (WorkflowExecutionReportJsonFormat.write(report.copy(error = Some("auth failed")), ReportDetail.Compact) \ "authDiagnostics").isDefined shouldBe true
    (WorkflowExecutionReportJsonFormat.write(report, ReportDetail.Full) \ "authDiagnostics").isDefined shouldBe true
  }

  it should "keep only node reports with errors or warnings at the IssueNodesOnly detail level" in {
    implicit val jsonWriteContext: WriteContext[play.api.libs.json.JsValue] =
      TestWriteContext[play.api.libs.json.JsValue]()
    val task = PlainTask("wf", WorkflowTest.testWorkflow)
    def node(nodeId: String, report: org.silkframework.execution.ExecutionReport) = WorkflowTaskReport(nodeId, report)
    // A nested workflow whose only child failed with an error (no warnings) must survive the filter.
    val nestedWithFailingChild = WorkflowExecutionReport(task,
      taskReports = IndexedSeq(node("innerFailing", SimpleExecutionReport(task, error = Some("inner boom"), isDone = true))), isDone = true)
    val nestedAllClean = WorkflowExecutionReport(task,
      taskReports = IndexedSeq(node("innerClean", SimpleExecutionReport(task, isDone = true))), isDone = true)
    val report = WorkflowExecutionReport(task, taskReports = IndexedSeq(
      node("clean", SimpleExecutionReport(task, isDone = true)),
      node("failing", SimpleExecutionReport(task, error = Some("boom"), isDone = true)),
      node("warning", SimpleExecutionReport(task, warnings = Seq("something happened"), isDone = true)),
      node("nestedWithFailingChild", nestedWithFailingChild),
      node("nestedAllClean", nestedAllClean)), isDone = true)

    val json = WorkflowExecutionReportJsonFormat.write(report, ReportDetail.IssueNodesOnly)
    val keptNodes = (json \ "taskReports").as[play.api.libs.json.JsArray].value.map(n => (n \ "nodeId").as[String])
    keptNodes shouldBe Seq("failing", "warning", "nestedWithFailingChild")
    // The surviving nested node recursively keeps only its failing child, and no samples anywhere.
    (((json \ "taskReports")(2) \ "taskReports")(0) \ "nodeId").as[String] shouldBe "innerFailing"
    Json.stringify(json) should not include "outputEntitiesSample"
  }

  "TransformReport (slim)" should "keep rule error messages but drop their stacktraces" in {
    implicit val jsonWriteContext: WriteContext[play.api.libs.json.JsValue] =
      TestWriteContext[play.api.libs.json.JsValue]()
    val report = TransformReport(
      task = PlainTask("transform", TransformSpec.empty),
      entityCount = 5,
      entityErrorCount = 1,
      ruleResults = Map(Identifier("rule1") -> RuleResult(
        errorCount = 1,
        sampleErrors = IndexedSeq(RuleError("urn:entity:1", Seq(Seq("some value")), "not a valid Integer", None, Some(new RuntimeException("boom")))))),
      isDone = true)

    val slimJson = Json.stringify(TransformReportJsonFormat.write(report, ReportDetail.Compact))
    slimJson should include ("not a valid Integer")
    slimJson should not include "stacktrace"
    Json.stringify(TransformReportJsonFormat.write(report, ReportDetail.Full)) should include ("stacktrace")
  }

  // A rule that fails usually fails the same way for every entity; ten verbatim repetitions say no more
  // than the first one plus a count.
  it should "collapse repeated rule error messages into one entry with an occurrence count" in {
    implicit val jsonWriteContext: WriteContext[play.api.libs.json.JsValue] =
      TestWriteContext[play.api.libs.json.JsValue]()
    val repeated = (44 to 53).map(i =>
      RuleError(s"urn:entity:$i", Seq(Seq(s"value $i")), "The URI pattern did not generate any URI.", None, None))
    val distinct = RuleError("urn:entity:99", Seq(Seq("other")), "Not a valid Integer.", None, None)
    val report = TransformReport(
      task = PlainTask("transform", TransformSpec.empty),
      entityCount = 100,
      entityErrorCount = 51,
      ruleResults = Map(Identifier("uriR") -> RuleResult(errorCount = 51, sampleErrors = (repeated :+ distinct).toIndexedSeq)),
      isDone = true)

    val sampleErrors = (TransformReportJsonFormat.write(report, ReportDetail.Compact) \\ "sampleErrors").head.as[JsArray].value
    sampleErrors should have size 2
    // The total is still reported by errorCount; the count here says how many samples shared the message.
    (sampleErrors.head \ "error").as[String] shouldBe "The URI pattern did not generate any URI."
    (sampleErrors.head \ "entity").as[String] shouldBe "urn:entity:44"
    (sampleErrors.head \ "sampledOccurrences").as[Int] shouldBe 10
    // The collapsed entry lists every distinct failing value, so it cannot hide further defective formats.
    val sampledValues = (sampleErrors.head \ "sampledValues").as[Seq[Seq[Seq[String]]]]
    sampledValues should have size 10
    sampledValues.head shouldBe Seq(Seq("value 44"))
    sampledValues.last shouldBe Seq(Seq("value 53"))
    // A message seen once carries no count and no value list.
    (sampleErrors(1) \ "error").as[String] shouldBe "Not a valid Integer."
    (sampleErrors(1) \ "sampledOccurrences").toOption shouldBe empty
    (sampleErrors(1) \ "sampledValues").toOption shouldBe empty

    // The verbose report is never collapsed: every sample stays.
    val full = (TransformReportJsonFormat.write(report, ReportDetail.Full) \\ "sampleErrors").head.as[JsArray].value
    full should have size 11
  }

  "ExecutionReport (slim)" should "drop output samples of dataset read reports and truncate long sample values" in {
    implicit val jsonWriteContext: WriteContext[play.api.libs.json.JsValue] =
      TestWriteContext[play.api.libs.json.JsValue]()
    val longValue = "x" * 500
    val samples = Seq(SampleEntities(Seq(EntitySample("urn:entity:1", IndexedSeq(Seq(longValue)))), SampleEntitiesSchema.empty))
    def report(operationType: OperationType) = SimpleExecutionReport(
      task = PlainTask("someTask", WorkflowTest.testWorkflow),
      isDone = true, entityCount = 5, operation = Some(operationType.id),
      sampleOutputEntities = samples, operationType = operationType)

    // Samples of read reports echo the read source entities -> dropped in the slim form.
    val readJson = ExecutionReportJsonFormat.serializeBasicValues(report(OperationType.Read), ReportDetail.Compact)
    (readJson \ "outputEntitiesSample").toOption shouldBe empty
    // Other reports keep their samples, but values are truncated to 200 chars + ellipsis.
    val writeJson = ExecutionReportJsonFormat.serializeBasicValues(report(OperationType.Write), ReportDetail.Compact)
    val slimValue = (((writeJson \ "outputEntitiesSample")(0) \ "entities")(0) \ "values")(0)(0).as[String]
    slimValue shouldBe ("x" * 200 + "…")
    // The sample-free level drops them entirely.
    val noSamplesJson = ExecutionReportJsonFormat.serializeBasicValues(report(OperationType.Write), ReportDetail.CompactWithoutSamples)
    (noSamplesJson \ "outputEntitiesSample").toOption shouldBe empty
    // The verbose report keeps the full value.
    val fullJson = ExecutionReportJsonFormat.serializeBasicValues(report(OperationType.Write))
    ((((fullJson \ "outputEntitiesSample")(0) \ "entities")(0) \ "values")(0)(0)).as[String] shouldBe longValue
  }

  it should "omit absent titles and preserve explicit titles" in {
    implicit val jsonWriteContext: WriteContext[play.api.libs.json.JsValue] =
      TestWriteContext[play.api.libs.json.JsValue]()
    val untitledReport = SimpleExecutionReport(task = PlainTask("someTask", WorkflowTest.testWorkflow))
    val titledReport = untitledReport.copy(title = Some("Wrote 7 entities to 'Output Transform Person JSON'"))

    (ExecutionReportJsonFormat.serializeBasicValues(untitledReport, ReportDetail.Compact) \ "title").toOption shouldBe empty
    (ExecutionReportJsonFormat.serializeBasicValues(titledReport, ReportDetail.Compact) \ "title").as[String] shouldBe titledReport.title.get
  }

  it should "round-trip the operation type through the verbose format" in {
    implicit val jsonWriteContext: WriteContext[play.api.libs.json.JsValue] =
      TestWriteContext[play.api.libs.json.JsValue]()
    def report(operationType: OperationType) = SimpleExecutionReport(
      task = PlainTask("someTask", WorkflowTest.testWorkflow),
      isDone = true, entityCount = 5, operation = Some(operationType.id), operationType = operationType)

    for(operationType <- OperationType.values) {
      val fullJson = ExecutionReportJsonFormat.write(report(operationType))
      (fullJson \ "operationType").as[String] shouldBe operationType.id
      ExecutionReportJsonFormat.read(fullJson).operationType shouldBe operationType
    }
    // Reports without the field (e.g. persisted before its introduction) default to Process.
    val legacyJson = ExecutionReportJsonFormat.write(report(OperationType.Read)) - "operationType"
    ExecutionReportJsonFormat.read(legacyJson).operationType shouldBe OperationType.Process
  }

  "TaskJsonFormat" should "resolve parameter templates against the task's own execution variables" in {
    PluginRegistry.unregisterPlugin(classOf[SomeDatasetPlugin])
    PluginRegistry.registerPlugin(classOf[SomeDatasetPlugin])
    val pluginId = ClassPluginDescription(classOf[SomeDatasetPlugin]).id.toString
    val executionVariables = TemplateVariables(Seq(
      TemplateVariable("param1Value", "valueFromVariable", None, None, isSensitive = false, VariableScope.execution)))
    val taskJson = Json.obj(
      "id" -> "taskWithExecutionVariables",
      "executionVariables" -> JsonSerialization.toJson(executionVariables),
      "data" -> Json.obj(
        "taskType" -> "Dataset",
        "type" -> pluginId,
        "parameters" -> Json.obj("param2" -> "6.0"),
        "templates" -> Json.obj("param1" -> "{{execution.param1Value}}")
      )
    )
    // The read context does not provide any execution variables — they must be seeded from the task payload itself.
    val task = JsonSerialization.fromJson[Task[TaskSpec]](taskJson)
    task.data.asInstanceOf[DatasetSpec[Dataset]].plugin.asInstanceOf[SomeDatasetPlugin].param1 shouldBe "valueFromVariable"
    task.executionVariables.variables.map(_.name) shouldBe Seq("param1Value")
  }

  "DatasetTaskJsonFormat and TransformTaskJsonFormat" should "preserve execution variables" in {
    PluginRegistry.unregisterPlugin(classOf[SomeDatasetPlugin])
    PluginRegistry.registerPlugin(classOf[SomeDatasetPlugin])
    val executionVariables = TemplateVariables(Seq(
      TemplateVariable("myVar", "some value", None, None, isSensitive = false, VariableScope.execution)))

    val datasetTask = DatasetTask("datasetTask", new DatasetSpec(SomeDatasetPlugin("stringValue", 6.0)), executionVariables = executionVariables)
    JsonSerialization.fromJson[DatasetTask](JsonSerialization.toJson(datasetTask)).executionVariables shouldBe executionVariables

    val transformTask = TransformTask("transformTask", TransformSpec.empty, executionVariables = executionVariables)
    JsonSerialization.fromJson[TransformTask](JsonSerialization.toJson(transformTask)).executionVariables shouldBe executionVariables
  }

  "RuleBlockSpec" should "be serializable to and from JSON via TaskSpec dispatch" in {
    val ruleBlockSpec: TaskSpec = RuleBlockSpec(
      RuleBlockModel(
        ports = IndexedSeq(
          RuleBlockPort(
            id = "firstInput",
            label = "First input",
            description = "Used in the main branch.",
            displayOrder = 0
          ),
          RuleBlockPort(
            id = "secondInput",
            label = "Second input",
            description = "Deprecated fallback.",
            displayOrder = 1,
            deprecated = true
          )
        ),
        inputExamples = IndexedSeq(
          RuleBlockInputExample(
            id = "example-1",
            label = Some("Primary example"),
            inputs = Map(
              Identifier("firstInput") -> Seq("value 1", "value 2"),
              Identifier("secondInput") -> Seq("fallback")
            )
          )
        ),
        operator = Some(TransformInput(id = "rootTransform", transformer = ConstantTransformer("constant result"))),
        layout = RuleLayout(Map("rootTransform" -> NodePosition(10, 20, Some(120), Some(60)))),
        uiAnnotations = UiAnnotations(Seq(stickyNote))
      )
    )

    testSerialization(ruleBlockSpec)
  }

  it should "name the port and the attribute that a rule block port is missing" in {
    def errorOf(ports: JsObject*): String = {
      val json = Json.obj(TASKTYPE -> TASK_TYPE_RULE_BLOCK, PARAMETERS -> Json.obj("ruleBlockModel" -> Json.obj("ports" -> ports)))
      (the[BadUserInputException] thrownBy JsonSerialization.fromJson[RuleBlockSpec](json)).getMessage
    }
    errorOf(Json.obj(ID -> "port", "label" -> "Port")) shouldBe "The rule block model JSON is invalid. At 'ports[0].displayOrder': attribute is missing"
    errorOf(Json.obj(ID -> "port", "displayOrder" -> 1)) shouldBe "The rule block model JSON is invalid. At 'ports[0].label': attribute is missing"
    errorOf(Json.obj(ID -> "port", "label" -> "", "displayOrder" -> 1)) should include ("At 'ports[0].label': must not be empty")
    errorOf(Json.obj(ID -> "port", "label" -> "Port", "displayOrder" -> "1")) should include ("At 'ports[0].displayOrder': attribute must be a number")
    // Fixing one missing attribute per round trip is what makes authoring a rule block expensive
    val all = errorOf(Json.obj(ID -> "barePort"), Json.obj(ID -> "missingLabelPort", "displayOrder" -> 2))
    all should include ("At 'ports[0].label': attribute is missing")
    all should include ("At 'ports[0].displayOrder': attribute is missing")
    all should include ("At 'ports[1].label': attribute is missing")
  }

  it should "reject an unknown input type by name instead of failing with a MatchError" in {
    implicit val readContext: ReadContext = ReadContext.empty
    val ex = the[BadUserInputException] thrownBy {
      InputJsonSerializer.InputJsonFormat.read(Json.obj("type" -> "portInput", ID -> "in1"))
    }
    ex.getMessage shouldBe "The operator JSON is invalid. At 'type': unknown operator type 'portInput'. " +
      "Expected one of: pathInput, transformInput, inputPortInput, ruleBlockInput"
  }

  it should "default the target valueType of an object mapping to a URI" in {
    val json =
      Json.obj(
        TYPE -> "object",
        ID -> "vendor",
        "sourcePath" -> "vendor",
        "mappingTarget" -> Json.obj(URI -> "https://ex.org/vendor"),
        "rules" -> Json.obj("typeRules" -> JsArray(), "propertyRules" -> JsArray())
      )

    val rule = JsonSerialization.fromJson[TransformRule](json).asInstanceOf[ObjectMapping]
    rule.target.get.valueType shouldBe ValueType.URI
  }

  it should "default the target valueType of a value mapping to a string" in {
    val json =
      Json.obj(
        TYPE -> "direct",
        ID -> "name",
        "sourcePath" -> "name",
        "mappingTarget" -> Json.obj(URI -> "https://ex.org/name")
      )

    val rule = JsonSerialization.fromJson[TransformRule](json).asInstanceOf[DirectMapping]
    rule.target.get.valueType shouldBe ValueType.STRING
  }

  it should "not keep an inputId equal to the rule id of a value mapping, as simplify does not" in {
    def direct(inputId: String): DirectMapping = {
      JsonSerialization.fromJson[TransformRule](Json.obj(TYPE -> "direct", ID -> "name", "sourcePath" -> "name",
        "mappingTarget" -> Json.obj(URI -> "https://ex.org/name"), "inputId" -> inputId)).asInstanceOf[DirectMapping]
    }
    direct("name").inputId shouldBe None
    direct("namePath").inputId.map(_.toString) shouldBe Some("namePath")
  }

  it should "default the target valueType of a root mapping rule to a URI" in {
    val json =
      Json.obj(
        TYPE -> "root",
        ID -> "root",
        "mappingTarget" -> Json.obj(URI -> "https://ex.org/root"),
        "rules" -> Json.obj("typeRules" -> JsArray(), "propertyRules" -> JsArray())
      )

    val rule = JsonSerialization.fromJson[RootMappingRule](json)
    rule.mappingTarget.valueType shouldBe ValueType.URI
  }
  it should "default omitted typeRules and propertyRules of a nested rules object to empty" in {
    val json =
      Json.obj(
        TYPE -> "object",
        ID -> "vendor",
        "sourcePath" -> "vendor",
        "mappingTarget" -> Json.obj(URI -> "https://ex.org/vendor"),
        "rules" -> Json.obj()
      )

    val rule = JsonSerialization.fromJson[TransformRule](json).asInstanceOf[ObjectMapping]
    rule.rules.uriRule shouldBe None
    rule.rules.typeRules shouldBe empty
    rule.rules.propertyRules shouldBe empty
  }

  "TransformRuleJsonFormat" should "not derive a rule id that an earlier rule of the same read claimed explicitly" in {
    implicit val readContext: ReadContext = TestReadContext()
    def directRule(fields: (String, play.api.libs.json.Json.JsValueWrapper)*) =
      JsonSerialization.fromJson[TransformRule](Json.obj(fields: _*))

    val explicit = directRule(TYPE -> "direct", ID -> "name", "sourcePath" -> "givenName",
      "mappingTarget" -> Json.obj(URI -> "https://ex.org/name"))
    // No id: the default derived from the target's local name is taken, so it must give way.
    val derived = directRule(TYPE -> "direct", "sourcePath" -> "familyName",
      "mappingTarget" -> Json.obj(URI -> "https://ex.org/name"))

    explicit.id.toString shouldBe "name"
    derived.id.toString shouldBe "name1"
  }

  private val lowerCaseOperator = Json.obj(TYPE -> "transformInput", ID -> "lc", "function" -> "lowerCase", "parameters" -> Json.obj(),
    "inputs" -> Json.arr(Json.obj(TYPE -> "pathInput", ID -> "p", "path" -> "name")))

  private def directRuleJson(target: JsObject): JsObject = Json.obj(TYPE -> "direct", ID -> "name", "sourcePath" -> "name", "mappingTarget" -> target)

  it should "reject a 'complex' rule without mappingTarget instead of reading it as the URI rule" in {
    implicit val readContext: ReadContext = TestReadContext()
    val complexWithoutTarget = Json.obj(TYPE -> "complex", ID -> "lowerName", "operator" -> lowerCaseOperator)

    val ex = the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](complexWithoutTarget)
    ex.getMessage should include ("At 'mappingTarget': attribute is missing")
    ex.getMessage should include ("'complexUri'")
    // The path leads to the nested rule
    val nested = the[BadUserInputException] thrownBy JsonSerialization.fromJson[MappingRules](
      Json.obj("propertyRules" -> Json.arr(complexWithoutTarget)))
    nested.getMessage should include ("At 'propertyRules[0].mappingTarget'")
    // An explicit null is no target either
    a[BadUserInputException] should be thrownBy JsonSerialization.fromJson[TransformRule](complexWithoutTarget + ("mappingTarget" -> JsNull))
    JsonSerialization.fromJson[TransformRule](complexWithoutTarget + (TYPE -> JsString("complexUri"))) shouldBe a[ComplexUriMapping]
  }

  it should "write a complex rule without target as 'complexUri'" in {
    val uriRule = PatternUriMapping("uri", "urn:person:{id}").asComplexMapping
    val json = JsonSerialization.toJson[TransformRule](uriRule)
    (json \ TYPE).as[String] shouldBe "complexUri"
    JsonSerialization.fromJson[TransformRule](json)(TransformRuleJsonFormat, TestReadContext()) shouldBe a[ComplexUriMapping]
  }

  it should "name a missing operator and an unknown rule type with their JSON path" in {
    implicit val readContext: ReadContext = ReadContext.empty
    val target = Json.obj(URI -> "https://ex.org/name")
    for (rule <- Seq(Json.obj(TYPE -> "complex", ID -> "r", "mappingTarget" -> target), Json.obj(TYPE -> "complexUri", ID -> "r"))) {
      val ex = the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](rule)
      ex.getMessage should include ("At 'operator': attribute is missing")
    }
    val unknown = the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](Json.obj(TYPE -> "Direct", ID -> "r"))
    unknown.getMessage should include ("At 'type': unknown mapping rule type 'Direct'")
    unknown.getMessage should include ("direct")
    // A rule that is read as a fixed type must not name another one
    val wrongType = the[BadUserInputException] thrownBy JsonSerialization.fromJson[MappingRules](
      Json.obj("typeRules" -> Json.arr(Json.obj(TYPE -> "direct", "typeUri" -> "urn:type:Person"))))
    wrongType.getMessage should include ("At 'typeRules[0].type': must be 'type'")
  }

  it should "reject an unknown and the outdated auto-detect value type" in {
    implicit val readContext: ReadContext = TestReadContext()
    for (nodeType <- Seq("TextValueType", ValueType.OUTDATED_AUTO_DETECT_ID)) {
      val ex = the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](
        directRuleJson(Json.obj(URI -> "urn:prop:name", "valueType" -> Json.obj("nodeType" -> nodeType))))
      ex.getMessage should include (s"At 'mappingTarget.valueType.nodeType': unknown value type '$nodeType'")
      ex.getMessage should include ("StringValueType")
      ex.getMessage should not include s"${ValueType.OUTDATED_AUTO_DETECT_ID},"
    }
    val noLang = the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](
      directRuleJson(Json.obj(URI -> "urn:prop:name", "valueType" -> Json.obj("nodeType" -> ValueType.LANGUAGE_VALUE_TYPE_ID))))
    noLang.getMessage should include ("At 'mappingTarget.valueType.lang': attribute is missing")
  }

  it should "reject a language tag and a datatype URI of a value type that does not use them" in {
    implicit val readContext: ReadContext = TestReadContext()
    def errorOf(valueType: JsObject): String = {
      (the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](
        directRuleJson(Json.obj(URI -> "urn:prop:name", "valueType" -> valueType)))).getMessage
    }
    errorOf(Json.obj("nodeType" -> "StringValueType", "lang" -> "de")) should include (
      "At 'mappingTarget.valueType.lang': attribute is not used by value type 'StringValueType', only by 'LanguageValueType'")
    errorOf(Json.obj("nodeType" -> ValueType.LANGUAGE_VALUE_TYPE_ID, "lang" -> "de", URI -> "urn:type:custom")) should include (
      "At 'mappingTarget.valueType.uri': attribute is not used by value type 'LanguageValueType', only by 'CustomValueType'")
    // A null is an absent value
    JsonSerialization.fromJson[TransformRule](
      directRuleJson(Json.obj(URI -> "urn:prop:name", "valueType" -> Json.obj("nodeType" -> "StringValueType", "lang" -> JsNull, URI -> JsNull))))
  }

  it should "reject a boolean that is sent as a string" in {
    implicit val readContext: ReadContext = TestReadContext()
    val ex = the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](
      directRuleJson(Json.obj(URI -> "urn:prop:name", "isAttribute" -> "true")))
    ex.getMessage should include ("At 'mappingTarget.isAttribute': attribute must be a boolean")
  }

  it should "read the nulls that were written before absent values were omitted" in {
    implicit val readContext: ReadContext = TestReadContext()
    val json = Json.obj(TYPE -> "object", ID -> "nested", "sourcePath" -> "nested", "mappingTarget" -> JsNull,
      "rules" -> Json.obj("uriRule" -> JsNull, "typeRules" -> JsArray(), "propertyRules" -> JsArray()), "metadata" -> Json.obj())
    val rule = JsonSerialization.fromJson[TransformRule](json).asInstanceOf[ObjectMapping]
    rule.target shouldBe None
    rule.rules.uriRule shouldBe None
    val written = JsonSerialization.toJson[TransformRule](rule).as[JsObject]
    written.keys should not contain "mappingTarget"
    (written \ "rules").as[JsObject].keys should not contain "uriRule"
  }

  it should "ignore the read-only sourcePaths of a complex rule" in {
    implicit val readContext: ReadContext = TestReadContext()
    val json = Json.obj(TYPE -> "complex", ID -> "lowerName", "operator" -> lowerCaseOperator, "sourcePaths" -> Json.arr("other"),
      "mappingTarget" -> Json.obj(URI -> "urn:prop:name"))
    val rule = JsonSerialization.fromJson[TransformRule](json)
    (JsonSerialization.toJson[TransformRule](rule) \ "sourcePaths").as[Seq[String]] shouldBe Seq("name")
  }

  it should "reject unknown attributes and name them with the valid ones" in {
    implicit val readContext: ReadContext = TestReadContext()
    def errorOf(json: JsObject): String = {
      (the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](json)).getMessage
    }
    val target = Json.obj(URI -> "urn:prop:name")
    errorOf(directRuleJson(target) + ("targetProperty" -> JsString("urn:prop:other"))) shouldBe
      "The mapping rule JSON is invalid. unknown attribute(s): targetProperty. " +
        "Valid attributes of type 'direct' are: id, inputId, mappingTarget, metadata, sourcePath, type."
    // An attribute of another rule type
    errorOf(complexRuleJson(lowerCaseOperator) + ("sourcePath" -> JsString("name"))) should include (
      "unknown attribute(s): sourcePath. Valid attributes of type 'complex' are: id, layout, mappingTarget, metadata, operator, sourcePaths, type, uiAnnotations.")
    errorOf(directRuleJson(target + ("propertyUri" -> JsString("urn:prop:other")))) should include (
      "At 'mappingTarget': unknown attribute(s): propertyUri. Valid attributes are: isAttribute, isBackwardProperty, uri, valueType.")
    errorOf(directRuleJson(target + ("valueType" -> Json.obj("nodeType" -> "StringValueType", "language" -> "en")))) should include (
      "At 'mappingTarget.valueType': unknown attribute(s): language. Valid attributes are: lang, nodeType, uri.")
    errorOf(directRuleJson(target) + ("metadata" -> Json.obj("label" -> "Name", "comment" -> "A name"))) should include (
      "At 'metadata': unknown attribute(s): comment.")
    val objectRule = Json.obj(TYPE -> "object", ID -> "nested", "sourcePath" -> "nested")
    errorOf(objectRule + ("rules" -> Json.obj("valueRules" -> JsArray()))) should include (
      "At 'rules': unknown attribute(s): valueRules. Valid attributes are: propertyRules, typeRules, uriRule.")
    val child = directRuleJson(target) + ("targetProperty" -> JsString("urn:prop:other"))
    errorOf(objectRule + ("rules" -> Json.obj("propertyRules" -> Json.arr(child)))) should include (
      "At 'rules.propertyRules[0]': unknown attribute(s): targetProperty.")
  }

  private def complexRuleJson(operator: JsObject): JsObject = {
    Json.obj(TYPE -> "complex", ID -> "rule", "operator" -> operator, "mappingTarget" -> Json.obj(URI -> "urn:prop:name"))
  }

  private def transformJson(function: String, fields: (String, Json.JsValueWrapper)*): JsObject = {
    Json.obj(TYPE -> "transformInput", ID -> "transform", "function" -> function, "inputs" -> Json.arr(), "parameters" -> Json.obj()) ++ Json.obj(fields: _*)
  }

  "Operator tree JSON" should "name a structural error in a nested operator with its JSON path" in {
    implicit val readContext: ReadContext = TestReadContext()
    def errorOf(operator: JsObject): String = {
      (the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](complexRuleJson(operator))).getMessage
    }
    val pathWithoutPath = Json.obj(TYPE -> "pathInput", ID -> "p")
    errorOf(transformJson("lowerCase", "inputs" -> Json.arr(pathWithoutPath))) should include ("At 'operator.inputs[0].path': attribute is missing")
    errorOf(transformJson("lowerCase") - "parameters") should include ("At 'operator.parameters': attribute is missing")
    errorOf(transformJson("lowerCase") - "inputs") should include ("At 'operator.inputs': attribute is missing")
    errorOf(transformJson("lowerCase") - ID) should include ("At 'operator.id': attribute is missing")
    errorOf(transformJson("lowerCase", "inputs" -> Json.arr(Json.obj(ID -> "p", "path" -> "name")))) should include ("At 'operator.inputs[0].type': attribute is missing")
    val ruleBlock = Json.obj(TYPE -> "ruleBlockInput", ID -> "block", "ruleBlockId" -> "someBlock",
      "bindings" -> Json.arr(Json.obj("portId" -> "in", "input" -> pathWithoutPath)))
    errorOf(ruleBlock) should include ("At 'operator.bindings[0].input.path': attribute is missing")
  }

  private val pathWithFunction = Json.obj(TYPE -> "pathInput", ID -> "p", "path" -> "name", "function" -> "lowerCase")

  private val unknownFunction = "unknown attribute(s): function. Valid attributes of type 'pathInput' are: id, path, type."

  it should "reject unknown attributes of an operator" in {
    implicit val readContext: ReadContext = TestReadContext()
    def errorOf(operator: JsObject): String = {
      (the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](complexRuleJson(operator))).getMessage
    }
    errorOf(pathWithFunction) should include (s"At 'operator': $unknownFunction")
    errorOf(transformJson("lowerCase", "inputs" -> Json.arr(pathWithFunction))) should include (s"At 'operator.inputs[0]': $unknownFunction")
    errorOf(transformJson("lowerCase", "plugin" -> "lowerCase")) should include (
      "At 'operator': unknown attribute(s): plugin. Valid attributes of type 'transformInput' are: function, id, inputs, parameters, templates, type.")
    val binding = Json.obj("portId" -> "in", "port" -> "in", "input" -> Json.obj(TYPE -> "pathInput", ID -> "p", "path" -> "name"))
    errorOf(Json.obj(TYPE -> "ruleBlockInput", ID -> "block", "ruleBlockId" -> "someBlock", "bindings" -> Json.arr(binding))) should include (
      "At 'operator.bindings[0]': unknown attribute(s): port. Valid attributes are: input, portId.")
  }

  it should "reject unknown attributes of an operator in a linkage rule and in a rule block" in {
    implicit val readContext: ReadContext = TestReadContext()
    val comparison = Json.obj(TYPE -> "Comparison", ID -> "compare", "weight" -> 1, "threshold" -> 0.0, "indexing" -> true, "metric" -> "equality",
      "sourceInput" -> pathWithFunction, "targetInput" -> Json.obj(TYPE -> "pathInput", ID -> "t", "path" -> "name"), "parameters" -> Json.obj())
    val linkageRule = Json.obj("operator" -> comparison, "filter" -> Json.obj(), "linkType" -> "http://www.w3.org/2002/07/owl#sameAs")
    (the[BadUserInputException] thrownBy JsonSerialization.fromJson[LinkageRule](linkageRule)).getMessage should include (unknownFunction)
    JsonSerialization.fromJson[LinkageRule](linkageRule ++ Json.obj("operator" -> (comparison + ("sourceInput" -> (pathWithFunction - "function")))))

    val ruleBlock = Json.obj("operatorTree" -> pathWithFunction)
    (the[BadUserInputException] thrownBy JsonSerialization.fromJson[RuleBlockModel](ruleBlock)).getMessage should include (unknownFunction)
    JsonSerialization.fromJson[RuleBlockModel](Json.obj("operatorTree" -> (pathWithFunction - "function")))
  }

  private def comparisonJson(fields: (String, Json.JsValueWrapper)*): JsObject = {
    def path(id: String) = Json.obj(TYPE -> "pathInput", ID -> id, "path" -> "name")
    Json.obj(TYPE -> "Comparison", ID -> "compare", "weight" -> 1, "indexing" -> true, "metric" -> "equality",
      "sourceInput" -> path("s"), "targetInput" -> path("t"), "parameters" -> Json.obj()) ++ Json.obj(fields: _*)
  }

  private def linkageRuleJson(fields: (String, Json.JsValueWrapper)*): JsObject = {
    Json.obj("filter" -> Json.obj(), "linkType" -> "http://www.w3.org/2002/07/owl#sameAs") ++ Json.obj(fields: _*)
  }

  "Linkage rule JSON" should "read the nulls that it was written with and omit absent values" in {
    implicit val readContext: ReadContext = TestReadContext()
    implicit val writeContext: WriteContext[JsValue] = TestWriteContext[JsValue]()
    val withNulls = linkageRuleJson("operator" -> JsNull, "filter" -> Json.obj("limit" -> JsNull, "unambiguous" -> JsNull), "inverseLinkType" -> JsNull)
    JsonSerialization.fromJson[LinkageRule](withNulls) shouldBe LinkageRule()
    val written = LinkageRuleJsonFormat.write(LinkageRule()).as[JsObject]
    written.keys should contain noneOf ("operator", "inverseLinkType")
    (written \ "filter").as[JsObject] shouldBe Json.obj()

    JsonSerialization.fromJson[RuleBlockModel](Json.obj("operatorTree" -> JsNull)) shouldBe RuleBlockModel.empty
    RuleBlockContentJsonFormat.write(RuleBlockModel.empty).as[JsObject].keys should not contain "operatorTree"
  }

  it should "reject numbers and booleans that are written as strings" in {
    implicit val readContext: ReadContext = TestReadContext()
    def errorOf(rule: JsObject): String = (the[BadUserInputException] thrownBy JsonSerialization.fromJson[LinkageRule](rule)).getMessage
    errorOf(linkageRuleJson("operator" -> comparisonJson("weight" -> "1"))) should include ("At 'operator.weight': attribute must be a number")
    errorOf(linkageRuleJson("operator" -> comparisonJson("threshold" -> "0.5"))) should include ("At 'operator.threshold': attribute must be a number")
    errorOf(linkageRuleJson("operator" -> comparisonJson("indexing" -> "true"))) should include ("At 'operator.indexing': attribute must be a boolean")
    errorOf(linkageRuleJson("filter" -> Json.obj("limit" -> "5"))) should include ("At 'filter.limit': attribute must be a number")
    errorOf(linkageRuleJson("excludeSelfReferences" -> "true")) should include ("At 'excludeSelfReferences': attribute must be a boolean")
  }

  it should "reject an unknown operator type and a parameter that the plugin does not have" in {
    implicit val readContext: ReadContext = TestReadContext()
    val aggregation = Json.obj(TYPE -> "Aggregation", ID -> "aggregate", "weight" -> 1, "aggregator" -> "min", "inputs" -> Json.arr(comparisonJson()))
    JsonSerialization.fromJson[LinkageRule](linkageRuleJson("operator" -> (aggregation + ("parameters" -> Json.obj())))).operator.map(_.id.toString) shouldBe Some("aggregate")

    val unknownType = the[BadUserInputException] thrownBy JsonSerialization.fromJson[LinkageRule](linkageRuleJson("operator" -> comparisonJson(TYPE -> "comparison")))
    unknownType.getMessage should include ("At 'operator.type': unknown operator type 'comparison'. Expected one of: Comparison, Aggregation")

    // The editor kept the weight and the threshold in the parameters as well
    def errorOf(operator: JsObject): ValidationError = {
      (the[ValidationException] thrownBy JsonSerialization.fromJson[LinkageRule](linkageRuleJson("operator" -> operator))).errors.head
    }
    val metricError = errorOf(comparisonJson("parameters" -> Json.obj("threshold" -> "0.5")))
    metricError.id shouldBe Some(Identifier("compare"))
    metricError.message should include ("threshold")
    val aggregatorError = errorOf(aggregation + ("parameters" -> Json.obj("weight" -> "1")))
    aggregatorError.id shouldBe Some(Identifier("aggregate"))
    aggregatorError.message should include ("weight")
  }

  it should "not generate the id of an aggregation that one of its inputs has" in {
    def aggregation(inputs: JsObject*): JsObject =
      Json.obj(TYPE -> "Aggregation", "weight" -> 1, "aggregator" -> "min", "inputs" -> inputs, "parameters" -> Json.obj())
    val operator = aggregation(aggregation(comparisonJson()) + (ID -> JsString("aggregation")))
    val rule = JsonSerialization.fromJson[LinkageRule](linkageRuleJson("operator" -> operator))
    rule.operator.toSeq.flatMap(op => op.id +: op.children.map(_.id)).map(_.toString) shouldBe Seq("aggregation1", "aggregation")
  }

  "Operator tree JSON" should "report a failing transformer and an invalid path with the operator id" in {

    implicit val readContext: ReadContext = TestReadContext()
    def errorOf(operator: JsObject): ValidationError = {
      (the[ValidationException] thrownBy JsonSerialization.fromJson[TransformRule](complexRuleJson(operator))).errors.head
    }
    errorOf(transformJson("noSuchTransformer")).id shouldBe Some(Identifier("transform"))
    errorOf(Json.obj(TYPE -> "pathInput", ID -> "p", "path" -> "name[")).id shouldBe Some(Identifier("p"))
  }

  it should "reject a parameter and a template of a parameter that the transformer does not have" in {
    implicit val readContext: ReadContext = TestReadContext()
    for(attribute <- Seq("parameters", "templates")) {
      val error = (the[ValidationException] thrownBy JsonSerialization.fromJson[Input](
        transformJson("constant", attribute -> Json.obj("valeu" -> "x")))).errors.head
      error.id shouldBe Some(Identifier("transform"))
      error.message should include ("valeu")
      error.message should include ("Valid parameters are: value")
    }
  }

  it should "no longer map a renamed transformer id" in {
    implicit val readContext: ReadContext = TestReadContext()
    JsonSerialization.fromJson[Input](transformJson("negateTransformer")) shouldBe a[TransformInput]
    a[ValidationException] should be thrownBy JsonSerialization.fromJson[Input](transformJson("negate"))
  }

  it should "read a rule block input without bindings" in {
    implicit val readContext: ReadContext = TestReadContext()
    val ruleBlock = JsonSerialization.fromJson[Input](Json.obj(TYPE -> "ruleBlockInput", ID -> "block", "ruleBlockId" -> "someBlock"))
    ruleBlock shouldBe RuleBlockInput("block", "someBlock")
  }

  it should "keep the parameter templates of a transformer" in {
    val variables = TemplateVariables(Seq(
      TemplateVariable("constantValue", "valueFromVariable", None, None, isSensitive = false, VariableScope.execution)))
    val emptyContext = TestReadContext()
    implicit val readContext: ReadContext = emptyContext.copy(templateVariables = emptyContext.templateVariables.withExecutionDefaults(variables))
    val emptyWriteContext = TestWriteContext[JsValue]()
    implicit val writeContext: WriteContext[JsValue] = emptyWriteContext.copy(templateVariables = emptyWriteContext.templateVariables.withExecutionDefaults(variables))
    val json = transformJson("constant", "templates" -> Json.obj("value" -> "{{execution.constantValue}}"))
    val transform = JsonSerialization.fromJson[Input](json).asInstanceOf[TransformInput]
    transform.transformer shouldBe ConstantTransformer("valueFromVariable")
    JsonSerialization.toJson[Input](transform) shouldBe json ++ Json.obj("parameters" -> Json.obj("value" -> "valueFromVariable"))
  }

  "Layout and annotation JSON" should "omit an absent width and height and read them as null" in {
    val layout = RuleLayout(Map("a" -> NodePosition(1, 2)))
    JsonSerialization.toJson(layout) shouldBe Json.parse("""{"nodePositions": {"a": {"x": 1, "y": 2}}}""")
    val withNulls = Json.parse("""{"nodePositions": {"a": {"x": 1, "y": 2, "width": null, "height": null}}}""")
    JsonSerialization.fromJson[RuleLayout](withNulls) shouldBe layout
  }

  it should "accept integers only" in {
    def errorOf(position: String): String = {
      val json = Json.parse(s"""{"nodePositions": {"a": $position}}""")
      (the[BadUserInputException] thrownBy JsonSerialization.fromJson[RuleLayout](json)).getMessage
    }
    errorOf("""{"x": 1.5, "y": 2}""") shouldBe "The layout JSON is invalid. At 'nodePositions.a.x': attribute must be an integer"
    errorOf("""{"x": 1, "y": 2, "width": 10.2}""") should include ("At 'nodePositions.a.width': attribute must be an integer")
    errorOf("""{"x": "1", "y": 2}""") should include ("At 'nodePositions.a.x': attribute must be a number")
    JsonSerialization.fromJson[RuleLayout](Json.parse("""{"nodePositions": {"a": {"x": 1.0, "y": 2}}}""")) shouldBe RuleLayout(Map("a" -> NodePosition(1, 2)))
  }

  it should "no longer read the legacy forms" in {
    a[BadUserInputException] should be thrownBy JsonSerialization.fromJson[RuleLayout](Json.parse("""{"nodePositions": {"a": [1, 2]}}"""))
    val legacyNote = Json.parse("""{"stickyNotes": [{"id": "note", "content": "text", "color": "#fff", "position": [1, 2], "dimension": [3, 4]}]}""")
    a[BadUserInputException] should be thrownBy JsonSerialization.fromJson[UiAnnotations](legacyNote)
  }

  it should "name the JSON path of an error inside a rule" in {
    def errorOf(fields: (String, Json.JsValueWrapper)*): String = {
      val json = complexRuleJson(Json.obj(TYPE -> "pathInput", ID -> "p", "path" -> "name")) ++ Json.obj(fields: _*)
      (the[BadUserInputException] thrownBy JsonSerialization.fromJson[TransformRule](json)).getMessage
    }
    errorOf("layout" -> Json.parse("""{"nodePositions": {"p": {"x": 1}}}""")) should include ("At 'layout.nodePositions.p.y': attribute is missing")
    val note = """{"id": "note", "content": "text", "color": "#fff", "position": {"x": 1, "y": 2.5}}"""
    errorOf("uiAnnotations" -> Json.parse(s"""{"stickyNotes": [$note]}""")) should include (
      "At 'uiAnnotations.stickyNotes[0].position.y': attribute must be an integer")
  }

  def testSerialization[T](obj: T)(implicit format: JsonFormat[T]): Unit = {
    val objJson = JsonSerialization.toJson(obj)
    val objRoundTrip = JsonSerialization.fromJson[T](objJson)
    obj shouldBe objRoundTrip
  }
}

case class SomeDatasetPlugin(param1: String, param2: Double) extends Dataset {
  override def characteristics: DatasetCharacteristics = DatasetCharacteristics.attributesOnly()
}
