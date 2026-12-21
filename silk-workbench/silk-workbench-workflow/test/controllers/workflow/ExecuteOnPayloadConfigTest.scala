package controllers.workflow

import controllers.workflowApi.variableWorkflow.VariableWorkflowRequestUtils
import helper.IntegrationTestTrait
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.must.Matchers
import org.silkframework.runtime.plugin.ParameterStringValue
import org.silkframework.workspace.activity.workflow.Workflow
import org.silkframework.workspace.{Project, SingleProjectWorkspaceProviderTestTrait}
import play.api.libs.json.{JsObject, JsString, JsValue, Json}
import play.api.libs.ws.WSResponse
import play.api.routing.Router

import scala.concurrent.Future

class ExecuteOnPayloadConfigTest extends AnyFlatSpec with SingleProjectWorkspaceProviderTestTrait with IntegrationTestTrait with Matchers {
  behavior of "Workflow execution on payload"

  private val variableInputDataset = "1e80c0ed-9ca9-4d67-8868-65f7655aa416_Variableinputdataset"
  private val inputOutputWorkflow = "f5bbbdc1-3c80-425d-a2ce-3bb08aefde1c_Workflow"

  override def routes: Option[Class[_ <: Router]] = Some(classOf[testWorkflowExecution.Routes])

  override def projectPathInClasspath: String = "controllers/workflowApi/Simplevariableworkflowproject.zip"

  override def workspaceProviderId: String = "inMemoryWorkspaceProvider"

  private lazy val workflowConfiguration: JsObject = {
    implicit val proj: Project = project
    val requestConfig = VariableWorkflowRequestUtils.workflowConfigFromParameters(proj.task[Workflow](inputOutputWorkflow),
      inputMimeType = Some(APPLICATION_JSON), inputPayload = Some("{}"), outputMimeType = Some(APPLICATION_JSON), fileBasedPluginIds = Seq.empty)
    Json.parse(requestConfig.configParameters.values("configuration").asInstanceOf[ParameterStringValue].value).as[JsObject]
  }

  private def executeOnPayload(config: JsValue): Future[WSResponse] = {
    val path = controllers.workflow.routes.WorkflowApi.postVariableWorkflowInput(projectId, inputOutputWorkflow).url
    client.url(s"$baseUrl$path")
      .addHttpHeaders(ACCEPT -> APPLICATION_JSON)
      .post(workflowConfiguration + ("config" -> config))
  }

  it should "accept the auto-configuration of all or of selected data sources" in {
    checkResponseExactStatusCode(executeOnPayload(Json.obj("autoConfig" -> true)))
    checkResponseExactStatusCode(executeOnPayload(Json.obj("autoConfigDataSources" -> Json.arr(variableInputDataset))))
  }

  it should "reject a malformed 'config' with a bad request" in {
    val invalidConfigs: Seq[JsValue] = Seq(
      Json.obj("autoConfig" -> "yes"),
      Json.obj("autoConfigDataSources" -> variableInputDataset),
      Json.obj("autoConfigDataSources" -> Json.arr("unknownDataset")),
      JsString("autoConfig"),
      Json.arr("autoConfig")
    )
    for (config <- invalidConfigs) {
      withClue(config.toString()) {
        checkResponseExactStatusCode(executeOnPayload(config), BAD_REQUEST)
      }
    }
  }
}
