package org.silkframework.util

import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers
import org.silkframework.util.FileUtils._

import java.io.File
import java.nio.file.{FileSystemException, Files, LinkOption}

class FileUtilsTest extends AnyFlatSpec with Matchers {

  behavior of "FileUtils.deleteRecursive"

  it should "delete a directory that contains a broken symlink" in {
    TestFileUtils.withTempDirectory { tempDir =>
      val root = new File(tempDir, "root")
      root.mkdirs()
      val brokenLink = new File(root, "link")
      createSymbolicLink(brokenLink, new File(tempDir, "missing"))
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
      createSymbolicLink(new File(root, "link"), target)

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

  /** Creates a symbolic link, or cancels the test if the system refuses, as Windows does without Developer Mode. */
  private def createSymbolicLink(link: File, target: File): Unit = {
    try {
      Files.createSymbolicLink(link.toPath, target.toPath)
    } catch {
      case ex @ (_: FileSystemException | _: UnsupportedOperationException) =>
        cancel(s"Cannot create symbolic links on this system: ${ex.getMessage}")
    }
  }

  /** Existence that does not follow symlinks, so that a dangling link counts as present. */
  private def exists(file: File): Boolean = Files.exists(file.toPath, LinkOption.NOFOLLOW_LINKS)
}
