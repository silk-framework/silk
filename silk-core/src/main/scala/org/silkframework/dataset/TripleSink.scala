package org.silkframework.dataset

import org.silkframework.config.Prefixes
import org.silkframework.entity.ValueType
import org.silkframework.runtime.activity.UserContext

/**
  * An experimental trait to extend sinks to be able to write triples.
  */
trait TripleSink extends CloseableDataset {
  def init()(implicit userContext: UserContext, prefixes: Prefixes): Unit

  /**
    * Writes a single triple.
    *
    * @param valueType   The type of the object.
    * @param subjectType The type of the subject, which is either a URI or a blank node.
    */
  def writeTriple(subject: String, predicate: String, obj: String, valueType: ValueType, subjectType: ValueType = ValueType.URI)
                 (implicit userContext: UserContext): Unit
}
