package controllers.workflowApi.variableWorkflow

import org.silkframework.config.Task
import org.silkframework.dataset.DatasetSpec.GenericDatasetSpec
import org.silkframework.plugins.dataset.BinaryFileDataset
import org.silkframework.runtime.activity.UserContext
import org.silkframework.runtime.plugin._
import org.silkframework.runtime.resource.FileMapResourceManager
import org.silkframework.runtime.templating.TemplateVariablesParameter
import org.silkframework.runtime.templating.{TemplateVariable, VariableScope, TemplateVariables}
import org.silkframework.runtime.validation.BadUserInputException
import org.silkframework.util.FileUtils
import org.silkframework.workbench.utils.{NotAcceptableException, UnsupportedMediaTypeException}
import org.silkframework.workbench.workflow.OptionalPrimaryResourceManagerParameter
import org.silkframework.workspace.Project
import org.silkframework.workspace.activity.workflow.{Workflow, WorkflowExecutorFactory}
import play.api.http.MediaRange
import play.api.libs.json._
import play.api.mvc._

import java.nio.file.{Files, Path, Paths}
import scala.collection.mutable
import scala.io.{Codec, Source}
import scala.util.control.NonFatal

/**
  * Helps to handle replaceable workflow requests.
  */
object VariableWorkflowRequestUtils {
  final val INPUT_FILE_RESOURCE_NAME = "variable_workflow_json_input"
  final val OUTPUT_FILE_RESOURCE_NAME = "variable_workflow_output_file"

  final val QUERY_PARAM_OUTPUT_TYPE = "output:type"

  // Reserved top-level key in JSON payloads that holds the execution-variable overrides. It is never part of the input entity.
  final val EXECUTION_VARIABLES_KEY = "executionVariables"

  final val xmlMimeType = "application/xml"
  final val jsonMimeType = "application/json"
  final val ntriplesMimeType = "application/n-triples"
  final val csvMimeTypeShort = "text/csv"
  final val csvMimeType = "text/comma-separated-values"
  final val xlsxMimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  final val formUrlEncodedType = "application/x-www-form-urlencoded"

  /* Separator to construct hierarchical query parameters. The minus char is allowed in query parameter names, but disallowed in Scala variable names.
   */
  final val QUERY_PARAM_SEPARATOR = "-"
  // Prefix for query parameters that allow to configure specific features of the variable workflow endpoints.
  final val QUERY_CONFIG_PREFIX = s"config$QUERY_PARAM_SEPARATOR"
  final val QUERY_GENERAL_CONFIG_PREFIX = s"${QUERY_CONFIG_PREFIX}general$QUERY_PARAM_SEPARATOR"
  // Dataset parameter config prefixes
  final val QUERY_DATA_SOURCE_CONFIG_PREFIX = s"${QUERY_CONFIG_PREFIX}dataSourceConfig$QUERY_PARAM_SEPARATOR"
  final val QUERY_DATA_SINK_CONFIG_PREFIX = s"${QUERY_CONFIG_PREFIX}dataSinkConfig$QUERY_PARAM_SEPARATOR"
  // Auto-configure config parameter, either true or false.
  final val QUERY_CONFIG_PARAM_AUTO_CONFIG = s"${QUERY_GENERAL_CONFIG_PREFIX}autoConfig"
  // Reserved query-parameter prefix for execution-variable overrides, e.g. variable-myVar=value. Works for all content types.
  final val EXECUTION_VARIABLES_QUERY_PREFIX = s"variable$QUERY_PARAM_SEPARATOR"

  /** True for query parameters that control the request and are therefore never part of the input entity. */
  def isReservedQueryParameter(key: String): Boolean = {
    key == QUERY_PARAM_OUTPUT_TYPE || key.startsWith(QUERY_CONFIG_PREFIX) || key.startsWith(EXECUTION_VARIABLES_QUERY_PREFIX)
  }

  /** The mime types that the variable workflow supports as response. */
  val acceptedMimeType: Seq[String] = Seq(
    jsonMimeType, // JSON dataset
    xmlMimeType, // XML dataset, this is the default for now
    ntriplesMimeType, // RDF file dataset with N-Triples output
    xlsxMimeType, // Excel dataset
    csvMimeTypeShort, // CSV dataset
    csvMimeType, // CSV dataset
    BinaryFileDataset.mimeType // Binary file dataset
  )

  /** Plugin ids of file-based dataset plugins whose serialization is binary and therefore cannot be
    * carried in an inline text payload. There is no plugin-level binary/text metadata
    * (ResourceBasedDataset.mimeType is instance-level and DatasetCharacteristics has no such flag),
    * so this set is maintained by hand. Extend it when a new binary file-based dataset plugin is added. */
  final val binaryDatasetPluginIds: Set[String] = Set("excel", BinaryFileDataset.id)

  /** True if content of this media type is binary, i.e. cannot be transported as an inline string.
    * Covers the plain binary mime types as well as the custom application/x-plugin-<id> form
    * of binary file-based plugins (e.g. application/x-plugin-excel). */
  def isBinaryMimeType(mimeType: String): Boolean = {
    mimeType == xlsxMimeType ||
      mimeType == BinaryFileDataset.mimeType ||
      customMimeTypeRegex.findFirstMatchIn(mimeType).map(_.group(1)).exists(binaryDatasetPluginIds.contains)
  }

  /** Returns the output dataset config for the variable workflow based on the ACCEPT header.
    * The second return value is the MIME type that should be returned in the response.
    *
    * @param datasetId The ID of the replaceable dataset in the workflow.
    * */
  private def replaceableDataSinkConfig(datasetId: String,
                                        fileBasedPluginIds: Seq[String])
                                       (implicit request: Request[_], project: Project, userContext: UserContext): VariableDataSinkConfig = {
    val (datasetType: String, datasetParameters: Map[String, String], mimeType) = request.getQueryString(QUERY_PARAM_OUTPUT_TYPE) match {
      case Some(pluginId) =>
        // The query parameter takes precedence over the ACCEPT header
        if (!fileBasedPluginIds.contains(pluginId)) {
          throw BadUserInputException(s"Unsupported output type '$pluginId' in query parameter '$QUERY_PARAM_OUTPUT_TYPE'. " +
            "Must be the id of a file-based dataset plugin, e.g. json, xml, csv, file, excel or binaryFile.")
        }
        pluginIdToSinkConfig(pluginId)
      case None =>
        pluginIdFromAcceptedTypes(request.acceptedTypes, fileBasedPluginIds) match {
          case Some(pluginId) =>
            pluginIdToSinkConfig(pluginId)
          case None =>
            acceptedMimeType.find(mimeType => request.accepts(mimeType)) match {
              case Some(mimeType) =>
                acceptedMimeTypeToSinkConfig(mimeType)
              case None =>
                throw NotAcceptableException("Cannot produce response in any of the requested mime types." +
                  s"Need to set the output type either in the query parameter '$QUERY_PARAM_OUTPUT_TYPE' or by setting the accept header. " +
                  "Supported mime types are: " + acceptedMimeType.mkString(", "))
            }
        }
    }
    val sinkConfig = datasetConfigJson(datasetId, datasetType, datasetParameters ++ datasetParametersFromQuery(QUERY_DATA_SINK_CONFIG_PREFIX), outputFileName(datasetId, datasetType))
    VariableDataSinkConfig(sinkConfig, mimeType)
  }

  /** The file name of the replaceable output dataset. A ZIP file is recognized by its name,
    * so a binary file dataset keeps the suffix of its original file. */
  private def outputFileName(datasetId: String, datasetType: String)
                            (implicit project: Project, userContext: UserContext): String = {
    val isZip = datasetType == BinaryFileDataset.id &&
      originalDatasetParameters(project, datasetId, datasetType).get("file").exists(_.endsWith(".zip"))
    if (isZip) OUTPUT_FILE_RESOURCE_NAME + ".zip" else OUTPUT_FILE_RESOURCE_NAME
  }

  /** Sink dataset type, fixed parameters and response mime type for a file-based dataset plugin id. */
  private def pluginIdToSinkConfig(pluginId: String): (String, Map[String, String], String) = {
    pluginId match {
      case "file" => ("file", Map("format" -> "N-Triples"), ntriplesMimeType)
      case "xml" => ("xml", Map.empty, xmlMimeType)
      case "json" => ("json", Map.empty, jsonMimeType)
      case "csv" => ("csv", Map.empty, csvMimeType)
      case "excel" => ("excel", Map.empty, xlsxMimeType)
      case BinaryFileDataset.id => (BinaryFileDataset.id, Map.empty, BinaryFileDataset.mimeType)
      case pluginId => (pluginId, Map.empty, s"application/x-plugin-$pluginId")
    }
  }

  private def acceptedMimeTypeToSinkConfig(mimeType: String): (String, Map[String, String], String) = {
    mimeType match {
      case "application/json" => ("json", Map.empty, mimeType)
      case "application/xml" => ("xml", Map.empty, mimeType)
      case "application/n-triples" => ("file", Map("format" -> "N-Triples"), mimeType)
      case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => ("excel", Map.empty, mimeType)
      case "text/comma-separated-values" | "text/csv" => ("csv", Map.empty, mimeType)
      case BinaryFileDataset.mimeType => (BinaryFileDataset.id, Map.empty, mimeType)
    }
  }

  private def pluginIdFromAcceptedTypes(acceptedTypes: Seq[MediaRange],
                                        fileBasedPluginIds: Seq[String]): Option[String] = {
    val r = customMimeTypeRegex
    val pluginId = acceptedTypes
      .map(m => s"${m.mediaType}/${m.mediaSubType}")
      .flatMap (mediaType =>
        r.findFirstMatchIn(mediaType).map(_.group(1))
          .filter(pluginId => fileBasedPluginIds.contains(pluginId))
      )
      .headOption
    pluginId
  }

  case class VariableDataSinkConfig(configJson: JsValue, mimeType: String)

  /** Creates the JSON representation of a dataset config. */
  private def datasetConfigJson(datasetId: String,
                                datasetType: String,
                                datasetParameters: Map[String, String],
                                fileName: String)
                               (implicit project: Project, userContext: UserContext): JsValue = {
    val originalParameters: Map[String, String] = originalDatasetParameters(project, datasetId, datasetType)
    Json.obj(
      "id" -> datasetId,
      "data" -> Json.obj(
        "taskType" -> "Dataset",
        "type" -> datasetType,
        "parameters" -> (originalParameters ++ datasetParameters ++ Map(
          "file" -> fileName
        ))
      )
    )
  }

  def originalDatasetParameters(project: Project,
                                datasetId: String,
                                pluginId: String)
                               (implicit userContext: UserContext): Map[String, String] = {
    implicit val pluginContext: PluginContext = PluginContext.fromProject(project)
    project.taskOption[GenericDatasetSpec](datasetId) match {
      case Some(dataset) =>
        if (dataset.plugin.pluginSpec.id.toString == pluginId) {
          // Copy original parameters of replaceable dataset if the dataset type matches
          dataset.data.parameters.values.collect {
            case (key, value: ParameterStringValue) =>
              (key, value.value)
            case (key, value: ParameterTemplateValue) =>
              (key, value.evaluate(pluginContext.templateVariables.all))
          }
        } else {
          Map.empty
        }
      case None => Map.empty
    }
  }

  private def customMimeTypeRegex = "application/x-plugin-(.*)".r

  private def replaceableDataSourceConfig(datasetId: String,
                                          mediaType: Option[String],
                                          fileBasedPluginIds: Seq[String])
                                         (implicit request: Request[AnyContent], userContext: UserContext, project: Project): JsValue = {
    val multiPartFileContentType = request.body.asMultipartFormData.toSeq.flatMap(_.files.flatMap(_.contentType)).headOption
    val datasetType = sourceDatasetTypeForMediaType(multiPartFileContentType.orElse(mediaType), fileBasedPluginIds)
    datasetConfigJson(datasetId, datasetType, datasetParametersFromQuery(), INPUT_FILE_RESOURCE_NAME)
  }

  /** Maps the payload media type of a replaceable data source to the dataset plugin id that will read it.
    * `None` and form-url-encoded map to "json" (the HTTP endpoint converts form parameters into a JSON object).
    * Shared by the HTTP request variant and the parameter-driven variant so the mappings cannot drift.
    *
    * @throws UnsupportedMediaTypeException for unsupported media types.
    */
  private def sourceDatasetTypeForMediaType(mediaType: Option[String],
                                            fileBasedPluginIds: Seq[String]): String = {
    val CustomMimeType = customMimeTypeRegex
    mediaType match {
      case Some(`jsonMimeType`) | Some(`formUrlEncodedType`) | None =>
        "json"
      case Some(`xmlMimeType`) =>
        "xml"
      case Some(`csvMimeType`) | Some(`csvMimeTypeShort`) =>
        "csv"
      case Some(BinaryFileDataset.mimeType) =>
        BinaryFileDataset.id
      case Some(CustomMimeType(pluginId)) =>
        if(!fileBasedPluginIds.contains(pluginId)) {
          throw UnsupportedMediaTypeException(s"Unsupported custom media type application/x-plugin-$pluginId. No file based plugin with ID $pluginId found.")
        }
        pluginId
      case Some(unsupportedMediaType) =>
        throwUnsupportedMediaType(unsupportedMediaType)
    }
  }

  private def datasetParametersFromQuery(parameterPrefix: String = QUERY_DATA_SOURCE_CONFIG_PREFIX)
                                        (implicit request: Request[_]): Map[String, String] = {
    request.queryString
      .filter(_._1.startsWith(parameterPrefix))
      .map { case (key, values) =>
        val parameterId = key.stripPrefix(parameterPrefix)
        val parameterValue = values.headOption.getOrElse("")
        (parameterId, parameterValue)
      }
  }

  val validMediaTypes = Set(
    jsonMimeType,
    xmlMimeType,
    csvMimeType,
    csvMimeTypeShort,
    "application/x-www-form-urlencoded",
    "multipart/form-data",
    BinaryFileDataset.mimeType
  )

  val tempFileBaseDir: Path = {
    val tempDirPath = FileUtils.tempDir
    Paths.get(tempDirPath)
  }

  /**
    * The config for the variable workflow as extracted from the request.
    *
    * @param configParameters       The variable workflow configuration parameters.
    * @param variableDataSinkConfig Optional data sink config.
    */
  case class VariableWorkflowRequestConfig(configParameters: ParameterValues,
                                           variableDataSinkConfig: Option[String],
                                           executionVariables: TemplateVariables = TemplateVariables.empty)

  private def variableWorkflowFileResourceManager(implicit request: Request[AnyContent]): FileMapResourceManager = {
    val baseDir = Files.createTempDirectory(tempFileBaseDir, "variableWorkflowResourceManager")
    val fileMap = mutable.HashMap[String, Path]()
    for(multipart <- request.body.asMultipartFormData.toSeq;
      (file, idx) <- multipart.files.zipWithIndex) {
      // only get the last part of the filename
      // otherwise someone can send a path like ../../home/foo/bar.txt to write to other files on the system
      val filename = Paths.get(file.filename).getFileName
      // FIXME: put content-type when more than 1 uploaded file will be used
//      val contentType = file.contentType
      val managerFile = Paths.get(baseDir.toString, filename.toString)
      file.ref.moveTo(managerFile, replace = true)
      if(idx == 0) {
        fileMap.put(INPUT_FILE_RESOURCE_NAME, managerFile)
      }
      fileMap.put(filename.toString, managerFile)
    }
    FileMapResourceManager(baseDir, fileMap.toMap, removeFilesOnGc = true)
  }

  /** Returns the variable workflow config with the query parameter values as input entity.
    * The data source is always a JSON data source.
    * The data sink is chosen with regards to the ACCEPT header.
    **/
  def requestToWorkflowConfig(workflowTask: Task[Workflow],
                              fileBasedPluginIds: Seq[String])
                             (implicit request: Request[AnyContent], userContext: UserContext, project: Project): VariableWorkflowRequestConfig  = {
    val replaceableDatasets = workflowTask.data.allReplaceableDatasets(project)
    if (replaceableDatasets.sinks.size > 1 || replaceableDatasets.dataSources.size > 1) {
      throw BadUserInputException(s"Workflow task '${workflowTask.label()}' must contain at most one replaceable input " +
        s"and one replaceable output dataset. Instead it has ${replaceableDatasets.dataSources.size} replaceable inputs and ${replaceableDatasets.sinks.size} replaceable outputs.")
    }
    val mediaType = request.contentType map { mediaType =>
      if(customMimeTypeRegex.findFirstIn(mediaType).isEmpty && !validMediaTypes.contains(mediaType)) {
        throwUnsupportedMediaType(mediaType)
      }
      mediaType
    }
    // Optional data source config depending on whether there is a replaceable input dataset or not.
    val dataSourceConfig: Option[JsValue] = replaceableDatasets.dataSources.headOption.map(dataSourceId => replaceableDataSourceConfig(dataSourceId, mediaType, fileBasedPluginIds))
    // Only parse resource if a variable input dataset is defined in the workflow
    val resourceJson: Option[Option[JsValue]] = dataSourceConfig.map(_ => requestToInputResource(mediaType))
    // Optional data sink config and corresponding mime type depending on whether a variable output dataset is part of the workflow.
    val replaceableDataSinkConfigOpt: Option[VariableDataSinkConfig] = replaceableDatasets.sinks.headOption.map(datasetId => replaceableDataSinkConfig(datasetId, fileBasedPluginIds))
    val resourceContentJson = resourceJson match {
      case Some(Some(jsValue)) => Some(jsValue)
      case Some(None) => None
      case None => Some(JsArray(Seq.empty))
    }
    val resources = resourceContentJson match {
      case Some(content) =>
        Json.obj(
          INPUT_FILE_RESOURCE_NAME -> content
        )
      case None =>
        Json.obj()
    }
    val workflowConfig = Json.obj(
      "DataSources" -> dataSourceConfig.toSeq,
      "Sinks" -> replaceableDataSinkConfigOpt.map(_.configJson).toSeq,
      "Resources" -> resources,
      "config" -> Json.obj(
        "autoConfig" -> request.getQueryString(QUERY_CONFIG_PARAM_AUTO_CONFIG).map(_.trim).contains("true")
      )
    )
    implicit val pluginContext: PluginContext = PluginContext.fromProject(project)
    val executionVars = parseExecutionVariables
    VariableWorkflowRequestConfig(
      configParameters = ParameterValues(Map(
        "configuration" -> ParameterStringValue(workflowConfig.toString()),
        "configurationType" -> ParameterStringValue(jsonMimeType),
        "optionalPrimaryResourceManager" -> ParameterObjectValue(OptionalPrimaryResourceManagerParameter(Some(variableWorkflowFileResourceManager))),
        WorkflowExecutorFactory.EXECUTION_VARIABLES_PARAMETER -> ParameterObjectValue(TemplateVariablesParameter(executionVars))
      )),
      variableDataSinkConfig = replaceableDataSinkConfigOpt.map(_.mimeType),
      executionVariables = executionVars
    )
  }

  /** Like [[requestToWorkflowConfig]] but built from explicit parameters instead of a Play `Request`,
    * so it can be driven programmatically (e.g. from the MCP server). The output type is chosen from
    * `outputMimeType`. Reuses the same dataset-config builders so behaviour matches the HTTP endpoint.
    *
    * The input payload is passed inline: text for csv/xml/plugin types, parsed JSON for application/json.
    * Because the payload travels as a string, binary input formats (e.g. xlsx, binary file) are rejected;
    * form-url-encoded input is rejected as well, being a transport-level concept — callers send JSON instead.
    * A missing payload is only valid for JSON input, where it reads as an empty entity list; for any other
    * requested input format it is rejected.
    *
    * @param sourceDatasetParameters Parameter overrides for the replaceable input dataset,
    *                                mirroring the HTTP endpoint's `config-dataSourceConfig-*` query parameters.
    * @param sinkDatasetParameters   Parameter overrides for the replaceable output dataset,
    *                                mirroring the HTTP endpoint's `config-dataSinkConfig-*` query parameters.
    * @param autoConfig              Auto-configure the replaceable input dataset based on the input data
    *                                (e.g. detect the CSV separator), mirroring `config-general-autoConfig`.
    */
  def workflowConfigFromParameters(workflowTask: Task[Workflow],
                                   inputMimeType: Option[String],
                                   inputPayload: Option[String],
                                   outputMimeType: Option[String],
                                   fileBasedPluginIds: Seq[String],
                                   executionVariables: TemplateVariables = TemplateVariables.empty,
                                   sourceDatasetParameters: Map[String, String] = Map.empty,
                                   sinkDatasetParameters: Map[String, String] = Map.empty,
                                   autoConfig: Boolean = false)
                                  (implicit userContext: UserContext, project: Project): VariableWorkflowRequestConfig = {
    val replaceableDatasets = workflowTask.data.allReplaceableDatasets(project)
    if (replaceableDatasets.sinks.size > 1 || replaceableDatasets.dataSources.size > 1) {
      throw BadUserInputException(s"Workflow task '${workflowTask.label()}' must contain at most one replaceable input " +
        s"and one replaceable output dataset. Instead it has ${replaceableDatasets.dataSources.size} replaceable inputs and ${replaceableDatasets.sinks.size} replaceable outputs.")
    }
    // Fail fast instead of silently running the workflow against its configured inputs without the payload.
    if (inputPayload.isDefined && replaceableDatasets.dataSources.isEmpty) {
      throw BadUserInputException(s"Input data was provided, but workflow task '${workflowTask.label()}' has no " +
        "replaceable input dataset to feed it into. Mark an input dataset as replaceable or omit the input data.")
    }
    // Form encoding is transport-level and has no meaning for the inline payload — callers send JSON instead.
    if (inputMimeType.contains(formUrlEncodedType)) {
      throwUnsupportedMediaType(formUrlEncodedType)
    }
    // The payload is passed as inline text, which cannot carry binary content without corrupting it.
    for (mimeType <- inputMimeType if isBinaryMimeType(mimeType)) {
      throw BadUserInputException(s"Binary input format '$mimeType' is not supported: the input payload is passed " +
        "as inline text, which would corrupt binary content. Use a text format (e.g. application/json, " +
        "application/xml, text/csv) or upload the file via the HTTP variable-workflow endpoint (multipart/form-data).")
    }
    // Both mime types are validated eagerly, so that unsupported formats are rejected even if the workflow
    // has no replaceable dataset that would consume them.
    val resolvedSourceType: String = sourceDatasetTypeForMediaType(inputMimeType, fileBasedPluginIds)
    val CustomMimeType = customMimeTypeRegex
    val outMime = outputMimeType.getOrElse(jsonMimeType)
    val (sinkDatasetType, fixedSinkParameters, sinkMimeType) = outMime match {
      // Custom file-based plugin output types, mirroring the HTTP endpoint (pluginIdFromAcceptedTypes).
      case CustomMimeType(pluginId) if fileBasedPluginIds.contains(pluginId) => (pluginId, Map.empty[String, String], outMime)
      case accepted if acceptedMimeType.contains(accepted) => acceptedMimeTypeToSinkConfig(accepted)
      case unsupported =>
        throw NotAcceptableException(s"Unsupported output type '$unsupported'. Supported: ${acceptedMimeType.mkString(", ")} " +
          "and application/x-plugin-<PLUGIN_ID> for file-based plugins.")
    }

    val dataSourceConfig: Option[JsValue] = replaceableDatasets.dataSources.headOption.map { dataSourceId =>
      datasetConfigJson(dataSourceId, resolvedSourceType, sourceDatasetParameters, INPUT_FILE_RESOURCE_NAME)
    }
    val resourceContent: Option[JsValue] = dataSourceConfig.map { _ =>
      inputPayload match {
        case Some(payload) if resolvedSourceType == "json" =>
          // Fail as bad input instead of leaking Jackson's JsonParseException as an internal error.
          try Json.parse(payload) catch { case NonFatal(ex) => throw BadUserInputException(s"Input data is not valid JSON: ${ex.getMessage}") }
        case Some(payload) => JsString(payload)
        case None if resolvedSourceType == "json" =>
          // A replaceable JSON input without payload reads an empty entity list.
          JsArray(Seq.empty)
        case None =>
          // The empty-input default is only well-defined for JSON; '[]' is not valid xml/csv/... content.
          throw BadUserInputException(s"Input format '${inputMimeType.getOrElse("")}' was given, but no input data was provided. " +
            "Provide the input payload, or omit the input format to feed an empty JSON input into the replaceable input dataset.")
      }
    }
    val sinkConfigOpt: Option[VariableDataSinkConfig] = replaceableDatasets.sinks.headOption.map { datasetId =>
      VariableDataSinkConfig(datasetConfigJson(datasetId, sinkDatasetType, fixedSinkParameters ++ sinkDatasetParameters, outputFileName(datasetId, sinkDatasetType)), sinkMimeType)
    }
    val resources = resourceContent.map(c => Json.obj(INPUT_FILE_RESOURCE_NAME -> c)).getOrElse(Json.obj())
    val workflowConfig = Json.obj(
      "DataSources" -> dataSourceConfig.toSeq,
      "Sinks" -> sinkConfigOpt.map(_.configJson).toSeq,
      "Resources" -> resources,
      "config" -> Json.obj("autoConfig" -> autoConfig)
    )
    val resourceManager = FileMapResourceManager(
      Files.createTempDirectory(tempFileBaseDir, "variableWorkflowResourceManager"), Map.empty, removeFilesOnGc = true)
    implicit val pluginContext: PluginContext = PluginContext.fromProject(project)
    VariableWorkflowRequestConfig(
      configParameters = ParameterValues(Map(
        "configuration" -> ParameterStringValue(workflowConfig.toString()),
        "configurationType" -> ParameterStringValue(jsonMimeType),
        "optionalPrimaryResourceManager" -> ParameterObjectValue(OptionalPrimaryResourceManagerParameter(Some(resourceManager))),
        WorkflowExecutorFactory.EXECUTION_VARIABLES_PARAMETER -> ParameterObjectValue(TemplateVariablesParameter(executionVariables))
      )),
      variableDataSinkConfig = sinkConfigOpt.map(_.mimeType),
      executionVariables = executionVariables
    )
  }

  /* Builds the (JSON) input entity from the request parameters (form URL encoded or query string).
   * Or returns None if the request is a multipart/form-data request and the input file has been uploaded.
   */
  private[variableWorkflow] def requestToInputResource(mediaType: Option[String])
                                                      (implicit request: Request[_]): Option[JsValue] = {
    if(request.body.isInstanceOf[AnyContentAsMultipartFormData]) {
      // Input resource is part of multipart/form-data request and will be loaded directly into the resource manager.
      return None
    }
    val inputResource = request.body match {
      case AnyContentAsFormUrlEncoded(v) =>
        parametersToJsonResource(v)
      case AnyContentAsJson(jsObject: JsObject) =>
        // The reserved execution-variables key holds overrides (see parseExecutionVariables) and must not become part of the input entity.
        jsObject - EXECUTION_VARIABLES_KEY
      case AnyContentAsJson(jsValue) =>
        jsValue
      case AnyContentAsXml(xml) =>
        JsString(xml.toString())
      case AnyContentAsEmpty if mediaType.isDefined =>
        throw BadUserInputException(s"Content-type (${mediaType.get}) is specified, but request body is empty! " +
            s"If you need to input an 'empty entity', use an empty JSON object or XML element instead as request payload.")
      case AnyContentAsEmpty =>
        // Reserved control parameters (execution variables, dataset config, output type) must not become part of the input entity.
        val inputParameters = request.queryString.filter { case (key, _) => !isReservedQueryParameter(key) }
        if(inputParameters.nonEmpty) {
          parametersToJsonResource(inputParameters)
        } else {
          throw BadUserInputException(s"No input data posted or parameters specified in query string! " +
              s"If you need to input an 'empty entity', use an empty JSON object or XML element instead as request payload.")
        }
      case AnyContentAsRaw(rawBuffer) if mediaType.exists(mt => validMediaTypes.contains(mt)) =>
        val source = Source.fromFile(rawBuffer.asFile)(Codec.UTF8)
        val content =
          try {
            source.mkString
          } finally {
            source.close()
          }
        JsString(content)
      case _ =>
        throwUnsupportedMediaType(request.contentType.getOrElse("-none-"))
    }
    Some(inputResource)
  }

  private def throwUnsupportedMediaType(givenMediaType: String): Nothing = {
    throw UnsupportedMediaTypeException(s"Unsupported payload content type ($givenMediaType). Supported types are: " +
        s"application/json, application/xml, text/csv, text/comma-separated-values, application/octet-stream and application/x-plugin-<PLUGIN_ID>")
  }

  // Transform a parameter map to a JSON object
  private def parametersToJsonResource(params: Map[String, Seq[String]]): JsValue = {
    val jsonProperties = params.toSeq map { case (paramName, paramValues) =>
      val jsValues = JsArray(paramValues.map(JsString.apply))
      (paramName, jsValues)
    }
    JsObject(jsonProperties)
  }

  /**
    * Parses execution variables from a request.
    * Execution variables can be provided as query parameters with the reserved prefix "variable-" (all content types)
    * and in the JSON body under the reserved "executionVariables" key as a simple name-value map.
    *
    * @throws BadUserInputException If the JSON key is present, but does not hold a flat name/value map with string
    *                               values, or if a variable is defined more than once.
    */
  def parseExecutionVariables(implicit request: Request[AnyContent]): TemplateVariables = {
    val fromBody: Map[String, String] = request.body.asJson.flatMap { json =>
      (json \ EXECUTION_VARIABLES_KEY).toOption
    } match {
      case Some(value) =>
        value.asOpt[Map[String, String]].getOrElse(
          throw BadUserInputException(s"The '$EXECUTION_VARIABLES_KEY' key is reserved for execution variables and must hold " +
            s"""a flat name/value map with string values, e.g. {"myVar": "some value"}."""))
      case None =>
        Map.empty
    }
    val fromQuery: Map[String, String] = request.queryString.collect {
      case (key, values) if key.startsWith(EXECUTION_VARIABLES_QUERY_PREFIX) =>
        val name = key.stripPrefix(EXECUTION_VARIABLES_QUERY_PREFIX)
        val distinctValues = values.distinct
        if (distinctValues.size > 1) {
          throw BadUserInputException(s"The execution variable '$name' is given multiple times with different values " +
            s"as '$EXECUTION_VARIABLES_QUERY_PREFIX' query parameters.")
        }
        (name, distinctValues.headOption.getOrElse(""))
    }
    val duplicateNames = fromBody.keySet intersect fromQuery.keySet
    if (duplicateNames.nonEmpty) {
      throw BadUserInputException(s"The following execution variables are defined both under the '$EXECUTION_VARIABLES_KEY' " +
        s"body key and as '$EXECUTION_VARIABLES_QUERY_PREFIX' query parameters: ${duplicateNames.toSeq.sorted.mkString(", ")}")
    }

    TemplateVariables((fromBody ++ fromQuery).map { case (name, value) =>
      TemplateVariable(name, value, scope = VariableScope.execution)
    }.toSeq)
  }
}
