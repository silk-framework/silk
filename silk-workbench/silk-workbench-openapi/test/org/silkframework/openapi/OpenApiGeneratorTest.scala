package org.silkframework.openapi

import io.swagger.v3.oas.models.media.{Discriminator, ObjectSchema, StringSchema}
import io.swagger.v3.oas.models.{Components, OpenAPI}
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers

import scala.jdk.CollectionConverters.{CollectionHasAsScala, SetHasAsScala}

class OpenApiGeneratorTest extends AnyFlatSpec with Matchers {

  "OpenApiGenerator" should "sort paths hierarchically" in {
    val paths =
      Seq(
        "/api/workspace/projects/{project}/metadata",
        "/api/workspace/projects/{project}/metadata/addTag",
        "/api/workspace/projects/{project}/metadataExpanded",
        "/workspace/projects/{project}/tags/newTag",
        "/workspace/projects/{project}/tags"
      )

    paths.sortWith(OpenApiGenerator.comparePaths) shouldBe Seq(
      "/api/workspace/projects/{project}/metadata",
      "/api/workspace/projects/{project}/metadataExpanded",
      "/api/workspace/projects/{project}/metadata/addTag",
      "/workspace/projects/{project}/tags",
      "/workspace/projects/{project}/tags/newTag"
    )
  }

  it should "declare the discriminator property in the schemas that a discriminator maps to" in {
    val rule = new ObjectSchema().discriminator(new Discriminator().propertyName("type").mapping("direct", "#/components/schemas/DirectRule"))
    val directRule = new ObjectSchema().addProperty("sourcePath", new StringSchema()).addRequiredItem("sourcePath")
    val openApi = new OpenAPI().components(new Components().addSchemas("Rule", rule).addSchemas("DirectRule", directRule))

    // Generating the spec twice must not add it twice
    for(_ <- 1 to 2) {
      OpenApiGenerator.addDiscriminatorProperties(openApi)
      directRule.getProperties.keySet.asScala.toSeq shouldBe Seq("type", "sourcePath")
      directRule.getProperties.get("type").getEnum.asScala.toSeq shouldBe Seq("direct")
      directRule.getRequired.asScala.toSeq shouldBe Seq("sourcePath", "type")
    }
  }

}
