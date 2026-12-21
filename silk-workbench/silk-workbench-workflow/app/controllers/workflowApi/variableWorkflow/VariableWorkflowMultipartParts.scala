package controllers.workflowApi.variableWorkflow

import org.silkframework.runtime.validation.BadUserInputException
import play.api.http.MediaType
import play.api.libs.Files.TemporaryFile
import play.api.mvc.MultipartFormData
import play.api.mvc.MultipartFormData.FilePart

import java.nio.charset.{CharacterCodingException, Charset, IllegalCharsetNameException, StandardCharsets, UnsupportedCharsetException}
import java.nio.file.Files

/** The parts of a multipart/form-data variable workflow request, classified by their part names.
  *
  * Reserved part names follow the grammar '<kind>:<name>'. Dataset IDs cannot contain ':', so these names never clash with them:
  *  - 'dataset:<datasetId>' (file part): input file of the replaceable input dataset.
  *  - 'workflow:config' (file or text part): the request configuration as JSON, see [[VariableWorkflowConfig]].
  * A request without dataset parts is a legacy single-input request: its part names are not restricted,
  * the first file part other than the request configuration feeds the replaceable input.
  *
  * @param datasetFiles Input files by dataset ID.
  * @param legacyFile   Input file of a legacy request without dataset parts.
  * @param config       The request configuration.
  */
case class VariableWorkflowMultipartParts(datasetFiles: Map[String, FilePart[TemporaryFile]],
                                          legacyFile: Option[FilePart[TemporaryFile]],
                                          config: Option[VariableWorkflowConfig]) {

  /** True if input files are assigned to datasets explicitly via dataset parts. */
  def isMultiInput: Boolean = datasetFiles.nonEmpty
}

object VariableWorkflowMultipartParts {

  final val DATASET_PART_PREFIX = "dataset:"
  final val CONFIG_PART_NAME = "workflow:config"
  /** Maximum size of a request configuration file in bytes. File parts are otherwise only limited by the maximum upload size. */
  final val MAX_CONFIG_FILE_SIZE = 1024 * 1024

  /** The media type of a content type without parameters, e.g. 'text/csv' for 'text/csv; charset=utf-8'.
    * Play passes the content types of file parts on unparsed. */
  def mediaTypeWithoutParameters(contentType: String): String = {
    MediaType.parse(contentType).map(mediaType => s"${mediaType.mediaType}/${mediaType.mediaSubType}").getOrElse(contentType)
  }

  /** Classifies the parts of a multipart request.
    *
    * @throws BadUserInputException If the parts violate the part name grammar.
    */
  def apply(formData: MultipartFormData[TemporaryFile]): VariableWorkflowMultipartParts = {
    val (datasetParts, otherFiles) = formData.files.partition(_.key.startsWith(DATASET_PART_PREFIX))
    val (configFiles, legacyFiles) = otherFiles.partition(_.key == CONFIG_PART_NAME)
    val configTexts = formData.dataParts.getOrElse(CONFIG_PART_NAME, Seq.empty)
    val otherTextNames = formData.dataParts.keySet - CONFIG_PART_NAME

    for (name <- otherTextNames if name.startsWith(DATASET_PART_PREFIX)) {
      throw BadUserInputException(s"The input of dataset part '$name' must be uploaded as a file part (with a file name), not as a text part.")
    }
    val repeatedDatasetParts = datasetParts.groupBy(_.key).collect { case (name, parts) if parts.size > 1 => name }
    if (repeatedDatasetParts.nonEmpty) {
      throw BadUserInputException(s"Each dataset part may only be given once. Repeated parts: ${repeatedDatasetParts.toSeq.sorted.mkString(", ")}.")
    }
    if (configFiles.size + configTexts.size > 1) {
      throw BadUserInputException(s"The request configuration part '$CONFIG_PART_NAME' may only be given once.")
    }
    val unexpectedPartNames = legacyFiles.map(_.key) ++ otherTextNames
    if (datasetParts.nonEmpty && unexpectedPartNames.nonEmpty) {
      throw BadUserInputException(s"Requests with dataset parts only accept parts named '$DATASET_PART_PREFIX<datasetId>' and '$CONFIG_PART_NAME'. " +
        s"Unexpected parts: ${unexpectedPartNames.distinct.sorted.mkString(", ")}.")
    }

    val configContent = configTexts.headOption.orElse(configFiles.headOption.map(readConfigFile))
    VariableWorkflowMultipartParts(
      datasetFiles = datasetParts.map(part => part.key.stripPrefix(DATASET_PART_PREFIX) -> part).toMap,
      legacyFile = legacyFiles.headOption,
      config = configContent.map(VariableWorkflowConfig.parse)
    )
  }

  /** Reads a request configuration file in the charset of its content type, UTF-8 by default.
    * Text parts need no such handling, because Play always decodes them as UTF-8. */
  private def readConfigFile(file: FilePart[TemporaryFile]): String = {
    val charsetName = file.contentType.flatMap(MediaType.parse(_)).flatMap(_.parameters.collectFirst {
      case (name, Some(value)) if name.equalsIgnoreCase("charset") => value
    })
    if (Files.size(file.ref.path) > MAX_CONFIG_FILE_SIZE) {
      throw BadUserInputException(s"The request configuration part '$CONFIG_PART_NAME' must not be larger than $MAX_CONFIG_FILE_SIZE bytes.")
    }
    try {
      Files.readString(file.ref.path, charsetName.map(Charset.forName).getOrElse(StandardCharsets.UTF_8))
    } catch {
      case _: IllegalCharsetNameException | _: UnsupportedCharsetException =>
        throw BadUserInputException(s"Unsupported charset '${charsetName.getOrElse("")}' of the request configuration part '$CONFIG_PART_NAME'.")
      case ex: CharacterCodingException =>
        throw BadUserInputException(s"The request configuration part '$CONFIG_PART_NAME' is not encoded in " +
          s"${charsetName.getOrElse(StandardCharsets.UTF_8.name())}: ${ex.getMessage}")
    }
  }
}
