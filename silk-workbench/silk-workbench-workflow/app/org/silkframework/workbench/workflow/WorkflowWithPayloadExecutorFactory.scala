package org.silkframework.workbench.workflow

import controllers.util.ProjectUtils.{createDatasets, createInMemoryResourceManagerForResources, getProject}
import controllers.workflowApi.variableWorkflow.VariableWorkflowRequestUtils
import org.silkframework.dataset.{Dataset, DatasetPluginAutoConfigurable, ResourceBasedDataset}
import org.silkframework.runtime.activity.{Activity, ActivityContext, UserContext}
import org.silkframework.runtime.plugin.annotations.{Param, Plugin}
import org.silkframework.runtime.plugin.types.MultilineStringParameter
import org.silkframework.runtime.plugin.{PluginContext, PluginObjectParameterNoSchemaAndSerialization, TaskResolver}
import org.silkframework.runtime.templating.{TemplateVariablesParameter, TemplateVariables}
import org.silkframework.runtime.validation.BadUserInputException
import org.silkframework.runtime.resource.{ResourceManager, WritableResource}
import org.silkframework.runtime.serialization.{ReadContext, WriteContext, XmlFormat}
import org.silkframework.serialization.json.WriteOnlyJsonFormat
import org.silkframework.workbench.utils.UnsupportedMediaTypeException
import org.silkframework.workbench.workflow.WorkflowWithPayloadExecutorFactory._
import org.silkframework.workspace.ProjectTask
import org.silkframework.workspace.activity.TaskActivityFactory
import org.silkframework.workspace.activity.workflow.{AllReplaceableDatasets, LocalWorkflowExecutorGeneratingProvenance, Workflow, WorkflowExecutionReport}
import org.silkframework.workspace.reports.ReportIdentifier
import org.silkframework.workspace.activity.workflow.{AllReplaceableDatasets, LocalWorkflowExecutorGeneratingProvenance, Workflow, WorkflowExecutorFactory}
import play.api.libs.json._

import scala.xml.{Node, NodeSeq, XML}

@Plugin(
  id = "ExecuteWorkflowWithPayload",
  label = "Execute with payload",
  categories = Array("WorkflowExecution"),
  description = "Executes a workflow with custom payload."
)
case class WorkflowWithPayloadExecutorFactory(configuration: MultilineStringParameter = MultilineStringParameter(DEFAULT_CONFIGURATION),
                                              configurationType: String = "application/json",
                                              @Param(label = "", value = "", visibleInDialog = false)
                                              optionalPrimaryResourceManager: OptionalPrimaryResourceManagerParameter = OptionalPrimaryResourceManagerParameter(None),
                                              @Param(label = "Execution variables", value = "Variables for this workflow execution.", visibleInDialog = false)
                                              executionVariables: TemplateVariablesParameter = TemplateVariablesParameter.empty)
  extends TaskActivityFactory[Workflow, WorkflowWithPayloadExecutor] with WorkflowExecutorFactory {

  override def isSingleton: Boolean = false

  def apply(task: ProjectTask[Workflow]): Activity[WorkflowOutput] = {
    // Only the overrides are passed here. They are merged with the workflow's execution variables at run start.
    new WorkflowWithPayloadExecutor(task, WorkflowWithPayloadConfiguration(configuration.str, configurationType, optionalPrimaryResourceManager.manager, executionVariables.variables))
  }
}

case class OptionalPrimaryResourceManagerParameter(manager: Option[ResourceManager]) extends PluginObjectParameterNoSchemaAndSerialization

object WorkflowWithPayloadExecutorFactory {

  val DEFAULT_CONFIGURATION: String =
    """
      |{
      |  "DataSources": [
      |    {
      |      "id": "inputDataset",
      |      "data": {
      |        "taskType": "Dataset",
      |        "type": "json",
      |        "parameters": {
      |          "file": "test_file_resource"
      |        }
      |      }
      |    }
      |  ],
      |  "Sinks": [
      |    {
      |      "id": "outputDataset",
      |      "data": {
      |        "taskType": "Dataset",
      |        "type": "file",
      |        "parameters": {
      |          "file": "outputResource",
      |          "format": "N-Triples"
      |        }
      |      }
      |    }
      |  ],
      |  "Resources": {
      |    "test_file_resource": [
      |      {"id":"1"},
      |      {"id":"2" }
      |    ]
      |  }
      |}
    """.stripMargin
}

/** The configuration for the workflow.
  *
  * @param configurationString            The configuration given as XML or JSON string.
  * @param format                         Either application/json or application/xml.
  * @param optionalPrimaryResourceManager An optional resource manager that is used as primary resource manager to resolve file resources used for the replacements datasets.
  *                                       This is mainly used to support user provided files (from API requests) in workflows.
  */
case class WorkflowWithPayloadConfiguration(configurationString: String,
                                            format: String,
                                            optionalPrimaryResourceManager: Option[ResourceManager],
                                            workflowVariables: TemplateVariables = TemplateVariables.empty)

class WorkflowWithPayloadExecutor(task: ProjectTask[Workflow], config: WorkflowWithPayloadConfiguration) extends Activity[WorkflowOutput] {

  override def run(context: ActivityContext[WorkflowOutput])
                  (implicit userContext: UserContext): Unit = {

    val projectName = task.project.id
    val allReplaceableDatasets = task.data.allReplaceableDatasets(task.project)
    val project = task.project
    def originalDatasetParameters(datasetId: String, pluginId: String): Map[String, String] = {
      VariableWorkflowRequestUtils.originalDatasetParameters(project, datasetId, pluginId: String)
    }

    // Create sinks and resources for variable datasets, all resources are returned in the response
    val replaceableSinks = allReplaceableDatasets.sinks
    val (dataSources, sinks, resultResourceManager) = config.format match {
      case "application/xml" | "text/xml" =>
        val xml = XML.loadString(config.configurationString)
        createSourcesSinksFromXml(projectName, allReplaceableDatasets, replaceableSinks.toSet, xml, config.optionalPrimaryResourceManager, originalDatasetParameters)
      case "application/json" =>
        val json = Json.parse(config.configurationString)
        createSourceSinksFromJson(projectName, allReplaceableDatasets, replaceableSinks.toSet, json, config.optionalPrimaryResourceManager, originalDatasetParameters)
      case _ =>
        throw UnsupportedMediaTypeException.supportedFormats("application/xml", "application/json")
    }
    checkReplaceableDatasetsCovered(allReplaceableDatasets, dataSources.keySet, sinks.keySet)
    // Set the value before running so the (partial) output resource is available even if execution fails.
    context.value() = WorkflowOutput(sinks, replaceableSinks, resultResourceManager)

    val activity = LocalWorkflowExecutorGeneratingProvenance(task, dataSources, sinks, useLocalInternalDatasets = true, workflowVariables = config.workflowVariables)
    val childControl = context.child(activity, 1.0)
    try {
      childControl.startBlocking()
    } finally {
      // Also published when the execution failed: the failed run's report has been persisted by then,
      // so callers can still access the failure details and the report identifier.
      for (childValue <- childControl.value.get) {
        context.value() = WorkflowOutput(sinks, replaceableSinks, resultResourceManager, Some(childValue.report), childValue.reportId)
      }
    }
  }

  // Checks that all replaceable input and output datasets get replaced via the provided payload
  private def checkReplaceableDatasetsCovered(allReplaceableDatasets: AllReplaceableDatasets,
                                              dataSourceReplacementSet: Set[String],
                                              sinkReplacementSet: Set[String]): Unit = {
    val missingDataSources = allReplaceableDatasets.dataSources.toSet.diff(dataSourceReplacementSet)
    val missingSinks = allReplaceableDatasets.sinks.toSet.diff(sinkReplacementSet)
    if (missingDataSources.nonEmpty || missingSinks.nonEmpty) {
      val dataSourceErrorString = if(missingDataSources.nonEmpty) missingDataSources.mkString(" IDs of non-replaced datasets for inputs: ", ", ", ".") else ""
      val sinkErrorString = if (missingSinks.nonEmpty) missingSinks.mkString(" IDs of non-replaced datasets for outputs: ", ", ", ".") else ""
      throw new IllegalArgumentException(s"Not all replaceable datasets in the workflow are replaced by the request payload!$dataSourceErrorString$sinkErrorString")
    }
  }

  /** Create data sources and sinks for variable datasets in the workflow from a JSON configuration. */
  private def createSourceSinksFromJson(projectName: String,
                                        variableDatasets: AllReplaceableDatasets,
                                        sinkIds: Set[String],
                                        json: JsValue,
                                        primaryResourceManager: Option[ResourceManager],
                                        originalDatasetParameters: (String, String) => Map[String, String])
                                       (implicit userContext: UserContext): (Map[String, Dataset], Map[String, Dataset], ResourceManager) = {
    val workflowJson = json.as[JsObject]
    val (sourceResourceManager, _) = createInMemoryResourceManagerForResources(workflowJson, projectName, withProjectResources = true, primaryResourceManager)
    var dataSources = {
      createDatasets(workflowJson, Some(variableDatasets.dataSources.toSet), property = "DataSources", originalDatasetParameters)(sourceResourceManager)
    }
    // Sink
    val (sinkResourceManager, resultResourceManager) = createInMemoryResourceManagerForResources(workflowJson, projectName,
      withProjectResources = true, primaryResourceManager)
    val sinks = createDatasets(workflowJson, Some(sinkIds), property = "Sinks", originalDatasetParameters)(sinkResourceManager)
    val autoConfigAll = configValue[Boolean](workflowJson, "autoConfig").getOrElse(false)
    val autoConfigIds = configValue[Set[String]](workflowJson, "autoConfigDataSources").getOrElse(Set.empty)
    val unknownAutoConfigIds = autoConfigIds.diff(dataSources.keySet)
    if(unknownAutoConfigIds.nonEmpty) {
      throw BadUserInputException(s"'config.autoConfigDataSources' contains IDs that are no replaceable input datasets configured in 'DataSources': " +
        unknownAutoConfigIds.toSeq.sorted.mkString(", "))
    }
    if(autoConfigAll || autoConfigIds.nonEmpty) {
      val project = getProject(projectName)
      implicit val pluginContext: PluginContext = PluginContext(project.config.prefixes, sourceResourceManager, userContext, Some(project.id), taskResolver = TaskResolver.empty)
      dataSources = dataSources.map {
        case (id, autoConfigDataset: DatasetPluginAutoConfigurable[_]) if autoConfigAll || autoConfigIds.contains(id) => id -> autoConfigDataset.autoConfigured
        case other => other
      }
    }
    (dataSources, sinks, resultResourceManager)
  }

  /** Reads an optional value of the optional 'config' object of a JSON configuration. */
  private def configValue[T: Reads](workflowJson: JsObject, key: String): Option[T] = {
    val config = (workflowJson \ "config").validateOpt[JsObject].getOrElse(
      throw BadUserInputException("'config' in the workflow configuration must be a JSON object."))
    config.flatMap { configJson =>
      (configJson \ key).validateOpt[T].getOrElse(
        throw BadUserInputException(s"Invalid value of 'config.$key' in the workflow configuration."))
    }
  }

  /** Create data sources and sinks for variable datasets in the workflow from the XML configuration. */
  private def createSourcesSinksFromXml(projectName: String,
                                        variableDatasets: AllReplaceableDatasets,
                                        sinkIds: Set[String], xmlRoot: NodeSeq,
                                        primaryResourceManager: Option[ResourceManager],
                                        originalDatasetParameters: (String, String) => Map[String, String])
                                       (implicit userContext: UserContext): (Map[String, Dataset], Map[String, Dataset], ResourceManager) = {
    // Create data sources from request payload
    val dataSources = {
      // Allow to read from project resources
      implicit val (resourceManager, _) = createInMemoryResourceManagerForResources(xmlRoot, projectName, withProjectResources = true, primaryResourceManager)
      createDatasets(xmlRoot, Some(variableDatasets.dataSources.toSet), xmlElementTag = "DataSources", originalDatasetParameters)
    }
    // Sink
    val (sinkResourceManager, resultResourceManager) = createInMemoryResourceManagerForResources(xmlRoot, projectName, withProjectResources = true, primaryResourceManager)
    implicit val resourceManager: ResourceManager = sinkResourceManager
    val sinks = createDatasets(xmlRoot, Some(sinkIds), xmlElementTag = "Sinks", originalDatasetParameters)
    (dataSources, sinks, resultResourceManager)
  }
}

case class WorkflowOutput(dataSinks: Map[String, Dataset], variableSinks: Seq[String], resourceManager: ResourceManager,
                          report: Option[WorkflowExecutionReport] = None,
                          reportId: Option[ReportIdentifier] = None) {

  /** The file that the replaceable output dataset writes to. */
  def variableSinkResource(mustExist: Boolean = false): WritableResource = {
    val fileName = variableSinks.headOption.flatMap(dataSinks.get)
      .collect { case dataset: ResourceBasedDataset => dataset.file.name }
      .getOrElse(VariableWorkflowRequestUtils.OUTPUT_FILE_RESOURCE_NAME)
    resourceManager.get(fileName, mustExist)
  }
}

object WorkflowOutput {

  implicit object WorkflowOutputJsonFormat extends WriteOnlyJsonFormat[WorkflowOutput] {

    override def write(value: WorkflowOutput)
                      (implicit writeContext: WriteContext[JsValue]): JsValue = {
      val sink2ResourceMap = sinkToResourceMapping(value.dataSinks, value.variableSinks)
      variableSinkResultJson(value.resourceManager, sink2ResourceMap)
    }

    /** Result content for a replaceable dataset sink. */
    case class WorkflowOutputSinkContent(sinkId: String, textContent: String)

    object WorkflowOutputSinkContent {
      implicit val workflowOutputSinkContentFormat: Format[WorkflowOutputSinkContent] = Json.format[WorkflowOutputSinkContent]
    }

    private def variableSinkResultJson(resourceManager: ResourceManager, sink2ResourceMap: Map[String, String]) = {
      JsArray(
        for ((sinkId, resourceId) <- sink2ResourceMap.toSeq if resourceManager.exists(resourceId)) yield {
          val resource = resourceManager.get(resourceId, mustExist = true)
          Json.toJson(WorkflowOutputSinkContent(sinkId, resource.loadAsString()))
        }
      )
    }
  }

  implicit object WorkflowOutputXmlFormat extends XmlFormat[WorkflowOutput] {

    override def read(value: Node)(implicit readContext: ReadContext): WorkflowOutput = {
      throw new UnsupportedOperationException(s"Parsing values of type WorkflowPayload from Xml is not supported at the moment")
    }

    override def write(value: WorkflowOutput)(implicit writeContext: WriteContext[Node]): Node = {
      val sink2ResourceMap = sinkToResourceMapping(value.dataSinks, value.variableSinks)
      variableSinkResultXml(value.resourceManager, sink2ResourceMap)
    }

    private def variableSinkResultXml(resourceManager: ResourceManager, sink2ResourceMap: Map[String, String]) = {
      <WorkflowResults>
        {for ((sinkId, resourceId) <- sink2ResourceMap if resourceManager.exists(resourceId)) yield {
        val resource = resourceManager.get(resourceId, mustExist = true)
        <Result sinkId={sinkId}>{resource.loadAsString()}</Result>
      }}
      </WorkflowResults>
    }
  }

  private def sinkToResourceMapping(sinks: Map[String, Dataset],
                                    variableSinks: Seq[String])
                                   (implicit pluginContext: PluginContext): Map[String, String] = {
    variableSinks.map(s =>
      s -> sinks.get(s).flatMap(_.parameters.toStringMap.get("file")).getOrElse(s + "_file_resource")
    ).toMap
  }
}
