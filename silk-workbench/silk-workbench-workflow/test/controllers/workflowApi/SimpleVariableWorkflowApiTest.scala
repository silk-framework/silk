package controllers.workflowApi

import akka.NotUsed
import akka.stream.scaladsl.{FileIO, Source}
import akka.util.ByteString
import controllers.workflowApi.variableWorkflow.{VariableWorkflowMultipartParts, VariableWorkflowRequestUtils}
import controllers.workflowApi.workflow.{WorkflowInfo, WorkflowWarningInfo}
import controllers.workspace.ActivityClient
import controllers.workspace.activityApi.StartActivityResponse
import helper.IntegrationTestTrait
import org.scalatest.BeforeAndAfterAll
import org.scalatest.concurrent.Eventually.eventually
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.must.Matchers
import org.silkframework.dataset.DatasetSpec
import org.silkframework.dataset.DatasetSpec.GenericDatasetSpec
import org.silkframework.plugins.dataset.BinaryFileDataset
import org.silkframework.plugins.dataset.rdf.datasets.InMemoryDataset
import org.silkframework.runtime.resource.FileResource
import org.silkframework.runtime.templating.{TemplateVariable, TemplateVariables, VariableScope}
import org.silkframework.runtime.plugin.ParameterStringValue
import org.silkframework.runtime.validation.BadUserInputException
import org.silkframework.workbench.utils.{NotAcceptableException, UnsupportedMediaTypeException}
import org.silkframework.serialization.json.JsonHelpers
import org.silkframework.util.FileUtils
import org.silkframework.workbench.workflow.WorkflowWithPayloadExecutor
import org.silkframework.workspace.{Project, SingleProjectWorkspaceProviderTestTrait}
import org.silkframework.workspace.activity.workflow.{Workflow, WorkflowDataset, WorkflowExecutorFactory, WorkflowOperator}
import org.silkframework.workspace.annotation.UiAnnotations
import play.api.libs.json.{JsArray, JsValue, Json}
import play.api.libs.ws.WSResponse
import play.api.mvc.MultipartFormData
import play.api.mvc.MultipartFormData.{DataPart, FilePart}
import play.api.routing.Router

import java.io.{ByteArrayOutputStream, File}
import java.nio.charset.StandardCharsets
import java.util.zip.{ZipEntry, ZipOutputStream}
import scala.concurrent.Future

class SimpleVariableWorkflowApiTest extends AnyFlatSpec with BeforeAndAfterAll
    with SingleProjectWorkspaceProviderTestTrait with IntegrationTestTrait with Matchers {
  behavior of "Simple variable workflow execution API"

  private val variableInputDataset = "1e80c0ed-9ca9-4d67-8868-65f7655aa416_Variableinputdataset"
  private val variableOutputDataset = "3a41ee9d-1ee7-4abe-9a62-603015abdb20_VariableOutput"
  private val additionalVarDataset = "6bc6f320-7683-42f8-a6f5-dd580d6de160_Varibledatasetadditional"

  private val inputOnlyWorkflow = "7e4b3499-4743-40c7-81e6-72b33f34a496_Workflowinputonly"
  private val outputOnlyWorkflow = "67fe02eb-43a7-4b74-a6a2-c65a5c097636_Workflowoutputonly"
  private val inputOutputWorkflow = "f5bbbdc1-3c80-425d-a2ce-3bb08aefde1c_Workflow"
  private val validVariableWorkflows = Seq(
    inputOutputWorkflow,
    "0c338c22-c43e-4a1c-960d-da44b8176c56_Workflowmultipleofthesameinputandoutput",
    inputOnlyWorkflow,
    outputOnlyWorkflow
  )
  private val invalidVariableWorkflows = Seq(
    "283e0d90-514f-4f32-9a6f-81340d592b8f_Workflowtoomanysources",
    "293470bf-a1ff-42a3-a16a-3b0c5d8e3468_Workflowtoomanysinks"
  )
  private val brokenWorkflow = "da370f28-629a-4d01-a54b-5f0b8a15906f_BrokenWorkflow"
  // File the input only workflow writes to
  private val outputCsv = "output.csv"

  private val sourceProperty1 = "inputProp1"
  private val sourceProperty2 = "inputProp2"

  private def targetProp(nr: Int) = s"targetProp$nr"

  override def routes: Option[Class[_ <: Router]] = Some(classOf[testWorkflowApi.Routes])

  override def projectPathInClasspath: String = "Simplevariableworkflowproject.zip"

  override def workspaceProviderId: String = "inMemoryWorkspaceProvider"

  private val nonEmptyRequestParameters = Map(sourceProperty1 -> Seq("val"))
  it should "not execute invalid workflows" in {
    for (invalidWorkflowId <- invalidVariableWorkflows) {
      checkResponseExactStatusCode(executeVariableWorkflow(invalidWorkflowId, Map.empty), BAD_REQUEST)
    }
  }

  it should "not accept invalid ACCEPT header value" in {
    for (mimeType <- Seq("application/msword", "text/plain")) {
      checkResponseExactStatusCode(executeVariableWorkflow(inputOutputWorkflow, nonEmptyRequestParameters, acceptMimeType = mimeType), NOT_ACCEPTABLE)
    }
  }

  it should "execute valid workflows" in {
    for (validWorkflow <- validVariableWorkflows) {
      checkResponse(executeVariableWorkflow(validWorkflow, nonEmptyRequestParameters, acceptMimeType = "application/xml"))
    }
  }

  it should "return a 500 when the workflow execution fails" in {
    val response = checkResponseExactStatusCode(executeVariableWorkflow(brokenWorkflow, nonEmptyRequestParameters, acceptMimeType = "application/xml"), INTERNAL_ERROR)
    (response.json \ "title").asOpt[String] must not be empty
  }

  it should "return the correct response bodies given valid ACCEPT values" in {
    val ignoredMimeTypes = Seq("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", BinaryFileDataset.mimeType)
    for (mimeType <- VariableWorkflowRequestUtils.acceptedMimeType.filterNot(ignoredMimeTypes.contains)) {
      for (IndexedSeq(param1Values, param2Values) <- Seq(
        IndexedSeq(Seq("val 1"), Seq("val 2")),
        IndexedSeq(Seq(), Seq("val A", "val B"))
      )) {
        for (usePost <- Seq(false, true)) {
          val parameterMap = Map(
            sourceProperty1 -> param1Values,
            sourceProperty2 -> param2Values
          ).filter(_._2.nonEmpty)
          val response = checkResponseExactStatusCode(
            executeVariableWorkflow(inputOutputWorkflow, parameterMap, usePost, mimeType))
          checkForCorrectReturnType(mimeType, response.body, param1Values.isEmpty && param2Values.isEmpty)
          checkForValues(1, param1Values, response.body)
          checkForValues(2, param2Values, response.body)
        }
      }
    }
  }

  it should "return an error if no (query or form) parameters are specified for the input source" in {
    for (usePost <- Seq(false, true)) {
      checkResponseExactStatusCode(
        executeVariableWorkflow(inputOutputWorkflow, Map.empty, usePost), BAD_REQUEST)
    }
  }

  it should "return the correct response for an output only variable workflow" in {
    for (usePost <- Seq(true, false)) {
      val response = checkResponseExactStatusCode(
        executeVariableWorkflow(outputOnlyWorkflow, Map.empty, usePost, APPLICATION_XML))
      checkForCorrectReturnType(APPLICATION_XML, response.body, noValues = false)
      checkForValues(1, Seq("csv value 1"), response.body)
      checkForValues(2, Seq("csv value 2"), response.body)
    }
  }

  it should "write the correct output dataset for an input only variable workflow" in {
    val inputParams = Map(
      sourceProperty1 -> Seq("input value A"),
      sourceProperty2 -> Seq("XYZ")
    )
    for (usePost <- Seq(true, false)) {
      checkResponseExactStatusCode(
        executeVariableWorkflow(inputOnlyWorkflow, inputParams, usePost, APPLICATION_XML), NO_CONTENT)
      val outputCsvResource = project.resources.get(outputCsv)
      outputCsvResource.loadAsString().split("[\\r\\n]+") mustBe Seq("targetProp1,targetProp2", "input value A,XYZ")
      outputCsvResource.delete()
    }
  }

  it should "take the dataset content directly as POST payload" in {
    val inputValue = "some test value ä€"
    for (payload <- Seq(
      (s"""{"$sourceProperty1":"$inputValue"}""", APPLICATION_JSON),
      (s"""[{"$sourceProperty1":"$inputValue"}]""", APPLICATION_JSON),
      (
        s"""<?xml version='1.0' encoding='utf-8'?>
           |<Root><$sourceProperty1>$inputValue</$sourceProperty1></Root>""".stripMargin, APPLICATION_XML),
      (s"""$sourceProperty1\n$inputValue""", "text/comma-separated-values"),
      (s"""$sourceProperty1\n$inputValue""", "text/csv")
    )) {
      val response = checkResponseExactStatusCode(
        executeVariableWorkflow(inputOutputWorkflow, contentOpt = Some(payload)))
      checkForValues(1, Seq(inputValue), response.body)
    }
  }

  it should "support auto-config" in {
    // This payload will not work the way it is
    val csvPayLoad =
      s"""$sourceProperty1;$sourceProperty2
         |sourceVal1;sourceVal2
         |""".stripMargin
    val response = checkResponseExactStatusCode(
      executeVariableWorkflow(
        inputOutputWorkflow,
        contentOpt = Some((csvPayLoad, "text/csv")),
        acceptMimeType = APPLICATION_JSON,
        additionalQueryParameters = Map(VariableWorkflowRequestUtils.QUERY_CONFIG_PARAM_AUTO_CONFIG -> "true")
      ))
    for (i <- 1 to 2) {
      (response.json \\ s"targetProp$i").head.as[JsArray].value.map(_.as[String]) mustBe IndexedSeq(s"sourceVal$i")
    }
  }

  it should "return an error if a content-type is specified without valid content" in {
    for (mimeType <- Seq(APPLICATION_JSON, APPLICATION_XML, "text/csv")) {
      checkResponseExactStatusCode(
        executeVariableWorkflow(inputOutputWorkflow, contentOpt = Some(("", mimeType))),
        responseCode = BAD_REQUEST
      )
    }
  }

  it should "return the variable dataset info in the workflow info list" in {
    workflowList() map { wi =>
      (wi.label, wi.variableInputs, wi.variableOutputs)
    } sortBy (_._1) mustBe Seq(
      ("Broken Workflow", Seq(variableInputDataset), List(variableOutputDataset)),
      ("Workflow", List(variableInputDataset), List(variableOutputDataset)),
      ("Workflow input only", List(variableInputDataset), List()),
      ("Workflow multiple of the same input and output", List(variableInputDataset), List(variableOutputDataset)),
      ("Workflow output only", List(), List(variableOutputDataset)),
      ("Workflow too many sinks", List(variableInputDataset), List(variableOutputDataset, additionalVarDataset)),
      ("Workflow too many sources", List(variableInputDataset, additionalVarDataset), List(variableOutputDataset))
    )
  }

  it should "return the variable dataset info in the workflow info" in {
    workflowInfo(inputOutputWorkflow) mustBe WorkflowInfo(
      inputOutputWorkflow,
      "Workflow",
      projectId,
      "Simple variable workflow project",
      List(variableInputDataset),
      List(variableOutputDataset),
      Seq.empty[WorkflowWarningInfo]
    )
  }

  it should "execute a workflow asynchronously" in {
    val startResponse = executeVariableWorkflowAsync(outputOnlyWorkflow, "xml")

    // Wait for completion
    val activityClient = new ActivityClient(baseUrl, projectId, outputOnlyWorkflow)
    activityClient.waitForActivity(startResponse.activityId, Some(startResponse.instanceId))

    // Retrieve result
    val response = checkResponseExactStatusCode(getVariableWorkflowResult(outputOnlyWorkflow, startResponse.instanceId, APPLICATION_XML))
    checkForCorrectReturnType(APPLICATION_XML, response.body, noValues = false)
    checkForValues(1, Seq("csv value 1"), response.body)
    checkForValues(2, Seq("csv value 2"), response.body)
  }

  it should "apply sink dataset parameters when the output type is given as query parameter" in {
    val startResponse = executeVariableWorkflowAsync(outputOnlyWorkflow, "csv",
      additionalQueryParameters = Map(s"${VariableWorkflowRequestUtils.QUERY_DATA_SINK_CONFIG_PREFIX}separator" -> "|"))
    new ActivityClient(baseUrl, projectId, outputOnlyWorkflow).waitForActivity(startResponse.activityId, Some(startResponse.instanceId))
    val response = checkResponseExactStatusCode(getVariableWorkflowResult(outputOnlyWorkflow, startResponse.instanceId))
    response.body must startWith (s"${targetProp(1)}|${targetProp(2)}")
  }

  it should "return no content for the result of an asynchronously executed workflow without replaceable output" in {
    val startResponse = executeVariableWorkflowAsync(inputOnlyWorkflow, "xml", parameters = Map(sourceProperty1 -> Seq("A")))
    new ActivityClient(baseUrl, projectId, inputOnlyWorkflow).waitForActivity(startResponse.activityId, Some(startResponse.instanceId))
    checkResponseExactStatusCode(getVariableWorkflowResult(inputOnlyWorkflow, startResponse.instanceId), NO_CONTENT)
    project.resources.get(outputCsv).delete()
  }

  it should "return 404 for the result of an unknown execution instance" in {
    checkResponseExactStatusCode(getVariableWorkflowResult(outputOnlyWorkflow, "unknownInstance"), NOT_FOUND)
    checkResponseExactStatusCode(getVariableWorkflowResult(outputOnlyWorkflow, "no identifier!"), NOT_FOUND)
  }

  private val outputTypeParam = VariableWorkflowRequestUtils.QUERY_PARAM_OUTPUT_TYPE

  it should "return the content type matching the output type given as query parameter" in {
    val response = checkResponseExactStatusCode(
      executeVariableWorkflow(outputOnlyWorkflow, acceptMimeType = APPLICATION_XML, additionalQueryParameters = Map(outputTypeParam -> "csv")))
    response.contentType mustBe VariableWorkflowRequestUtils.csvMimeType
    response.body must startWith (s"${targetProp(1)},${targetProp(2)}")
  }

  it should "reject an output type that is not a file-based dataset plugin" in {
    checkResponseExactStatusCode(
      executeVariableWorkflow(outputOnlyWorkflow, additionalQueryParameters = Map(outputTypeParam -> "sparqlEndpoint")), BAD_REQUEST)
    checkResponseExactStatusCode(
      executeVariableWorkflow(outputOnlyWorkflow, additionalQueryParameters = Map(outputTypeParam -> "noSuchPlugin")), BAD_REQUEST)
  }

  it should "not count reserved control query parameters as input entity parameters" in {
    for (controlParam <- Seq(outputTypeParam -> "csv", s"${VariableWorkflowRequestUtils.QUERY_DATA_SOURCE_CONFIG_PREFIX}separator" -> ";")) {
      checkResponseExactStatusCode(
        executeVariableWorkflow(inputOutputWorkflow, additionalQueryParameters = Map(controlParam)), BAD_REQUEST)
    }
  }

  it should "support running variable workflows with marked datasets" in {
    val transformTask = "b944ba5e-87b1-4511-8d67-02cb00da6baf_Transform"
    val inputDataset = "inputDataset1"
    val outputDataset = "outputDataset1"
    project.addTask[GenericDatasetSpec](inputDataset, DatasetSpec(InMemoryDataset()))
    project.addTask[GenericDatasetSpec](outputDataset, DatasetSpec(InMemoryDataset()))
    val workflow = Workflow(
      operators = Seq(
        WorkflowOperator(inputs = Seq(Some(inputDataset)), task = transformTask, outputs = Seq(outputDataset), Seq(), (0, 0), transformTask, Seq.empty, Seq.empty)
      ),
      datasets = Seq(
        WorkflowDataset(Seq(), inputDataset, Seq(transformTask), (0, 0), inputDataset, Seq.empty, Seq.empty),
        WorkflowDataset(Seq(Some(transformTask)), outputDataset, Seq(), (0, 0), outputDataset, Seq.empty, Seq.empty)
      ),
      uiAnnotations = UiAnnotations(),
      replaceableInputs = Seq(inputDataset),
      replaceableOutputs = Seq(outputDataset)
    )
    val workflowId = "newWorkflow"
    project.addTask[Workflow](workflowId, workflow)
    val inputValue = "some test value ä€"
    val response = checkResponseExactStatusCode(
      executeVariableWorkflow(workflowId, contentOpt = Some((s"""{"$sourceProperty1":"$inputValue"}""", APPLICATION_JSON))))
    checkForValues(1, Seq(inputValue), response.body)
  }

  // Covers the programmatic config builder used by the MCP server (workflowConfigFromParameters).
  it should "execute a workflow from a config built from explicit parameters" in {
    implicit val proj: Project = project
    val workflowTask = proj.task[Workflow](inputOutputWorkflow)
    val inputValue = "value from explicit parameters"
    val executionVariables = TemplateVariables(Seq(TemplateVariable("myVar", "my value", scope = VariableScope.execution)))
    val config = VariableWorkflowRequestUtils.workflowConfigFromParameters(
      workflowTask,
      inputMimeType = Some(APPLICATION_JSON),
      inputPayload = Some(s"""{"$sourceProperty1": "$inputValue"}"""),
      outputMimeType = Some(APPLICATION_JSON),
      fileBasedPluginIds = Seq.empty,
      executionVariables = executionVariables
    )
    // The variables must be passed under the parameter name the executor factory declares.
    config.configParameters.values.keySet must contain (WorkflowExecutorFactory.EXECUTION_VARIABLES_PARAMETER)
    val output = workflowTask.activity[WorkflowWithPayloadExecutor].startBlockingAndGetValue(config.configParameters)
    val body = output.resourceManager.get(VariableWorkflowRequestUtils.OUTPUT_FILE_RESOURCE_NAME).loadAsString()
    body must include (inputValue)
  }

  // Covers the MCP tool's only execution path: plain workflows must run through the payload executor too.
  it should "execute a workflow without replaceable datasets via the payload executor" in {
    implicit val proj: Project = project
    val transformTask = "b944ba5e-87b1-4511-8d67-02cb00da6baf_Transform"
    val inputDataset = "plainInputDataset"
    val outputDataset = "plainOutputDataset"
    proj.addTask[GenericDatasetSpec](inputDataset, DatasetSpec(InMemoryDataset()))
    proj.addTask[GenericDatasetSpec](outputDataset, DatasetSpec(InMemoryDataset()))
    val workflow = Workflow(
      operators = Seq(
        WorkflowOperator(inputs = Seq(Some(inputDataset)), task = transformTask, outputs = Seq(outputDataset), Seq(), (0, 0), transformTask, Seq.empty, Seq.empty)
      ),
      datasets = Seq(
        WorkflowDataset(Seq(), inputDataset, Seq(transformTask), (0, 0), inputDataset, Seq.empty, Seq.empty),
        WorkflowDataset(Seq(Some(transformTask)), outputDataset, Seq(), (0, 0), outputDataset, Seq.empty, Seq.empty)
      ),
      uiAnnotations = UiAnnotations()
    )
    val workflowId = "plainWorkflow"
    proj.addTask[Workflow](workflowId, workflow)
    val workflowTask = proj.task[Workflow](workflowId)
    val config = VariableWorkflowRequestUtils.workflowConfigFromParameters(
      workflowTask, inputMimeType = None, inputPayload = None, outputMimeType = None, fileBasedPluginIds = Seq.empty)
    val output = workflowTask.activity[WorkflowWithPayloadExecutor].startBlockingAndGetValue(config.configParameters)
    output.report mustBe defined
    output.report.get.error mustBe empty
  }

  it should "support custom file-based plugin output types in the explicit-parameters config" in {
    implicit val proj: Project = project
    val workflowTask = proj.task[Workflow](inputOutputWorkflow)
    def config(outputMime: String, pluginIds: Seq[String]) = VariableWorkflowRequestUtils.workflowConfigFromParameters(
      workflowTask,
      inputMimeType = Some(APPLICATION_JSON),
      inputPayload = Some(s"""{"$sourceProperty1": "value"}"""),
      outputMimeType = Some(outputMime),
      fileBasedPluginIds = pluginIds
    )
    config("application/x-plugin-csv", Seq("csv")).variableDataSinkConfig mustBe Some("application/x-plugin-csv")
    an[NotAcceptableException] must be thrownBy config("application/x-plugin-unknownPlugin", Seq("csv"))
  }

  it should "reject malformed JSON input data as bad user input" in {
    implicit val proj: Project = project
    val workflowTask = proj.task[Workflow](inputOutputWorkflow)
    an[BadUserInputException] must be thrownBy {
      VariableWorkflowRequestUtils.workflowConfigFromParameters(
        workflowTask,
        inputMimeType = Some(APPLICATION_JSON),
        inputPayload = Some("""{"broken": """),
        outputMimeType = Some(APPLICATION_JSON),
        fileBasedPluginIds = Seq.empty
      )
    }
  }

  it should "reject inline input data if the workflow has no replaceable input dataset" in {
    implicit val proj: Project = project
    val workflowTask = proj.task[Workflow](outputOnlyWorkflow)
    an[BadUserInputException] must be thrownBy {
      VariableWorkflowRequestUtils.workflowConfigFromParameters(
        workflowTask,
        inputMimeType = Some(APPLICATION_JSON),
        inputPayload = Some(s"""{"$sourceProperty1": "value"}"""),
        outputMimeType = Some(APPLICATION_JSON),
        fileBasedPluginIds = Seq.empty
      )
    }
  }

  it should "reject form-urlencoded input in the explicit-parameters config" in {
    implicit val proj: Project = project
    val workflowTask = proj.task[Workflow](inputOutputWorkflow)
    an[UnsupportedMediaTypeException] must be thrownBy {
      VariableWorkflowRequestUtils.workflowConfigFromParameters(
        workflowTask,
        inputMimeType = Some("application/x-www-form-urlencoded"),
        inputPayload = Some("a=1&b=2"),
        outputMimeType = Some(APPLICATION_JSON),
        fileBasedPluginIds = Seq.empty
      )
    }
  }

  it should "reject a missing payload for non-JSON input formats in the explicit-parameters config" in {
    implicit val proj: Project = project
    val workflowTask = proj.task[Workflow](inputOutputWorkflow)
    for (inputMimeType <- Seq(APPLICATION_XML, "text/csv", "text/comma-separated-values")) {
      an[BadUserInputException] must be thrownBy {
        VariableWorkflowRequestUtils.workflowConfigFromParameters(
          workflowTask,
          inputMimeType = Some(inputMimeType),
          inputPayload = None,
          outputMimeType = Some(APPLICATION_JSON),
          fileBasedPluginIds = Seq.empty
        )
      }
    }
  }

  it should "default to an empty JSON input when no payload is given in the explicit-parameters config" in {
    implicit val proj: Project = project
    val workflowTask = proj.task[Workflow](inputOutputWorkflow)
    for (inputMimeType <- Seq(None, Some(APPLICATION_JSON))) {
      val config = VariableWorkflowRequestUtils.workflowConfigFromParameters(
        workflowTask,
        inputMimeType = inputMimeType,
        inputPayload = None,
        outputMimeType = Some(APPLICATION_JSON),
        fileBasedPluginIds = Seq.empty
      )
      (configurationJson(config) \ "Resources" \ VariableWorkflowRequestUtils.INPUT_FILE_RESOURCE_NAME).get mustBe JsArray(Seq.empty)
      val output = workflowTask.activity[WorkflowWithPayloadExecutor].startBlockingAndGetValue(config.configParameters)
      output.report mustBe defined
      output.report.get.error mustBe empty
    }
  }

  it should "apply source and sink dataset parameters in the explicit-parameters config" in {
    implicit val proj: Project = project
    val workflowTask = proj.task[Workflow](inputOutputWorkflow)
    val csvPayload =
      s"""$sourceProperty1;$sourceProperty2
         |sourceVal1;sourceVal2
         |""".stripMargin
    val config = VariableWorkflowRequestUtils.workflowConfigFromParameters(
      workflowTask,
      inputMimeType = Some("text/csv"),
      inputPayload = Some(csvPayload),
      outputMimeType = Some("text/csv"),
      fileBasedPluginIds = Seq.empty,
      sourceDatasetParameters = Map("separator" -> ";"),
      sinkDatasetParameters = Map("separator" -> "|")
    )
    val configJson = configurationJson(config)
    ((configJson \ "DataSources")(0) \ "data" \ "parameters" \ "separator").as[String] mustBe ";"
    ((configJson \ "Sinks")(0) \ "data" \ "parameters" \ "separator").as[String] mustBe "|"
    val output = workflowTask.activity[WorkflowWithPayloadExecutor].startBlockingAndGetValue(config.configParameters)
    val body = output.resourceManager.get(VariableWorkflowRequestUtils.OUTPUT_FILE_RESOURCE_NAME).loadAsString()
    body must startWith (s"${targetProp(1)}|${targetProp(2)}")
    body must include ("sourceVal1|sourceVal2")
  }

  it should "apply auto-config in the explicit-parameters config" in {
    implicit val proj: Project = project
    val workflowTask = proj.task[Workflow](inputOutputWorkflow)
    // Without auto-config this ';'-separated payload would not be split into the two source properties.
    val csvPayload =
      s"""$sourceProperty1;$sourceProperty2
         |sourceVal1;sourceVal2
         |""".stripMargin
    val config = VariableWorkflowRequestUtils.workflowConfigFromParameters(
      workflowTask,
      inputMimeType = Some("text/csv"),
      inputPayload = Some(csvPayload),
      outputMimeType = Some(APPLICATION_JSON),
      fileBasedPluginIds = Seq.empty,
      autoConfig = true
    )
    (configurationJson(config) \ "config" \ "autoConfigDataSources").as[Seq[String]] mustBe Seq(variableInputDataset)
    val output = workflowTask.activity[WorkflowWithPayloadExecutor].startBlockingAndGetValue(config.configParameters)
    val body = output.resourceManager.get(VariableWorkflowRequestUtils.OUTPUT_FILE_RESOURCE_NAME).loadAsString()
    body must include ("sourceVal1")
    body must include ("sourceVal2")
  }

  it should "eagerly reject unsupported formats even without matching replaceable datasets" in {
    implicit val proj: Project = project
    // Unsupported input format on a workflow without a replaceable input dataset
    an[UnsupportedMediaTypeException] must be thrownBy {
      VariableWorkflowRequestUtils.workflowConfigFromParameters(
        proj.task[Workflow](outputOnlyWorkflow),
        inputMimeType = Some("application/msword"),
        inputPayload = None,
        outputMimeType = Some(APPLICATION_JSON),
        fileBasedPluginIds = Seq.empty
      )
    }
    // Unsupported output format on a workflow without a replaceable output dataset
    an[NotAcceptableException] must be thrownBy {
      VariableWorkflowRequestUtils.workflowConfigFromParameters(
        proj.task[Workflow](inputOnlyWorkflow),
        inputMimeType = Some(APPLICATION_JSON),
        inputPayload = Some("""{"key": "value"}"""),
        outputMimeType = Some("application/msword"),
        fileBasedPluginIds = Seq.empty
      )
    }
  }

  it should "reject binary input formats in the explicit-parameters config" in {
    implicit val proj: Project = project
    val workflowTask = proj.task[Workflow](inputOutputWorkflow)
    for ((inputMimeType, pluginIds) <- Seq(
      BinaryFileDataset.mimeType -> Seq.empty[String],
      "application/x-plugin-excel" -> Seq("excel")
    )) {
      an[BadUserInputException] must be thrownBy {
        VariableWorkflowRequestUtils.workflowConfigFromParameters(
          workflowTask,
          inputMimeType = Some(inputMimeType),
          inputPayload = Some("some payload"),
          outputMimeType = Some(APPLICATION_JSON),
          fileBasedPluginIds = pluginIds
        )
      }
    }
  }

  it should "allow re-configuring the data source and sink parameters" in {
    val csvPayLoad =
      s"""$sourceProperty1;$sourceProperty2
         |sourceVal1;sourceVal2
         |""".stripMargin
    val response = checkResponseExactStatusCode(
      executeVariableWorkflow(
        inputOutputWorkflow,
        acceptMimeType = "text/csv",
        contentOpt = Some((csvPayLoad, "text/csv")),
        additionalQueryParameters = Map(
          s"${VariableWorkflowRequestUtils.QUERY_DATA_SOURCE_CONFIG_PREFIX}separator" -> ";",
          s"${VariableWorkflowRequestUtils.QUERY_DATA_SINK_CONFIG_PREFIX}separator" -> "|"
        )
      )
    )
    response.body must startWith (s"${targetProp(1)}|${targetProp(2)}")
    response.body must include ("sourceVal1|sourceVal2")
  }

  val (exampleFile, exampleResource): (File, FileResource) = {
    val file = File.createTempFile("inputFile", "dat")
    file.deleteOnExit()
    val resource = FileResource(file)
    resource.writeString(
      s"""<?xml version='1.0' encoding='utf-8'?>
         |<Root><$sourceProperty1>some value</$sourceProperty1></Root>""".stripMargin)
    (file, resource)
  }

  it should "support uploading files via multipart/form-data request" in {
    val response = checkResponseExactStatusCode(getVariableWorkflowResultMultiPart(inputOutputWorkflow, exampleFile))
    checkForCorrectReturnType(APPLICATION_XML, response.body, noValues = false)
    checkForValues(1, Seq("some value"), response.body)
  }

  it should "support arbitrary input and output datasets via custom mime type application/x-plugin-<PLUGIN_ID>" in {
    val response = checkResponseExactStatusCode(getVariableWorkflowResultMultiPart(inputOutputWorkflow, exampleFile,
      contentType = "application/x-plugin-xml", acceptMimeType = "application/x-plugin-xml"))
    checkForCorrectReturnType(APPLICATION_XML, response.body, noValues = false)
    checkForValues(1, Seq("some value"), response.body)
  }

  private val executionVariableParam =
    s"${VariableWorkflowRequestUtils.EXECUTION_VARIABLES_QUERY_PREFIX}myVar" -> "var value"

  it should "accept execution variables as reserved query parameters independent of the request content type" in {
    // GET request, where the (remaining) query string doubles as the input entity
    val getResponse = checkResponseExactStatusCode(
      executeVariableWorkflow(inputOutputWorkflow, Map(sourceProperty1 -> Seq("query value")),
        additionalQueryParameters = Map(executionVariableParam)))
    checkForValues(1, Seq("query value"), getResponse.body)
    // CSV body
    val csvResponse = checkResponseExactStatusCode(
      executeVariableWorkflow(inputOutputWorkflow, contentOpt = Some((s"$sourceProperty1\ncsv value", "text/csv")),
        additionalQueryParameters = Map(executionVariableParam)))
    checkForValues(1, Seq("csv value"), csvResponse.body)
    // multipart/form-data file upload
    val multipartResponse = checkResponseExactStatusCode(
      getVariableWorkflowResultMultiPart(inputOutputWorkflow, exampleFile, additionalQueryParameters = Map(executionVariableParam)))
    checkForValues(1, Seq("some value"), multipartResponse.body)
  }

  it should "reject a variable defined both in the JSON body and as a query parameter" in {
    val jsonPayload = s"""{"$sourceProperty1":"v","${VariableWorkflowRequestUtils.EXECUTION_VARIABLES_KEY}":{"myVar":"body value"}}"""
    checkResponseExactStatusCode(
      executeVariableWorkflow(inputOutputWorkflow, contentOpt = Some((jsonPayload, APPLICATION_JSON)),
        additionalQueryParameters = Map(executionVariableParam)), BAD_REQUEST)
  }

  // Replaceable inputs whose IDs collide with a reserved name and contain a dash.
  private val configInput = "config"
  private val myDataInput = "my-data"
  private val multiInputWorkflow = "multiInputWorkflow"
  private val configPartName = VariableWorkflowMultipartParts.CONFIG_PART_NAME

  // 'config' feeds the replaceable output, 'my-data' feeds the project's output CSV dataset.
  private lazy val multiInputWorkflowSetup: Unit = {
    val transformTask = "b944ba5e-87b1-4511-8d67-02cb00da6baf_Transform"
    val outputCsvDataset = "e8bb23f6-0854-45b1-ae1d-ad639cb9f7eb_OutputCSV"
    val multiOutput = "multiOutput"
    for (datasetId <- Seq(configInput, myDataInput, multiOutput)) {
      project.addTask[GenericDatasetSpec](datasetId, DatasetSpec(InMemoryDataset()))
    }
    val workflow = Workflow(
      operators = Seq(
        WorkflowOperator(Seq(Some(configInput)), transformTask, Seq(multiOutput), Seq(), (0, 0), "transformConfig", Seq.empty, Seq.empty),
        WorkflowOperator(Seq(Some(myDataInput)), transformTask, Seq(outputCsvDataset), Seq(), (0, 0), "transformMyData", Seq.empty, Seq.empty)
      ),
      datasets = Seq(
        WorkflowDataset(Seq(), configInput, Seq("transformConfig"), (0, 0), configInput, Seq.empty, Seq.empty),
        WorkflowDataset(Seq(), myDataInput, Seq("transformMyData"), (0, 0), myDataInput, Seq.empty, Seq.empty),
        WorkflowDataset(Seq(Some("transformConfig")), multiOutput, Seq(), (0, 0), multiOutput, Seq.empty, Seq.empty),
        WorkflowDataset(Seq(Some("transformMyData")), outputCsvDataset, Seq(), (0, 0), outputCsvDataset, Seq.empty, Seq.empty)
      ),
      uiAnnotations = UiAnnotations(),
      replaceableInputs = Seq(configInput, myDataInput),
      replaceableOutputs = Seq(multiOutput)
    )
    project.addTask[Workflow](multiInputWorkflow, workflow)
  }

  private val semicolonCsvInput = s"$sourceProperty1;$sourceProperty2\nconfigVal1;configVal2\n"
  private val jsonInput = s"""[{"$sourceProperty1": "myDataVal1", "$sourceProperty2": "myDataVal2"}]"""
  private def configInputPart(contentType: String = "text/csv") = uploadPart(s"dataset:$configInput", "customers.csv", semicolonCsvInput, Some(contentType))
  private val myDataInputPart = uploadPart(s"dataset:$myDataInput", "orders.json", jsonInput, Some(APPLICATION_JSON))
  private val semicolonSeparatorConfig = DataPart(configPartName, s"""{"dataSources": {"$configInput": {"parameters": {"separator": ";"}}}}""")

  it should "execute a workflow with several replaceable inputs given as dataset parts" in {
    multiInputWorkflowSetup
    val response = checkResponseExactStatusCode(
      executeVariableWorkflowMultipart(multiInputWorkflow, Seq(configInputPart(), myDataInputPart, semicolonSeparatorConfig)))
    response.body must include ("configVal1,configVal2")
    response.body must not include "myDataVal1"
    readAndDeleteOutputCsv() mustBe Seq(s"${targetProp(1)},${targetProp(2)}", "myDataVal1,myDataVal2")
  }

  it should "apply query configuration parameters to all inputs of a multi-input request without configuration part" in {
    multiInputWorkflowSetup
    val response = checkResponseExactStatusCode(
      executeVariableWorkflowMultipart(multiInputWorkflow, Seq(configInputPart(), myDataInputPart),
        additionalQueryParameters = Map(
          VariableWorkflowRequestUtils.QUERY_CONFIG_PARAM_AUTO_CONFIG -> "true",
          s"${VariableWorkflowRequestUtils.QUERY_DATA_SINK_CONFIG_PREFIX}separator" -> "|")))
    response.body must include ("configVal1|configVal2")
    readAndDeleteOutputCsv() mustBe Seq(s"${targetProp(1)},${targetProp(2)}", "myDataVal1,myDataVal2")
  }

  it should "choose the input dataset type from the configuration part over the part content type" in {
    multiInputWorkflowSetup
    val config = DataPart(configPartName, s"""{"dataSources": {"$configInput": {"type": "csv", "parameters": {"separator": ";"}}}}""")
    val response = checkResponseExactStatusCode(
      executeVariableWorkflowMultipart(multiInputWorkflow, Seq(configInputPart(BinaryFileDataset.mimeType), myDataInputPart, config)))
    response.body must include ("configVal1,configVal2")
    readAndDeleteOutputCsv()
  }

  it should "auto-configure only the inputs that enable it in the configuration part" in {
    multiInputWorkflowSetup
    val semicolonMyDataPart = uploadPart(s"dataset:$myDataInput", "orders.csv", s"$sourceProperty1;$sourceProperty2\nmyDataVal1;myDataVal2\n", Some("text/csv"))
    def autoConfigPart(inputs: String*) = DataPart(configPartName,
      inputs.map(input => s""""$input": {"autoConfig": true}""").mkString("""{"dataSources": {""", ", ", "}}"))
    val response = checkResponseExactStatusCode(
      executeVariableWorkflowMultipart(multiInputWorkflow, Seq(configInputPart(), semicolonMyDataPart, autoConfigPart(configInput))))
    response.body must include ("configVal1,configVal2")
    readAndDeleteOutputCsv().mkString("\n") must not include "myDataVal1"
    checkResponseExactStatusCode(
      executeVariableWorkflowMultipart(multiInputWorkflow, Seq(configInputPart(), semicolonMyDataPart, autoConfigPart(configInput, myDataInput))))
    readAndDeleteOutputCsv() mustBe Seq(s"${targetProp(1)},${targetProp(2)}", "myDataVal1,myDataVal2")
  }

  it should "choose the output type from the configuration part over the ACCEPT header" in {
    multiInputWorkflowSetup
    val config = DataPart(configPartName, s"""{"dataSources": {"$configInput": {"parameters": {"separator": ";"}}}, "dataSink": {"type": "json"}}""")
    val response = checkResponseExactStatusCode(
      executeVariableWorkflowMultipart(multiInputWorkflow, Seq(configInputPart(), myDataInputPart, config), acceptMimeType = APPLICATION_XML))
    response.contentType mustBe APPLICATION_JSON
    checkForCorrectReturnType(APPLICATION_JSON, response.body, noValues = false)
    checkForValues(1, Seq("configVal1"), response.body)
    readAndDeleteOutputCsv()
  }

  it should "reject an output type in both the configuration part and the query" in {
    multiInputWorkflowSetup
    val config = DataPart(configPartName, s"""{"dataSink": {"type": "json"}}""")
    checkResponseExactStatusCode(executeVariableWorkflowMultipart(multiInputWorkflow,
      Seq(configInputPart(), myDataInputPart, config), additionalQueryParameters = Map(outputTypeParam -> "json")), BAD_REQUEST)
  }

  it should "accept part content types with parameters" in {
    multiInputWorkflowSetup
    val response = checkResponseExactStatusCode(executeVariableWorkflowMultipart(multiInputWorkflow,
      Seq(configInputPart("text/csv; charset=utf-8"), myDataInputPart, semicolonSeparatorConfig)))
    response.body must include ("configVal1,configVal2")
    readAndDeleteOutputCsv()
    val legacyResponse = checkResponseExactStatusCode(executeVariableWorkflowMultipart(inputOutputWorkflow,
      Seq(uploadPart("hello", "input.xml", xmlInput, Some(s"$APPLICATION_XML; charset=utf-8"))), acceptMimeType = APPLICATION_XML))
    checkForValues(1, Seq("some value"), legacyResponse.body)
  }

  it should "read ZIP archives uploaded for bulk-capable input datasets" in {
    multiInputWorkflowSetup
    val zipPart = FilePart(s"dataset:$configInput", "inputs.zip", Some(BinaryFileDataset.mimeType), Source.single(ByteString(zipArchive(Seq(
      "a.csv" -> s"$sourceProperty1,$sourceProperty2\nzipValA1,zipValA2\n",
      "b.csv" -> s"$sourceProperty1,$sourceProperty2\nzipValB1,zipValB2\n"
    )))))
    val config = DataPart(configPartName, s"""{"dataSources": {"$configInput": {"type": "csv"}}}""")
    val response = checkResponseExactStatusCode(executeVariableWorkflowMultipart(multiInputWorkflow, Seq(zipPart, myDataInputPart, config)))
    response.body must include ("zipValA1,zipValA2")
    response.body must include ("zipValB1,zipValB2")
    readAndDeleteOutputCsv()
  }

  it should "reject multi-input requests whose parts do not match the replaceable inputs" in {
    multiInputWorkflowSetup
    val validParts = Seq(configInputPart(), myDataInputPart)
    val invalidRequests: Seq[(String, Seq[MultipartFormData.Part[Source[ByteString, _]]])] = Seq(
      "missing input" -> Seq(configInputPart()),
      "unknown dataset" -> (validParts :+ uploadPart("dataset:unknown", "unknown.csv", "a,b", Some("text/csv"))),
      "dataset part as text part" -> Seq(configInputPart(), DataPart(s"dataset:$myDataInput", jsonInput)),
      "unknown part kind" -> (validParts :+ uploadPart("resource:lookup.csv", "lookup.csv", "a,b", Some("text/csv"))),
      "file part without part kind" -> (validParts :+ uploadPart("file", "file.csv", "a,b", Some("text/csv"))),
      "text part without part kind" -> (validParts :+ DataPart("comment", "some text")),
      "invalid configuration" -> (validParts :+ DataPart(configPartName, "{")),
      "configuration for unknown dataset" -> (validParts :+ DataPart(configPartName, """{"dataSources": {"unknown": {}}}""")),
      "configuration with unknown dataset type" -> (validParts :+ DataPart(configPartName, s"""{"dataSources": {"$configInput": {"type": "noSuchPlugin"}}}""")),
      "configuration with unknown output type" -> (validParts :+ DataPart(configPartName, """{"dataSink": {"type": "noSuchPlugin"}}""")),
      "configuration with non-file-based output type" -> (validParts :+ DataPart(configPartName, """{"dataSink": {"type": "sparqlEndpoint"}}"""))
    )
    for ((description, parts) <- invalidRequests) {
      withClue(description) {
        checkResponseExactStatusCode(executeVariableWorkflowMultipart(multiInputWorkflow, parts), BAD_REQUEST)
      }
    }
  }

  it should "reject requests without dataset parts for workflows with several replaceable inputs" in {
    multiInputWorkflowSetup
    checkResponseExactStatusCode(
      executeVariableWorkflow(multiInputWorkflow, contentOpt = Some((jsonInput, APPLICATION_JSON))), BAD_REQUEST)
    checkResponseExactStatusCode(
      executeVariableWorkflowMultipart(multiInputWorkflow, Seq(uploadPart("file", "orders.json", jsonInput, Some(APPLICATION_JSON)))), BAD_REQUEST)
  }

  it should "reject query configuration parameters that compete with or cannot be assigned in a multi-input request" in {
    multiInputWorkflowSetup
    val sinkSeparator = s"${VariableWorkflowRequestUtils.QUERY_DATA_SINK_CONFIG_PREFIX}separator" -> "|"
    val sourceSeparator = s"${VariableWorkflowRequestUtils.QUERY_DATA_SOURCE_CONFIG_PREFIX}separator" -> ";"
    checkResponseExactStatusCode(executeVariableWorkflowMultipart(multiInputWorkflow,
      Seq(configInputPart(), myDataInputPart, semicolonSeparatorConfig), additionalQueryParameters = Map(sinkSeparator)), BAD_REQUEST)
    checkResponseExactStatusCode(executeVariableWorkflowMultipart(multiInputWorkflow,
      Seq(configInputPart(), myDataInputPart), additionalQueryParameters = Map(sourceSeparator)), BAD_REQUEST)
  }

  it should "reject an execution variable defined both in the configuration part and as query parameter" in {
    multiInputWorkflowSetup
    val config = DataPart(configPartName, s"""{"${VariableWorkflowRequestUtils.EXECUTION_VARIABLES_KEY}": {"myVar": "config value"}}""")
    checkResponseExactStatusCode(executeVariableWorkflowMultipart(multiInputWorkflow,
      Seq(configInputPart(), myDataInputPart, config), additionalQueryParameters = Map(executionVariableParam)), BAD_REQUEST)
  }

  private val xmlInput = s"""<?xml version='1.0' encoding='utf-8'?>
                            |<Root><$sourceProperty1>some value</$sourceProperty1></Root>""".stripMargin

  it should "accept dataset parts for workflows with a single replaceable input" in {
    val response = checkResponseExactStatusCode(executeVariableWorkflowMultipart(inputOutputWorkflow,
      Seq(uploadPart(s"dataset:$variableInputDataset", "input.xml", xmlInput, Some(APPLICATION_XML))), acceptMimeType = APPLICATION_XML))
    checkForValues(1, Seq("some value"), response.body)
  }

  it should "use the first file of a legacy multipart request even if a later file has the same name" in {
    val response = checkResponseExactStatusCode(executeVariableWorkflowMultipart(inputOutputWorkflow, Seq(
      uploadPart("hello", "same.xml", xmlInput, Some(APPLICATION_XML)),
      uploadPart("other", "same.xml", s"<Root><$sourceProperty1>other value</$sourceProperty1></Root>", Some(APPLICATION_XML)),
      DataPart("comment", "ignored")
    ), acceptMimeType = APPLICATION_XML))
    checkForValues(1, Seq("some value"), response.body)
    response.body must not include "other value"
  }

  it should "apply the configuration part to the input of a legacy multipart request" in {
    val config = DataPart(configPartName, s"""{"dataSources": {"$variableInputDataset": {"type": "xml"}}}""")
    val response = checkResponseExactStatusCode(executeVariableWorkflowMultipart(inputOutputWorkflow,
      Seq(uploadPart("hello", "input.dat", xmlInput, Some(BinaryFileDataset.mimeType)), config), acceptMimeType = APPLICATION_XML))
    checkForValues(1, Seq("some value"), response.body)
  }

  it should "accept any part names in a legacy multipart request" in {
    val response = checkResponseExactStatusCode(executeVariableWorkflowMultipart(inputOutputWorkflow, Seq(
      uploadPart("file:1", "input.xml", xmlInput, Some(APPLICATION_XML)),
      DataPart("meta:comment", "ignored")
    ), acceptMimeType = APPLICATION_XML))
    checkForValues(1, Seq("some value"), response.body)
  }

  it should "execute and restart a multi-input workflow asynchronously" in {
    multiInputWorkflowSetup
    val path = controllers.workflowApi.routes.WorkflowApi.executeVariableWorkflowAsync(projectId, multiInputWorkflow).url
    val startRequest = client.url(s"$baseUrl$path").withQueryStringParameters(outputTypeParam -> "csv")
    val body: Source[MultipartFormData.Part[Source[ByteString, _]], NotUsed] = Source(List(
      uploadPart(s"dataset:$configInput", "customers.async", semicolonCsvInput, Some("text/csv")),
      uploadPart(s"dataset:$myDataInput", "orders.async", jsonInput, Some(APPLICATION_JSON)),
      semicolonSeparatorConfig
    ))
    val startResponse = JsonHelpers.fromJsonValidated[StartActivityResponse](checkResponse(startRequest.post(body)).json)
    val activityClient = new ActivityClient(baseUrl, projectId, multiInputWorkflow)
    activityClient.waitForActivity(startResponse.activityId, Some(startResponse.instanceId))
    val result = checkResponseExactStatusCode(getVariableWorkflowResult(multiInputWorkflow, startResponse.instanceId, acceptMimeType = "text/csv"))
    result.body must include ("configVal1,configVal2")
    readAndDeleteOutputCsv()

    val restartRequest = client.url(s"$baseUrl/workspace/projects/$projectId/tasks/$multiInputWorkflow/activities/${startResponse.activityId}/restart")
      .withQueryStringParameters("instance" -> startResponse.instanceId, "blocking" -> "true")
    checkResponseExactStatusCode(restartRequest.post(""))
    val restartedResult = checkResponseExactStatusCode(getVariableWorkflowResult(multiInputWorkflow, startResponse.instanceId, acceptMimeType = "text/csv"))
    restartedResult.body must include ("configVal1,configVal2")
    readAndDeleteOutputCsv() mustBe Seq(s"${targetProp(1)},${targetProp(2)}", "myDataVal1,myDataVal2")
  }

  it should "read a legacy upload as ZIP archive if its file name ends with '.zip'" in {
    val zipContent = zipArchive(Seq(
      "a.csv" -> s"$sourceProperty1,$sourceProperty2\nzipValA1,zipValA2\n",
      "b.csv" -> s"$sourceProperty1,$sourceProperty2\nzipValB1,zipValB2\n"
    ))
    val response = checkResponseExactStatusCode(executeVariableWorkflowMultipart(inputOutputWorkflow,
      Seq(FilePart("hello", "inputs.zip", Some("text/csv"), Source.single(ByteString(zipContent))))))
    response.body must include ("zipValA1,zipValA2")
    response.body must include ("zipValB1,zipValB2")
  }

  it should "reject a multipart request without input file for a workflow with a replaceable input" in {
    checkResponseExactStatusCode(executeVariableWorkflowMultipart(inputOutputWorkflow, Seq(DataPart(configPartName, "{}"))), BAD_REQUEST)
  }

  it should "remove temp files on GC" in {
    removeTempFiles()
    val workflowId = inputOutputWorkflow
    checkResponse(executeVariableWorkflow(workflowId, nonEmptyRequestParameters))
    eventually {
      new File(FileUtils.tempDir).listFiles() must not be empty
    }
    project.removeTask[Workflow](workflowId)
    val runtime = Runtime.getRuntime
    runtime.gc()
    eventually {
      new File(FileUtils.tempDir).listFiles() mustBe empty
    }
  }

  // Parses the workflow configuration JSON out of a built config for assertions on its content.
  private def configurationJson(config: VariableWorkflowRequestUtils.VariableWorkflowRequestConfig): JsValue = {
    Json.parse(config.configParameters.values("configuration").asInstanceOf[ParameterStringValue].value)
  }

  // Checks if all input values exist in the workflow output
  private def checkForValues(targetPropNr: Int, values: Seq[String], body: String): Unit = {
    for (value <- values) {
      body must include(targetProp(targetPropNr))
      body must include(value)
    }
  }

  // Checks if the returned result is indeed in the format of the MIME type.
  private def checkForCorrectReturnType(mimeType: String,
                                        body: String,
                                        noValues: Boolean): Unit = {
    mimeType match {
      case "application/xml" =>
        body must startWith("<?xml")
        body must include("<Entity")
      case "application/n-triples" =>
        if (noValues) {
          body mustBe ""
        } else {
          body must include("<urn:instance:variable_workflow_json_input")
        }
      case "text/comma-separated-values" | "text/csv" =>
        body must include(s"${targetProp(1)},${targetProp(2)}")
      case "application/json" =>
        body must (
            startWith("[") or
                startWith("{")
            )
    }
  }

  private def workflowList(): Seq[WorkflowInfo] = {
    val workflowInfoListRequest = request(controllers.workflowApi.routes.WorkflowApi.workflowInfoList())
    JsonHelpers.fromJsonValidated[Seq[WorkflowInfo]](checkResponse(workflowInfoListRequest.get()).json)
  }

  private def workflowInfo(workflowId: String): WorkflowInfo = {
    val workflowInfoRequest = request(controllers.workflowApi.routes.WorkflowApi.workflowInfo(projectId, workflowId))
    JsonHelpers.fromJsonValidated[WorkflowInfo](checkResponse(workflowInfoRequest.get()).json)
  }

  // Executes a simple variable workflow
  private def executeVariableWorkflow(workflowId: String,
                                      parameters: Map[String, Seq[String]] = Map.empty,
                                      usePost: Boolean = false,
                                      acceptMimeType: String = "application/xml",
                                      contentOpt: Option[(String, String)] = None,
                                      additionalQueryParameters: Map[String, String] = Map.empty): Future[WSResponse] = {
    val path = {
      if(usePost) {
        controllers.workflowApi.routes.WorkflowApi.variableWorkflowResultPost(projectId, workflowId).url
      } else {
        controllers.workflowApi.routes.WorkflowApi.variableWorkflowResultGet(projectId, workflowId).url
      }
    }
    var request = client.url(s"$baseUrl$path")
        .addHttpHeaders(ACCEPT -> acceptMimeType)
    additionalQueryParameters.foreach { queryParam =>
      request = request.addQueryStringParameters(queryParam)
    }
    if(usePost || contentOpt.isDefined) {
      contentOpt match {
        case Some(content) =>
          request.addHttpHeaders(CONTENT_TYPE -> content._2).post(content._1)
        case None =>
          request.post(parameters)
      }
    } else {
      for((param, paramValues) <- parameters;
          paramValue <- paramValues) {
        request = request.addQueryStringParameters(param -> paramValue)
      }
      request.get()
    }
  }

  private def executeVariableWorkflowAsync(workflowId: String,
                                           datasetType: String,
                                           parameters: Map[String, Seq[String]] = Map.empty,
                                           contentOpt: Option[(String, String)] = None,
                                           additionalQueryParameters: Map[String, String] = Map.empty): StartActivityResponse = {
    val path =  controllers.workflowApi.routes.WorkflowApi.executeVariableWorkflowAsync(projectId, workflowId).url
    val request = client.url(s"$baseUrl$path")
                        .withQueryStringParameters((VariableWorkflowRequestUtils.QUERY_PARAM_OUTPUT_TYPE -> datasetType) +: additionalQueryParameters.toSeq: _*)
    val response =
      contentOpt match {
        case Some(content) =>
          request.addHttpHeaders(CONTENT_TYPE -> content._2).post(content._1)
        case None =>
          request.post(parameters)
      }
    JsonHelpers.fromJsonValidated[StartActivityResponse](checkResponse(response).json)
  }

  private def getVariableWorkflowResult(workflowId: String,
                                        instanceId: String,
                                        acceptMimeType: String = "application/xml"): Future[WSResponse] = {
    val path =  controllers.workflowApi.routes.WorkflowApi.variableWorkflowAsyncResult(projectId, workflowId, instanceId).url
    val request = client.url(s"$baseUrl$path").addHttpHeaders(ACCEPT -> acceptMimeType)
    request.get()
  }

  private def getVariableWorkflowResultMultiPart(workflowId: String,
                                                 file: File,
                                                 contentType: String = "application/xml",
                                                 acceptMimeType: String = "application/xml",
                                                 additionalQueryParameters: Map[String, String] = Map.empty): Future[WSResponse] = {
    val path = controllers.workflowApi.routes.WorkflowApi.variableWorkflowResultPost(projectId, workflowId).url
    var request = client.url(s"$baseUrl$path")
      .addHttpHeaders(ACCEPT -> acceptMimeType)
    additionalQueryParameters.foreach { queryParam =>
      request = request.addQueryStringParameters(queryParam)
    }
    request.post(Source(
      FilePart("hello", "shouldNotMatter.txt", Option(contentType), FileIO.fromPath(file.toPath)) :: Nil
    ))
  }

  private def executeVariableWorkflowMultipart(workflowId: String,
                                               parts: Seq[MultipartFormData.Part[Source[ByteString, _]]],
                                               acceptMimeType: String = "text/csv",
                                               additionalQueryParameters: Map[String, String] = Map.empty): Future[WSResponse] = {
    val path = controllers.workflowApi.routes.WorkflowApi.variableWorkflowResultPost(projectId, workflowId).url
    val request = client.url(s"$baseUrl$path")
      .addHttpHeaders(ACCEPT -> acceptMimeType)
      .addQueryStringParameters(additionalQueryParameters.toSeq: _*)
    val body: Source[MultipartFormData.Part[Source[ByteString, _]], NotUsed] = Source(parts.toList)
    request.post(body)
  }

  private def uploadPart(name: String, fileName: String, content: String, contentType: Option[String]): FilePart[Source[ByteString, _]] = {
    FilePart(name, fileName, contentType, Source.single(ByteString(content, StandardCharsets.UTF_8)))
  }

  private def zipArchive(entries: Seq[(String, String)]): Array[Byte] = {
    val bytes = new ByteArrayOutputStream()
    val zip = new ZipOutputStream(bytes)
    try {
      for ((name, content) <- entries) {
        zip.putNextEntry(new ZipEntry(name))
        zip.write(content.getBytes(StandardCharsets.UTF_8))
        zip.closeEntry()
      }
    } finally {
      zip.close()
    }
    bytes.toByteArray
  }

  private def readAndDeleteOutputCsv(): Seq[String] = {
    val outputCsvResource = project.resources.get(outputCsv)
    try {
      outputCsvResource.loadAsString().split("[\\r\\n]+").toSeq
    } finally {
      outputCsvResource.delete()
    }
  }

  override def afterAll(): Unit = {
    super.afterAll()
    FileUtils.toFileUtils(new File(FileUtils.tempDir)).deleteRecursiveOnExit()
  }

  private def removeTempFiles(): Unit = {
    FileUtils.toFileUtils(new File(FileUtils.tempDir)).deleteRecursive(true)
  }
}
