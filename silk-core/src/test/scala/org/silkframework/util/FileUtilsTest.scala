package org.silkframework.util

import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers
import org.silkframework.util.FileUtils._

import java.io.File
import java.nio.file.{Files, LinkOption}

class FileUtilsTest extends AnyFlatSpec with Matchers {

  behavior of "FileUtils.deleteRecursive"

  it should "delete a directory that contains a broken symlink" in {
    // A dangling link is what the uv wheel cache leaves behind once its link targets have been removed.
    TestFileUtils.withTempDirectory { tempDir =>
      val root = new File(tempDir, "uv")
      val packageDir = new File(root, "pyjwt")
      packageDir.mkdirs()
      val brokenLink = new File(packageDir, "link")
      Files.createSymbolicLink(brokenLink.toPath, new File(root, "vanished").toPath)
      brokenLink.exists shouldBe false // follows the link, so a dangling link looks absent

      root.deleteRecursive()

      exists(root) shouldBe false
    }
  }

  it should "delete a symlinked directory as the link, leaving its target intact" in {
    TestFileUtils.withTempDirectory { tempDir =>
      val target = new File(tempDir, "target")
      target.mkdirs()
      val payload = new File(target, "payload")
      Files.writeString(payload.toPath, "content")

      val root = new File(tempDir, "root")
      root.mkdirs()
      Files.createSymbolicLink(new File(root, "link").toPath, target.toPath)

      root.deleteRecursive()

      exists(root) shouldBe false
      payload.exists shouldBe true
    }
  }

  it should "delete a nested directory tree" in {
    TestFileUtils.withTempDirectory { tempDir =>
      val root = new File(tempDir, "root")
      val nested = new File(root, "a/b")
      nested.mkdirs()
      Files.writeString(new File(nested, "file").toPath, "content")

      root.deleteRecursive()

      exists(root) shouldBe false
    }
  }

  it should "keep the base directory when asked to" in {
    TestFileUtils.withTempDirectory { tempDir =>
      val root = new File(tempDir, "root")
      val nested = new File(root, "a")
      nested.mkdirs()

      root.deleteRecursive(keepBaseFile = true)

      root.exists shouldBe true
      exists(nested) shouldBe false
    }
  }

  /** Existence that does not follow symlinks, so that a dangling link counts as present. */
  private def exists(file: File): Boolean = Files.exists(file.toPath, LinkOption.NOFOLLOW_LINKS)
}
