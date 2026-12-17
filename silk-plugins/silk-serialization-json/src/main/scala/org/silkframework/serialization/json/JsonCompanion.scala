package org.silkframework.serialization.json

import org.silkframework.runtime.serialization.{ReadContext, WriteContext}
import play.api.libs.json.{Format, JsValue, Json}

/**
  * A companion object for a data class that can be serialized to and from JSON.
  * This is preferred to implementing a JsonFormat directly, since it also allows to annotate the JSON class with OpenAPI annotations and generate the JSON schema.
  * Registered as a JsonFormat with a [[DtoJsonFormat]].
  *
  * @tparam DataClass The data class that is serialized to and from JSON.
  * @tparam JsonClass The JSON class that is used for serialization.
  */
trait JsonCompanion[DataClass, JsonClass] {

  implicit def jsonFormat: Format[JsonClass]

  /** Names the JSON in parse errors, e.g., "mapping rule". */
  protected def jsonName: String = "request"

  def read(json: JsonClass)(implicit readContext: ReadContext): DataClass

  def write(data: DataClass)(implicit writeContext: WriteContext[JsValue]): JsonClass

  /** A parse error is a [[org.silkframework.runtime.validation.BadUserInputException]] that names the JSON path. */
  def readJson(json: JsValue)(implicit readContext: ReadContext): DataClass = {
    read(JsonHelpers.parseDto[JsonClass](json, jsonName))
  }

  def writeJson(data: DataClass)(implicit writeContext: WriteContext[JsValue]): JsValue = {
    Json.toJson(write(data))
  }
}