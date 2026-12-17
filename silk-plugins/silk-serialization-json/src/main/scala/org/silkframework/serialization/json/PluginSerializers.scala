package org.silkframework.serialization.json

import org.silkframework.runtime.plugin._
import org.silkframework.runtime.serialization.{ReadContext, Serialization, WriteContext}
import org.silkframework.runtime.templating.exceptions.TemplateEvaluationException
import org.silkframework.runtime.validation.BadUserInputException
import org.silkframework.serialization.json.JsonSerializers.{PARAMETERS, TEMPLATES, TYPE}
import play.api.libs.json._

import scala.reflect.ClassTag

object PluginSerializers {

  /**
    * (De-)Serializes plugin parameter values.
    */
  implicit object ParameterValuesJsonFormat extends JsonFormat[ParameterValues] {

    override def read(value: JsValue)(implicit readContext: ReadContext): ParameterValues = {
      read((value \ PARAMETERS).as[JsObject], (value \ TEMPLATES).asOpt[JsObject])
    }

    def read(parameters: JsObject, templates: Option[JsObject]): ParameterValues = {
      val parameterValues = ParameterValues(parameters.value.view.mapValues(readParameters).toMap)
      val templateValues = ParameterValues(templates.map(_.value.view.mapValues(readTemplates).toMap).getOrElse(Map.empty))
      parameterValues merge templateValues
    }

    override def write(value: ParameterValues)(implicit writeContext: WriteContext[JsValue]): JsObject = {
      write(value, failOnInvalidTemplates = true)
    }

    /**
     * Serializes parameter values a JSON.
     *
     * @param value The parameter values to be serialized.
     * @param failOnInvalidTemplates If true, [[TemplateEvaluationException]] will be thrown if a template is invalid, e.g., if a reference variable is not bound.
     *                               If false, invalid templates will resolve to an empty value.
     */
    def write(value: ParameterValues, failOnInvalidTemplates: Boolean)(implicit writeContext: WriteContext[JsValue]): JsObject = {
      val parameters = writeParameters(value, failOnInvalidTemplates)
      val templates = writeTemplates(value)
      if(templates.value.isEmpty) {
        Json.obj(
          PARAMETERS -> parameters
        )
      } else {
        Json.obj(
          PARAMETERS -> parameters,
          TEMPLATES -> templates
        )
      }
    }

    private def readParameters(value: JsValue): ParameterValue = {
      value match {
        case boolean: JsBoolean => ParameterStringValue(boolean.value.toString)
        case str: JsString => ParameterStringValue(str.value)
        case number: JsNumber => ParameterStringValue(number.value.toString())
        case obj: JsObject => ParameterValues(obj.value.view.mapValues(readParameters).toMap)
        case array: JsArray => ParameterValues.empty
        case JsNull => ParameterValues.empty
      }
    }

    private def readTemplates(value: JsValue): ParameterValue = {
      value match {
        case str: JsString => ParameterTemplateValue(str.value)
        case obj: JsObject => ParameterValues(obj.value.view.mapValues(readTemplates).toMap)
        case other: JsValue =>
          throw new IllegalArgumentException(s"Values of type '${other.getClass.getSimpleName}' are not supported as template values!")
      }
    }

    private def writeParameters(params: ParameterValues, failOnInvalidTemplates: Boolean)
                               (implicit writeContext: WriteContext[JsValue]): JsObject = {
      lazy val templateVariables = writeContext.templateVariables.all
      JsObject(
        params.values.collect {
          case (key, ParameterStringValue(strValue)) =>
            (key, JsString(strValue))
          case (key, template: ParameterTemplateValue) =>
            try {
              (key, JsString(templateVariables.resolveMaskedTemplateValue(template.template)))
            } catch {
              case _: TemplateEvaluationException if !failOnInvalidTemplates =>
                (key, JsString(""))
            }
          case (key, parameterObjectValue: ParameterObjectValue) =>
            val value = parameterObjectValue.value(writeContext)
            // First try to find a custom JSON format
            val valueJson = Serialization.formatForDynamicTypeOption[JsValue](value.getClass) match {
              case Some(format) =>
                format.write(value)
              case None =>
                // If no JSON format is found, use the default serialization for plugins
                value match {
                  case plugin: AnyPlugin =>
                    writeParameters(plugin.parameters, failOnInvalidTemplates)
                  case _: AnyRef =>
                    throw new RuntimeException(s"Plugin parameter '$value' cannot be serialized to JSON because it's not a plugin itself and no custom JSON format has been found.")
                }
            }
            (key, valueJson)
          case (key, values: ParameterValues) =>
            (key, writeParameters(values, failOnInvalidTemplates))
        }
      )
    }

    private def writeTemplates(params: ParameterValues): JsObject = {
      JsObject(
        params.values.collect {
          case (key, ParameterTemplateValue(strValue)) =>
            (key, JsString(strValue))
          case (key, values: ParameterValues) =>
            (key, writeTemplates(values))
        }
      )
    }
  }

  /**
    * (De-)Serializes plugins of a provided base type.
    *
    * @tparam T Plugin base type
    */
  class PluginJsonFormat[T <: AnyPlugin : ClassTag](pluginDesc: Option[PluginDescription[T]] = None) extends JsonFormat[T] {

    // Undeclared parameters are rejected instead of being dropped silently. Only affects the wire
    // protocol; persistence stays lenient to load projects written by a version with other parameters.
    // Reported as bad user input, so that a client payload answers with 400 instead of 500.
    def read(value: JsValue, extraParameters: ParameterValues)(implicit readContext: ReadContext): T = {
      val params = ParameterValuesJsonFormat.read(value) merge extraParameters

      try {
        pluginDesc match {
          case Some(plugin) =>
            plugin(params, ignoreNonExistingParameters = false)
          case None =>
            val id = (value \ TYPE).as[JsString].value
            PluginRegistry.create[T](id, params, ignoreNonExistingParameters = false)
        }
      } catch {
        case ex: InvalidPluginParameterValueException =>
          throw BadUserInputException(ex)
      }
    }

    override def read(value: JsValue)(implicit readContext: ReadContext): T = {
      read(value, ParameterValues.empty)
    }

    override def write(value: T)(implicit writeContext: WriteContext[JsValue]): JsObject = {
      // The JSON serialization currently should use prefixed names, so we need to re-serialize the parameters with prefixes.
      val parameters = value.pluginSpec.parameterValues(value)
      Json.obj(
        TYPE -> JsString(value.pluginSpec.id.toString),
      ) ++ ParameterValuesJsonFormat.write(parameters)
    }

  }
}
