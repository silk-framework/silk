package org.silkframework.serialization.json

import org.silkframework.runtime.serialization.{ReadContext, WriteContext}
import play.api.libs.json.JsValue

import scala.reflect.ClassTag

/**
  * The JSON format of a [[JsonCompanion]].
  * Separate from the companion, because a registered format needs a public constructor.
  */
class DtoJsonFormat[T: ClassTag, D](companion: JsonCompanion[T, D]) extends JsonFormat[T] {

  override final def read(value: JsValue)(implicit readContext: ReadContext): T = companion.readJson(value)

  override final def write(value: T)(implicit writeContext: WriteContext[JsValue]): JsValue = companion.writeJson(value)
}
