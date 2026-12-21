package controllers.workflowApi.variableWorkflow

import controllers.workflowApi.variableWorkflow.VariableWorkflowMultipartParts.{CONFIG_PART_NAME, DATASET_PART_PREFIX}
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
import org.silkframework.workspace.activity.workflow.{AllReplaceableDatasets, Workflow, WorkflowExecutorFactory}
import play.api.http.MediaRange
import play.api.libs.Files.TemporaryFile
import play.api.libs.json._
import play.api.mvc.MultipartFormData.FilePart
import play.api.mvc._

import java.nio.file.{Files, Path, Paths}
import java.util.Locale
import scala.io.{Codec, Source}
import scala.util.Try
import scala.util.control.NonFatal

/**
  * Helps to handle replaceable workflow requests.
  */
object VariableWorkflowRequestUtils {
  final val INPUT_FILE_RESOURCE_NAME = "variable_workflow_json_input"
  final val OUTPUT_FILE_RESOURCE_NAME = "variable_workflow_output_file"
  private final val MAX_FILE_EXTENSION_LENGTH = 10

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

  /** The dataset type that writes the output, its fixed parameters and the MIME type of the response. */
  private case class SinkFormat(datasetType: String, fixedParameters: Map[String, String], mimeType: String)

  /** Returns the output format of a request.
    * The output type is taken from the request configuration, the 'output:type' query parameter or the ACCEPT header, in this order.
    *
    * @param configuredType The output type of the request configuration.
    * */
  private def requestedSinkFormat(fileBasedPluginIds: Seq[String],
                                  configuredType: Option[String])
                                 (implicit request: Request[_]): SinkFormat = {
    val requestedType = configuredType.map(_ -> s"the request configuration '$CONFIG_PART_NAME'")
      .orElse(request.getQueryString(QUERY_PARAM_OUTPUT_TYPE).map(_ -> s"query parameter '$QUERY_PARAM_OUTPUT_TYPE'"))
    requestedType match {
      case Some((pluginId, origin)) =>
        if (!fileBasedPluginIds.contains(pluginId)) {
          throw BadUserInputException(s"Unsupported output type '$pluginId' in $origin. " +
            "Must be the id of a file-based dataset plugin, e.g. json, xml, csv, file, excel or binaryFile.")
        }
        pluginIdToSinkFormat(pluginId)
      case None =>
        pluginIdFromAcceptedTypes(request.acceptedTypes, fileBasedPluginIds) match {
          case Some(pluginId) =>
            pluginIdToSinkFormat(pluginId)
          case None =>
            acceptedMimeType.find(mimeType => request.accepts(mimeType)) match {
              case Some(mimeType) =>
                acceptedMimeTypeToSinkFormat(mimeType)
              case None =>
                throw NotAcceptableException("Cannot produce response in any of the requested mime types." +
                  s"Need to set the output type either in the query parameter '$QUERY_PARAM_OUTPUT_TYPE' or by setting the accept header. " +
                  "Supported mime types are: " + acceptedMimeType.mkString(", "))
            }
        }
    }
  }

  /** Returns the config of the replaceable output dataset.
    *
    * @param datasetId  The ID of the replaceable output dataset in the workflow.
    * @param parameters Overrides of the dataset parameters.
    */
  private def replaceableDataSinkConfig(datasetId: String,
                                        format: SinkFormat,
                                        parameters: Map[String, String])
                                       (implicit project: Project, userContext: UserContext): VariableDataSinkConfig = {
    val fileName = outputFileName(datasetId, format.datasetType)
    VariableDataSinkConfig(datasetConfigJson(datasetId, format.datasetType, format.fixedParameters ++ parameters, fileName), format.mimeType, fileName)
  }

  /** The file name of the replaceable output dataset. A ZIP file is recognized by its name,
    * so a binary file dataset keeps the suffix of its original file. */
  private def outputFileName(datasetId: String, datasetType: String)
                            (implicit project: Project, userContext: UserContext): String = {
    val isZip = datasetType == BinaryFileDataset.id &&
      originalDatasetParameters(project, datasetId, datasetType).get("file").exists(_.endsWith(".zip"))
    if (isZip) OUTPUT_FILE_RESOURCE_NAME + ".zip" else OUTPUT_FILE_RESOURCE_NAME
  }

  /** The output format for a file-based dataset plugin id. */
  private def pluginIdToSinkFormat(pluginId: String): SinkFormat = {
    pluginId match {
      case "file" => SinkFormat("file", Map("format" -> "N-Triples"), ntriplesMimeType)
      case "xml" => SinkFormat("xml", Map.empty, xmlMimeType)
      case "json" => SinkFormat("json", Map.empty, jsonMimeType)
      case "csv" => SinkFormat("csv", Map.empty, csvMimeType)
      case "excel" => SinkFormat("excel", Map.empty, xlsxMimeType)
      case BinaryFileDataset.id => SinkFormat(BinaryFileDataset.id, Map.empty, BinaryFileDataset.mimeType)
      case pluginId => SinkFormat(pluginId, Map.empty, s"application/x-plugin-$pluginId")
    }
  }

  private def acceptedMimeTypeToSinkFormat(mimeType: String): SinkFormat = {
    mimeType match {
      case "application/json" => SinkFormat("json", Map.empty, mimeType)
      case "application/xml" => SinkFormat("xml", Map.empty, mimeType)
      case "application/n-triples" => SinkFormat("file", Map("format" -> "N-Triples"), mimeType)
      case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => SinkFormat("excel", Map.empty, mimeType)
      case "text/comma-separated-values" | "text/csv" => SinkFormat("csv", Map.empty, mimeType)
      case BinaryFileDataset.mimeType => SinkFormat(BinaryFileDataset.id, Map.empty, mimeType)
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

  case class VariableDataSinkConfig(configJson: JsValue, mimeType: String, fileName: String)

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

  /** A replaceable input dataset and the resource it reads.
    *
    * @param autoConfig Auto-configure the dataset based on the resource it reads.
    */
  private case class ReplaceableInputConfig(datasetId: String,
                                            datasetType: String,
                                            parameters: Map[String, String],
                                            resourceName: String,
                                            autoConfig: Boolean)

  /** An uploaded file, stored as `fileName` in the request's resource directory and registered under `resourceNames`. */
  private[variableWorkflow] case class UploadedInputFile(file: TemporaryFile, fileName: String, resourceNames: Seq[String])

  /** The replaceable inputs of a request with their inline resource contents and uploaded files. */
  private case class VariableWorkflowInputs(sources: Seq[ReplaceableInputConfig] = Seq.empty,
                                            inlineResources: Map[String, JsValue] = Map.empty,
                                            uploadedFiles: Seq[UploadedInputFile] = Seq.empty)

  /** Returns the variable workflow config for a request.
    *
    * The inputs are taken from the request, depending on its form:
    *  - multipart/form-data with 'dataset:<datasetId>' file parts: one uploaded file per replaceable input dataset.
    *  - multipart/form-data without dataset parts: the first uploaded file feeds the single replaceable input dataset.
    *  - any other request: the request body or the query parameters feed the single replaceable input dataset.
    * The data sink type is taken from the request configuration, the 'output:type' query parameter or the ACCEPT header.
    **/
  def requestToWorkflowConfig(workflowTask: Task[Workflow],
                              fileBasedPluginIds: Seq[String])
                             (implicit request: Request[AnyContent], userContext: UserContext, project: Project): VariableWorkflowRequestConfig  = {
    val replaceableDatasets = workflowTask.data.allReplaceableDatasets(project)
    if (replaceableDatasets.sinks.size > 1) {
      throw BadUserInputException(s"Workflow task '${workflowTask.label()}' must contain at most one replaceable output dataset. " +
        s"Instead it has ${replaceableDatasets.sinks.size} replaceable outputs.")
    }
    val mediaType = request.contentType map { mediaType =>
      if(customMimeTypeRegex.findFirstIn(mediaType).isEmpty && !validMediaTypes.contains(mediaType)) {
        throwUnsupportedMediaType(mediaType)
      }
      mediaType
    }
    val multipartParts = request.body.asMultipartFormData.map(VariableWorkflowMultipartParts.apply)
    val requestConfig = multipartParts.flatMap(_.config)
    requestConfig.foreach(config => validateRequestConfig(config, replaceableDatasets))
    val inputConfig = requestInputConfig(requestConfig, replaceableDatasets.dataSources, fileBasedPluginIds)
    val inputs = multipartParts match {
      case Some(parts) if parts.isMultiInput =>
        datasetPartInputs(parts, replaceableDatasets.dataSources, inputConfig, fileBasedPluginIds)
      case Some(parts) =>
        legacyUploadInput(workflowTask, parts, replaceableDatasets.dataSources, mediaType, inputConfig, fileBasedPluginIds)
      case None =>
        requestBodyInput(workflowTask, replaceableDatasets.dataSources, mediaType, inputConfig, fileBasedPluginIds)
    }
    val sinkParameters = requestConfig match {
      case Some(config) => config.dataSink.map(_.parameters).getOrElse(Map.empty)
      case None => datasetParametersFromQuery(QUERY_DATA_SINK_CONFIG_PREFIX)
    }
    val configuredSinkType = requestConfig.flatMap(_.dataSink).flatMap(_.`type`)
    val sinkConfig = replaceableDatasets.sinks.headOption.map(datasetId =>
      replaceableDataSinkConfig(datasetId, requestedSinkFormat(fileBasedPluginIds, configuredSinkType), sinkParameters))
    for (sink <- sinkConfig if inputs.uploadedFiles.exists(_.resourceNames.contains(sink.fileName))) {
      throw BadUserInputException(s"An uploaded input file cannot be stored as '${sink.fileName}', because the replaceable output dataset writes to this file.")
    }
    val executionVariables = withRequestConfigVariables(parseExecutionVariables, requestConfig.map(_.executionVariables).getOrElse(Map.empty))
    variableWorkflowRequestConfig(inputs.sources, inputs.inlineResources, sinkConfig, uploadedFilesResourceManager(inputs.uploadedFiles), executionVariables)
  }

  /** Checks that the request configuration only configures replaceable datasets of the workflow
    * and is not combined with configuration query parameters. */
  private def validateRequestConfig(config: VariableWorkflowConfig,
                                    replaceableDatasets: AllReplaceableDatasets)
                                   (implicit request: Request[_]): Unit = {
    val unknownInputs = config.dataSources.keySet.diff(replaceableDatasets.dataSources.toSet)
    if (unknownInputs.nonEmpty) {
      throw BadUserInputException(s"The request configuration '$CONFIG_PART_NAME' configures datasets that are no replaceable inputs " +
        s"of the workflow: ${unknownInputs.toSeq.sorted.mkString(", ")}.")
    }
    if (config.dataSink.isDefined && replaceableDatasets.sinks.isEmpty) {
      throw BadUserInputException(s"The request configuration '$CONFIG_PART_NAME' configures a data sink, but the workflow has no replaceable output dataset.")
    }
    if (config.dataSink.exists(_.`type`.isDefined) && request.getQueryString(QUERY_PARAM_OUTPUT_TYPE).isDefined) {
      throw BadUserInputException(s"The output type is set both in the request configuration '$CONFIG_PART_NAME' and in the " +
        s"query parameter '$QUERY_PARAM_OUTPUT_TYPE'. Set it only in the request configuration.")
    }
    val queryConfigParameters = request.queryString.keys.filter(_.startsWith(QUERY_CONFIG_PREFIX))
    if (queryConfigParameters.nonEmpty) {
      throw BadUserInputException(s"The query parameters ${queryConfigParameters.toSeq.sorted.mkString(", ")} cannot be combined with the " +
        s"request configuration '$CONFIG_PART_NAME'. Move them into the request configuration.")
    }
  }

  /** The configuration of each replaceable input dataset, either from the request configuration or from the query.
    * Query parameters do not name a dataset: source parameters are therefore only accepted for a single replaceable input,
    * while auto-configuration applies to all inputs. */
  private def requestInputConfig(requestConfig: Option[VariableWorkflowConfig],
                                 replaceableInputs: Seq[String],
                                 fileBasedPluginIds: Seq[String])
                                (implicit request: Request[_]): String => VariableWorkflowSourceConfig = {
    requestConfig match {
      case Some(config) =>
        for ((datasetId, sourceConfig) <- config.dataSources; pluginId <- sourceConfig.`type` if !fileBasedPluginIds.contains(pluginId)) {
          throw BadUserInputException(s"Unsupported type '$pluginId' of the replaceable input dataset '$datasetId' in the request configuration " +
            s"'$CONFIG_PART_NAME'. Must be the id of a file-based dataset plugin, e.g. json, xml, csv, excel or binaryFile.")
        }
        datasetId => config.dataSources.getOrElse(datasetId, VariableWorkflowSourceConfig())
      case None =>
        val queryParameters = datasetParametersFromQuery()
        if (queryParameters.nonEmpty && replaceableInputs.size > 1) {
          throw BadUserInputException(s"The '$QUERY_DATA_SOURCE_CONFIG_PREFIX*' query parameters cannot be assigned to one of the " +
            s"${replaceableInputs.size} replaceable input datasets. Configure the input datasets in the request configuration '$CONFIG_PART_NAME' instead.")
        }
        val autoConfig = request.getQueryString(QUERY_CONFIG_PARAM_AUTO_CONFIG).map(_.trim).contains("true")
        _ => VariableWorkflowSourceConfig(parameters = queryParameters, autoConfig = autoConfig)
    }
  }

  /** The replaceable input dataset `datasetId` with its request configuration.
    *
    * @param defaultType Dataset type if the request configuration does not set one.
    */
  private def replaceableInput(datasetId: String,
                               config: VariableWorkflowSourceConfig,
                               defaultType: => String,
                               resourceName: String): ReplaceableInputConfig = {
    ReplaceableInputConfig(datasetId, config.`type`.getOrElse(defaultType), config.parameters, resourceName, config.autoConfig)
  }

  /** The content type of an uploaded file part without parameters. */
  private def partMediaType(part: FilePart[TemporaryFile]): Option[String] = {
    part.contentType.map(VariableWorkflowMultipartParts.mediaTypeWithoutParameters)
  }

  /** Inputs of a request that uploads one file per replaceable input dataset via 'dataset:<datasetId>' parts. */
  private def datasetPartInputs(parts: VariableWorkflowMultipartParts,
                                replaceableInputs: Seq[String],
                                inputConfig: String => VariableWorkflowSourceConfig,
                                fileBasedPluginIds: Seq[String]): VariableWorkflowInputs = {
    val missingInputs = replaceableInputs.filterNot(parts.datasetFiles.contains)
    val unknownInputs = parts.datasetFiles.keys.filterNot(replaceableInputs.contains).toSeq.sorted
    if (missingInputs.nonEmpty || unknownInputs.nonEmpty) {
      val missing = if (missingInputs.nonEmpty) s" Missing parts: ${missingInputs.map(DATASET_PART_PREFIX + _).mkString(", ")}." else ""
      val unknown = if (unknownInputs.nonEmpty) s" Parts of datasets that are no replaceable inputs of the workflow: ${unknownInputs.map(DATASET_PART_PREFIX + _).mkString(", ")}." else ""
      throw BadUserInputException(s"Each replaceable input dataset needs exactly one dataset part.$missing$unknown")
    }
    val inputs = for (datasetId <- replaceableInputs) yield {
      val part = parts.datasetFiles(datasetId)
      def contentTypeDatasetType: String = {
        val contentType = partMediaType(part).getOrElse(throw BadUserInputException(s"The dataset part '$DATASET_PART_PREFIX$datasetId' has no content type. " +
          s"Set the content type of the part or the dataset type in the request configuration '$CONFIG_PART_NAME'."))
        sourceDatasetTypeForMediaType(Some(contentType), fileBasedPluginIds)
      }
      // Dataset IDs are safe file names and unique, so the stored files neither escape the resource directory nor collide.
      val resourceName = datasetId + uploadedFileExtension(part.filename)
      (replaceableInput(datasetId, inputConfig(datasetId), contentTypeDatasetType, resourceName), UploadedInputFile(part.ref, resourceName, Seq(resourceName)))
    }
    VariableWorkflowInputs(sources = inputs.map(_._1), uploadedFiles = inputs.map(_._2))
  }

  /** Input of a multipart request without dataset parts: the first uploaded file feeds the single replaceable input dataset. */
  private def legacyUploadInput(workflowTask: Task[Workflow],
                                parts: VariableWorkflowMultipartParts,
                                replaceableInputs: Seq[String],
                                mediaType: Option[String],
                                inputConfig: String => VariableWorkflowSourceConfig,
                                fileBasedPluginIds: Seq[String]): VariableWorkflowInputs = {
    checkSingleReplaceableInput(workflowTask, replaceableInputs)
    replaceableInputs.headOption match {
      case Some(datasetId) =>
        val file = parts.legacyFile.getOrElse(throw BadUserInputException(s"No input file has been uploaded for the replaceable input dataset " +
          s"'$datasetId'. Upload it as file part '$DATASET_PART_PREFIX$datasetId'."))
        val fileName = uploadedFileName(file.filename)
        VariableWorkflowInputs(
          sources = Seq(replaceableInput(datasetId, inputConfig(datasetId),
            sourceDatasetTypeForMediaType(partMediaType(file).orElse(mediaType), fileBasedPluginIds), INPUT_FILE_RESOURCE_NAME)),
          uploadedFiles = Seq(UploadedInputFile(file.ref, fileName, Seq(INPUT_FILE_RESOURCE_NAME, fileName)))
        )
      case None =>
        VariableWorkflowInputs()
    }
  }

  /** Input of a request that is not multipart/form-data: the request body or the query parameters feed the single replaceable input dataset. */
  private def requestBodyInput(workflowTask: Task[Workflow],
                               replaceableInputs: Seq[String],
                               mediaType: Option[String],
                               inputConfig: String => VariableWorkflowSourceConfig,
                               fileBasedPluginIds: Seq[String])
                              (implicit request: Request[AnyContent]): VariableWorkflowInputs = {
    checkSingleReplaceableInput(workflowTask, replaceableInputs)
    replaceableInputs.headOption match {
      case Some(datasetId) =>
        VariableWorkflowInputs(
          sources = Seq(replaceableInput(datasetId, inputConfig(datasetId),
            sourceDatasetTypeForMediaType(mediaType, fileBasedPluginIds), INPUT_FILE_RESOURCE_NAME)),
          inlineResources = Map(INPUT_FILE_RESOURCE_NAME -> requestToInputResource(mediaType))
        )
      case None =>
        VariableWorkflowInputs()
    }
  }

  private def checkSingleReplaceableInput(workflowTask: Task[Workflow], replaceableInputs: Seq[String]): Unit = {
    if (replaceableInputs.size > 1) {
      throw BadUserInputException(s"Workflow task '${workflowTask.label()}' has ${replaceableInputs.size} replaceable input datasets " +
        s"(${replaceableInputs.mkString(", ")}). Upload one input file per replaceable input dataset in a multipart/form-data request " +
        s"with file parts named '$DATASET_PART_PREFIX<datasetId>'.")
    }
  }

  /** The extension of an uploaded file name, if it is a plain alphanumeric one.
    * It is kept, because file-based datasets recognize ZIP archives by their file name. */
  private def uploadedFileExtension(fileName: String): String = {
    val baseName = fileName.substring(fileName.lastIndexWhere(c => c == '/' || c == '\\') + 1)
    val dotIndex = baseName.lastIndexOf('.')
    val extension = if (dotIndex >= 0) baseName.substring(dotIndex + 1) else ""
    if (extension.nonEmpty && extension.length <= MAX_FILE_EXTENSION_LENGTH && extension.forall(c => c < 128 && c.isLetterOrDigit)) {
      "." + extension.toLowerCase(Locale.ROOT)
    } else {
      ""
    }
  }

  /** The last path segment of an uploaded file name.
    * Otherwise someone could send a path like '../../home/foo/bar.txt' to write to other files on the system. */
  private def uploadedFileName(fileName: String): String = {
    Try(Paths.get(fileName).getFileName).toOption
      .flatMap(Option(_))
      .map(_.toString)
      .filter(name => name.nonEmpty && name != "." && name != "..")
      .getOrElse(INPUT_FILE_RESOURCE_NAME)
  }

  /** Stores the uploaded files in a new resource directory that is removed when the resource manager is garbage collected.
    * The files are kept that long, because the workflow execution can be restarted. */
  private[variableWorkflow] def uploadedFilesResourceManager(uploadedFiles: Seq[UploadedInputFile]): FileMapResourceManager = {
    val baseDir = Files.createTempDirectory(tempFileBaseDir, "variableWorkflowResourceManager")
    try {
      val fileMap = uploadedFiles.flatMap { uploadedFile =>
        val storedFile = baseDir.resolve(uploadedFile.fileName)
        uploadedFile.file.moveTo(storedFile, replace = true)
        uploadedFile.resourceNames.map(_ -> storedFile)
      }
      FileMapResourceManager(baseDir, fileMap.toMap, removeFilesOnGc = true)
    } catch {
      case NonFatal(ex) =>
        // No resource manager exists yet that would remove the files that have already been stored.
        FileUtils.toFileUtils(baseDir.toFile).deleteRecursive()
        throw ex
    }
  }

  /** Adds the execution variables of the request configuration. */
  private def withRequestConfigVariables(variables: TemplateVariables, configVariables: Map[String, String]): TemplateVariables = {
    val duplicateNames = variables.variables.map(_.name).toSet.intersect(configVariables.keySet)
    if (duplicateNames.nonEmpty) {
      throw BadUserInputException(s"The following execution variables are defined both in the request configuration '$CONFIG_PART_NAME' " +
        s"and as '$EXECUTION_VARIABLES_QUERY_PREFIX' query parameters: ${duplicateNames.toSeq.sorted.mkString(", ")}")
    }
    TemplateVariables(variables.variables ++ configVariables.map { case (name, value) =>
      TemplateVariable(name, value, scope = VariableScope.execution)
    })
  }

  /** Builds the parameters of the workflow executor from the resolved inputs and output. */
  private def variableWorkflowRequestConfig(sources: Seq[ReplaceableInputConfig],
                                            inlineResources: Map[String, JsValue],
                                            sinkConfig: Option[VariableDataSinkConfig],
                                            resourceManager: FileMapResourceManager,
                                            executionVariables: TemplateVariables)
                                           (implicit project: Project, userContext: UserContext): VariableWorkflowRequestConfig = {
    val workflowConfig = Json.obj(
      "DataSources" -> sources.map(source => datasetConfigJson(source.datasetId, source.datasetType, source.parameters, source.resourceName)),
      "Sinks" -> sinkConfig.map(_.configJson).toSeq,
      "Resources" -> JsObject(inlineResources),
      "config" -> Json.obj("autoConfigDataSources" -> sources.filter(_.autoConfig).map(_.datasetId))
    )
    implicit val pluginContext: PluginContext = PluginContext.fromProject(project)
    VariableWorkflowRequestConfig(
      configParameters = ParameterValues(Map(
        "configuration" -> ParameterStringValue(workflowConfig.toString()),
        "configurationType" -> ParameterStringValue(jsonMimeType),
        "optionalPrimaryResourceManager" -> ParameterObjectValue(OptionalPrimaryResourceManagerParameter(Some(resourceManager))),
        WorkflowExecutorFactory.EXECUTION_VARIABLES_PARAMETER -> ParameterObjectValue(TemplateVariablesParameter(executionVariables))
      )),
      variableDataSinkConfig = sinkConfig.map(_.mimeType),
      executionVariables = executionVariables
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
    val sinkFormat = outMime match {
      // Custom file-based plugin output types, mirroring the HTTP endpoint (pluginIdFromAcceptedTypes).
      case CustomMimeType(pluginId) if fileBasedPluginIds.contains(pluginId) => SinkFormat(pluginId, Map.empty, outMime)
      case accepted if acceptedMimeType.contains(accepted) => acceptedMimeTypeToSinkFormat(accepted)
      case unsupported =>
        throw NotAcceptableException(s"Unsupported output type '$unsupported'. Supported: ${acceptedMimeType.mkString(", ")} " +
          "and application/x-plugin-<PLUGIN_ID> for file-based plugins.")
    }

    val sources = replaceableDatasets.dataSources.headOption.toSeq.map { dataSourceId =>
      ReplaceableInputConfig(dataSourceId, resolvedSourceType, sourceDatasetParameters, INPUT_FILE_RESOURCE_NAME, autoConfig)
    }
    val inlineResources: Map[String, JsValue] = sources.headOption.map { _ =>
      val content = inputPayload match {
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
      INPUT_FILE_RESOURCE_NAME -> content
    }.toMap
    val sinkConfig = replaceableDatasets.sinks.headOption.map(datasetId => replaceableDataSinkConfig(datasetId, sinkFormat, sinkDatasetParameters))
    variableWorkflowRequestConfig(sources, inlineResources, sinkConfig, uploadedFilesResourceManager(Seq.empty), executionVariables)
  }

  /* Builds the (JSON) input entity from the request body or the request parameters (form URL encoded or query string). */
  private[variableWorkflow] def requestToInputResource(mediaType: Option[String])
                                                      (implicit request: Request[_]): JsValue = {
    request.body match {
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
