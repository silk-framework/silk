package controllers.workflowApi.variableWorkflow

import org.silkframework.runtime.validation.BadUserInputException
import play.api.libs.json._

import scala.util.control.NonFatal

/** Configuration of a replaceable input dataset.
  *
  * @param `type`     Dataset plugin ID that reads the uploaded file. Takes precedence over the content type of the file part.
  * @param parameters Overrides of the dataset parameters.
  * @param autoConfig Auto-configure the dataset based on the uploaded file, e.g. detect the separator of a CSV file.
  *                   Detected parameter values take precedence over the given parameters.
  */
case class VariableWorkflowSourceConfig(`type`: Option[String] = None,
                                        parameters: Map[String, String] = Map.empty,
                                        autoConfig: Boolean = false)

/** Configuration of the replaceable output dataset.
  *
  * @param `type`     Dataset plugin ID that writes the response. Takes precedence over the ACCEPT header.
  * @param parameters Overrides of the dataset parameters.
  */
case class VariableWorkflowSinkConfig(`type`: Option[String] = None,
                                      parameters: Map[String, String] = Map.empty)

/** Request configuration of a variable workflow execution, sent as the JSON part 'workflow:config' of a multipart request.
  *
  * @param dataSources        Configuration of replaceable input datasets by dataset ID.
  * @param dataSink           Configuration of the replaceable output dataset.
  * @param executionVariables Overrides of execution variables.
  */
case class VariableWorkflowConfig(dataSources: Map[String, VariableWorkflowSourceConfig] = Map.empty,
                                  dataSink: Option[VariableWorkflowSinkConfig] = None,
                                  executionVariables: Map[String, String] = Map.empty)

object VariableWorkflowConfig {

  /** Dataset parameter values may be given as JSON strings, numbers or booleans. */
  private val parameterValueReads: Reads[String] = Reads {
    case JsString(value) => JsSuccess(value)
    case JsNumber(value) => JsSuccess(value.toString)
    case JsBoolean(value) => JsSuccess(value.toString)
    case _ => JsError("Parameter values must be strings, numbers or booleans.")
  }

  private val parametersReads: Reads[Map[String, String]] = Reads.mapReads[String](parameterValueReads)

  private def strictReads[T](fieldNames: Set[String], reads: Reads[T]): Reads[T] = Reads {
    case obj: JsObject =>
      val unknownFields = obj.keys.diff(fieldNames)
      if (unknownFields.isEmpty) {
        reads.reads(obj)
      } else {
        JsError(s"Unknown fields: ${unknownFields.toSeq.sorted.mkString(", ")}. Allowed fields: ${fieldNames.toSeq.sorted.mkString(", ")}.")
      }
    case _ =>
      JsError("Expected a JSON object.")
  }

  private implicit val sourceConfigReads: Reads[VariableWorkflowSourceConfig] = strictReads(Set("type", "parameters", "autoConfig"), Reads { js =>
    for {
      datasetType <- (js \ "type").validateOpt[String]
      parameters <- (js \ "parameters").validateOpt(parametersReads)
      autoConfig <- (js \ "autoConfig").validateOpt[Boolean]
    } yield VariableWorkflowSourceConfig(datasetType, parameters.getOrElse(Map.empty), autoConfig.getOrElse(false))
  })

  private implicit val sinkConfigReads: Reads[VariableWorkflowSinkConfig] = strictReads(Set("type", "parameters"), Reads { js =>
    for {
      datasetType <- (js \ "type").validateOpt[String]
      parameters <- (js \ "parameters").validateOpt(parametersReads)
    } yield VariableWorkflowSinkConfig(datasetType, parameters.getOrElse(Map.empty))
  })

  private val configReads: Reads[VariableWorkflowConfig] =
    strictReads(Set("dataSources", "dataSink", VariableWorkflowRequestUtils.EXECUTION_VARIABLES_KEY), Reads { js =>
      for {
        dataSources <- (js \ "dataSources").validateOpt[Map[String, VariableWorkflowSourceConfig]]
        dataSink <- (js \ "dataSink").validateOpt[VariableWorkflowSinkConfig]
        executionVariables <- (js \ VariableWorkflowRequestUtils.EXECUTION_VARIABLES_KEY).validateOpt[Map[String, String]]
      } yield VariableWorkflowConfig(dataSources.getOrElse(Map.empty), dataSink, executionVariables.getOrElse(Map.empty))
    })

  /** Parses the request configuration.
    *
    * @throws BadUserInputException If the content is no valid configuration.
    */
  def parse(content: String): VariableWorkflowConfig = {
    val json = try {
      Json.parse(content)
    } catch {
      case NonFatal(ex) =>
        throw BadUserInputException(s"The request configuration is not valid JSON: ${ex.getMessage}")
    }
    configReads.reads(json) match {
      case JsSuccess(config, _) =>
        config
      case JsError(errors) =>
        val details = errors.map { case (path, validationErrors) =>
          s"${if (path.path.isEmpty) "/" else path.toString()}: ${validationErrors.flatMap(_.messages).mkString(", ")}"
        }
        throw BadUserInputException(s"Invalid request configuration. ${details.mkString("; ")}")
    }
  }
}
