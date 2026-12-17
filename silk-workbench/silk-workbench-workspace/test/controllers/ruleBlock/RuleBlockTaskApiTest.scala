package controllers.ruleBlock

import helper.IntegrationTestTrait
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.must.Matchers
import org.silkframework.config.MetaData
import org.silkframework.plugins.templating.jinja.JinjaTemplateEngine
import org.silkframework.rule.input.{InputPortInput, TransformInput, Transformer}
import org.silkframework.rule.plugins.transformer.value.ConstantTransformer
import org.silkframework.rule.{RuleBlockInputExample, RuleBlockModel, RuleBlockPort, RuleBlockSpec}
import org.silkframework.runtime.plugin.PluginContext
import org.silkframework.runtime.serialization.WriteContext
import org.silkframework.runtime.templating.{TemplateVariable, TemplateVariables, VariableScope}
import org.silkframework.serialization.json.JsonSerialization
import org.silkframework.util.{ConfigTestTrait, Identifier}
import org.silkframework.workspace.SingleProjectWorkspaceProviderTestTrait
import play.api.libs.json.{JsObject, JsValue, Json}
import play.api.libs.ws.WSResponse
import testWorkspace.Routes
import org.silkframework.serialization.json.JsonSerializers._

import scala.concurrent.Await
import scala.concurrent.duration.DurationInt

class RuleBlockTaskApiTest extends AnyFlatSpec
    with ConfigTestTrait
    with SingleProjectWorkspaceProviderTestTrait
    with IntegrationTestTrait
    with Matchers {

  behavior of "Rule Block Task API"

  override def workspaceProviderId: String = "inMemoryWorkspaceProvider"

  override def projectPathInClasspath: String = "diProjects/relatedItemsProject.zip"

  override def routes: Option[Class[Routes]] = Some(classOf[testWorkspace.Routes])

  // Templates are disabled by default
  override def propertyMap: Map[String, Option[String]] = Map("config.variables.engine" -> Some(JinjaTemplateEngine.id))

  private def evaluateRuleBlock(taskId: String, ruleBlockModel: RuleBlockModel): JsValue = {
    val path = controllers.ruleBlock.routes.RuleBlockTaskApi.evaluateRuleBlock(projectId, taskId).url
    implicit val writeContext: WriteContext[JsValue] = WriteContext.fromProject[JsValue](project)
    checkResponse(client.url(s"$baseUrl$path").post(JsonSerialization.toJson[RuleBlockModel](ruleBlockModel))).json
  }

  "evaluateRuleBlock" should "evaluate a rule block model against its stored input examples" in {
    val taskId = "evaluateRuleBlock"
    implicit val pluginContext = PluginContext.empty
    val ruleBlockModel = RuleBlockModel(
      ports = IndexedSeq(
        RuleBlockPort(Identifier("nameInput"), label = "Name", displayOrder = 1)
      ),
      inputExamples = IndexedSeq(
        RuleBlockInputExample(
          id = Identifier("example-1"),
          inputs = Map(
            Identifier("nameInput") -> Seq("Alice")
          )
        ),
        RuleBlockInputExample(
          id = Identifier("example-2"),
          inputs = Map(
            Identifier("nameInput") -> Seq("BOB")
          )
        )
      ),
      operator = Some(
        TransformInput(
          id = Identifier("lowerCaseNode"),
          transformer = Transformer("lowerCase"),
          inputs = IndexedSeq(
            InputPortInput(id = Identifier("inputPortNode"), portId = Identifier("nameInput"))
          )
        )
      )
    )
    project.addTask(
      taskId,
      RuleBlockSpec(ruleBlockModel),
      MetaData(Some("Evaluate rule block"))
    )

    val response = evaluateRuleBlock(taskId, ruleBlockModel).as[Seq[JsValue]]

    response must have size 2
    (response.head \ "operatorId").as[String] mustBe "lowerCaseNode"
    (response.head \ "values").as[Seq[String]] mustBe Seq("alice")
    val firstChildren = (response.head \ "children").as[Seq[JsValue]]
    firstChildren must have size 1
    (firstChildren.head \ "operatorId").as[String] mustBe "inputPortNode"
    (firstChildren.head \ "values").as[Seq[String]] mustBe Seq("Alice")

    (response(1) \ "operatorId").as[String] mustBe "lowerCaseNode"
    (response(1) \ "values").as[Seq[String]] mustBe Seq("bob")
    val secondChildren = (response(1) \ "children").as[Seq[JsValue]]
    secondChildren must have size 1
    (secondChildren.head \ "operatorId").as[String] mustBe "inputPortNode"
    (secondChildren.head \ "values").as[Seq[String]] mustBe Seq("BOB")
  }

  it should "treat missing example inputs as empty values" in {
    val taskId = "evaluateRuleBlockWithMissingInput"
    val ruleBlockModel = RuleBlockModel(
      ports = IndexedSeq(
        RuleBlockPort(Identifier("optionalInput"), label = "Optional", displayOrder = 1)
      ),
      inputExamples = IndexedSeq(
        RuleBlockInputExample(
          id = Identifier("example-without-value"),
          inputs = Map.empty
        )
      ),
      operator = Some(
        InputPortInput(
          id = Identifier("optionalInputNode"),
          portId = Identifier("optionalInput")
        )
      )
    )
    project.addTask(
      taskId,
      RuleBlockSpec(ruleBlockModel),
      MetaData(Some("Evaluate rule block with missing input"))
    )

    val response = evaluateRuleBlock(taskId, ruleBlockModel).as[Seq[JsValue]]

    response must have size 1
    (response.head \ "operatorId").as[String] mustBe "optionalInputNode"
    (response.head \ "values").as[Seq[String]] mustBe Seq.empty
    val children = (response.head \ "children").as[Seq[JsValue]]
    children must have size 1
    (children.head \ "values").as[Seq[String]] mustBe Seq.empty
  }

  private def putRuleBlockModel(taskId: String, ruleBlockModel: JsValue): WSResponse = {
    val path = controllers.ruleBlock.routes.RuleBlockTaskApi.putRuleBlockModel(projectId, taskId).url
    Await.result(client.url(s"$baseUrl$path").put(ruleBlockModel), 30.seconds)
  }

  private def storedModel(taskId: String): JsObject = {
    val taskPath = controllers.workspace.routes.TaskApi.getTask(projectId, taskId).url
    val task = checkResponse(client.url(s"$baseUrl$taskPath").addHttpHeaders("Accept" -> "application/json").get()).json
    (task \ "data" \ "parameters" \ "ruleBlockModel").as[JsObject]
  }

  "putRuleBlockModel" should "replace the stored model as a whole" in {
    val taskId = "replaceRuleBlockModel"
    val port = Json.obj("id" -> "nameInput", "label" -> "Name", "displayOrder" -> 1)
    val portInput = Json.obj("type" -> "inputPortInput", "id" -> "inputPortNode", "portId" -> "nameInput")
    val transformModel = Json.obj(
      "ports" -> Json.arr(port),
      "inputExamples" -> Json.arr(Json.obj("id" -> "example-1", "inputs" -> Json.obj("nameInput" -> Json.arr("Alice")))),
      "operatorTree" -> Json.obj("type" -> "transformInput", "id" -> "lowerCaseNode", "function" -> "lowerCase",
        "inputs" -> Json.arr(portInput), "parameters" -> Json.obj()),
      "layout" -> Json.obj("nodePositions" -> Json.obj(
        "lowerCaseNode" -> Json.obj("x" -> 100, "y" -> 20, "width" -> 250),
        "inputPortNode" -> Json.obj("x" -> 10, "y" -> 20)))
    )
    project.addTask(taskId, RuleBlockSpec(), MetaData(Some("Rule block label"), Some("Rule block description")))

    putRuleBlockModel(taskId, transformModel).status mustBe 204
    (storedModel(taskId) \ "operatorTree" \ "function").as[String] mustBe "lowerCase"
    (storedModel(taskId) \ "layout" \ "nodePositions").as[JsObject].keys mustBe Set("lowerCaseNode", "inputPortNode")

    // Another operator type at the root, without the transform node and without the input example
    val portModel = Json.obj(
      "ports" -> Json.arr(port),
      "operatorTree" -> portInput,
      "layout" -> Json.obj("nodePositions" -> Json.obj("inputPortNode" -> Json.obj("x" -> 10, "y" -> 20)))
    )
    putRuleBlockModel(taskId, portModel).status mustBe 204
    val model = storedModel(taskId)
    (model \ "operatorTree").as[JsObject] mustBe portInput
    (model \ "inputExamples").as[Seq[JsValue]] mustBe empty
    (model \ "layout" \ "nodePositions").as[JsObject] mustBe Json.obj("inputPortNode" -> Json.obj("x" -> 10, "y" -> 20))

    // The meta data of the task is kept
    val task = project.task[RuleBlockSpec](taskId)
    task.metaData.label mustBe Some("Rule block label")
    task.metaData.description mustBe Some("Rule block description")
  }

  it should "reject an invalid model and keep the stored one" in {
    val taskId = "invalidRuleBlockModel"
    val stored = RuleBlockModel(
      ports = IndexedSeq(RuleBlockPort(Identifier("nameInput"), label = "Name", displayOrder = 1)),
      operator = Some(InputPortInput(id = Identifier("inputPortNode"), portId = Identifier("nameInput")))
    )
    project.addTask(taskId, RuleBlockSpec(stored), MetaData(Some("Invalid rule block model")))

    val invalidOperator = putRuleBlockModel(taskId, Json.obj("operatorTree" -> Json.obj("type" -> "pathInput", "id" -> "path")))
    invalidOperator.status mustBe 400
    invalidOperator.body must include ("At 'operatorTree.path': attribute is missing")

    // Would replace the stored model with an empty one if unknown attributes were ignored
    val wrapped = putRuleBlockModel(taskId, Json.obj("ruleBlockModel" -> Json.obj("ports" -> Json.arr())))
    wrapped.status mustBe 400
    wrapped.body must include ("unknown attribute(s): ruleBlockModel")

    // Validation errors are a 400 whose issues name the operator
    val unknownFunction = putRuleBlockModel(taskId, Json.obj("operatorTree" -> Json.obj("type" -> "transformInput",
      "id" -> "unknownNode", "function" -> "doesNotExist", "inputs" -> Json.arr(), "parameters" -> Json.obj())))
    unknownFunction.status mustBe 400
    (unknownFunction.json \ "issues" \ 0 \ "id").as[String] mustBe "unknownNode"

    val duplicateDisplayOrders = putRuleBlockModel(taskId, Json.obj("ports" -> Json.arr(
      Json.obj("id" -> "a", "label" -> "A", "displayOrder" -> 1),
      Json.obj("id" -> "b", "label" -> "B", "displayOrder" -> 1))))
    duplicateDisplayOrders.status mustBe 400
    (duplicateDisplayOrders.json \ "issues" \ 0 \ "message").as[String] must include ("Duplicate rule block port display orders")

    project.task[RuleBlockSpec](taskId).data.ruleBlockModel mustBe stored
  }

  it should "resolve templates against the execution variables of the task" in {
    val taskId = "ruleBlockWithExecutionVariables"
    val variables = TemplateVariables(Seq(TemplateVariable("prefix", "Hello", None, None, isSensitive = false, VariableScope.execution)))
    project.addTask(taskId, RuleBlockSpec(), executionVariables = variables)

    val model = Json.obj("operatorTree" -> Json.obj("type" -> "transformInput", "id" -> "constantNode", "function" -> "constant",
      "inputs" -> Json.arr(), "parameters" -> Json.obj(), "templates" -> Json.obj("value" -> "{{execution.prefix}}")))
    putRuleBlockModel(taskId, model).status mustBe 204
    project.task[RuleBlockSpec](taskId).data.operator.collect { case t: TransformInput => t.transformer } mustBe Some(ConstantTransformer("Hello"))

    val evaluatePath = controllers.ruleBlock.routes.RuleBlockTaskApi.evaluateRuleBlock(projectId, taskId).url
    val evaluated = checkResponse(client.url(s"$baseUrl$evaluatePath")
      .post(model + ("inputExamples" -> Json.arr(Json.obj("id" -> "example", "inputs" -> Json.obj()))))).json
    (evaluated \ 0 \ "values").as[Seq[String]] mustBe Seq("Hello")
  }
}
