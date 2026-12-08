package views

import com.typesafe.config.ConfigFactory
import config.WorkbenchConfig.WorkspaceReact
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.must.Matchers
import play.api.Environment
import play.api.test.FakeRequest

class ConfigViewTest extends AnyFlatSpec with Matchers {
  "The configuration view" should "render escaped disclosures with distinct paths for nested and literal keys" in {
    val config = ConfigFactory.parseString(
      """server.host = "<nested>"
        |"server.host" = "<literal>"
        |""".stripMargin
    )
    val workspaceReact = new WorkspaceReact(Environment.simple()) {
      override def styleLinks: Seq[String] = Seq.empty
    }
    val html = views.html.configView(config)(FakeRequest(), workspaceReact).body

    html must include ("<ul style=\"--config-tree-depth: 0\">")
    html must include ("<ul style=\"--config-tree-depth: 1\">")
    html must include ("<details data-config-path=\"server\">")
    html must include ("<details data-config-path=\"server.host\">")
    html must include ("<details data-config-path=\"&quot;server.host&quot;\">")
    html must include ("<summary data-config-search>host</summary>")
    html must include ("<li class=\"config-tree__metadata-value\" data-config-search>Value: ")
    html must include ("&lt;nested&gt;")
    html must include ("&lt;literal&gt;")
    html must include ("Comments:")
    html must include ("Origin:")
    html must include ("configView.js")
    html must include ("configView.css")
    html must not include ("jstree")
    html must not include ("jquery")
  }
}
