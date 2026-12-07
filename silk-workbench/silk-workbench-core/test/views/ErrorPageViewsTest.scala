package views

import config.WorkbenchConfig.WorkspaceReact
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.must.Matchers
import org.silkframework.runtime.validation.ServiceUnavailableException
import play.api.{Environment, UnexpectedException}
import play.api.mvc.Session
import play.api.test.FakeRequest

class ErrorPageViewsTest extends AnyFlatSpec with Matchers {
  private val workspaceReact = new WorkspaceReact(Environment.simple()) {
    override def styleLinks: Seq[String] = Seq.empty
  }

  "The server error page" should "provide a closed native disclosure for the stack trace" in {
    val cause = new IllegalArgumentException("<inner cause>")
    cause.setStackTrace(Array(new StackTraceElement("example.Loader", "load", "Loader.scala", 30)))
    val failure = new IllegalStateException("Test failure", cause)
    failure.setStackTrace(Array(
      new StackTraceElement("example.Action", "run", "Action.scala", 10),
      new StackTraceElement("example.Action", "call", "Action.scala", 20)
    ))
    val exception = UnexpectedException(unexpected = Some(failure))
    val html = views.html.serverError(exception, "danger")(Session(), workspaceReact).body

    val stacktrace = Seq(
      "java.lang.IllegalStateException: Test failure",
      "\tat example.Action.run(Action.scala:10)",
      "\tat example.Action.call(Action.scala:20)",
      "Caused by: java.lang.IllegalArgumentException: &lt;inner cause&gt;",
      "\tat example.Loader.load(Loader.scala:30)"
    ).mkString(System.lineSeparator())
    val traceBlock = """(?s)<pre\b[^>]*><code\s+class="error-details-stacktrace">(.*?)</code></pre>""".r
    traceBlock.findFirstMatchIn(html).map(_.group(1)) mustBe Some(stacktrace)
    html must include ("<details class=\"eccgui-typography__contentblock\">")
    html must include ("<summary>Stacktrace</summary>")
    html must include (exception.id)
    html must not include ("jquery")
    html must not include ("slideToggle")
  }

  it should "omit the disclosure and exception ID when details are disabled" in {
    val exception = UnexpectedException(unexpected = Some(ServiceUnavailableException("Logs are unavailable")))
    val html = views.html.serverError(exception, "info", showExceptionId = false, showDetails = false,
      details = Some("Logs are unavailable"))(Session(), workspaceReact).body

    html must include ("Logs are unavailable")
    html must not include ("<details")
    html must not include ("<summary")
    html must not include ("Show details")
    html must not include (exception.id)
    html must not include ("jquery")
  }

  "The client error page" should "render its message without jQuery assets from the shared layout" in {
    val html = views.html.clientError("Invalid parameter")(FakeRequest(), workspaceReact).body

    html must include ("Invalid parameter")
    html must not include ("jquery")
  }
}
