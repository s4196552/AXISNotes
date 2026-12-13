package app.axis.ondevice

import android.os.Build
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.SystemInstruction
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

// The phone's own AI model on Android: Gemini Nano, run by the OS's AICore service through
// ML Kit's GenAI Prompt API. Notes never leave the phone and no key is involved.
//
// Lifetime (AGENTS.md modularity rules): nothing here runs at startup. Each call gets a
// client, uses it and closes it before returning, so the model is only loaded while a
// request runs and AICore can release it afterwards. One download or request runs at a
// time; status checks don't wait for them.
//
// The library needs Android 8 (API 26); the app supports older phones, so every ML Kit
// class is only touched after the version check.

class OnDeviceError(message: String) : CodedException(message)

class AxisOnDeviceModule : Module() {
  private val lock = Mutex()

  override fun definition() = ModuleDefinition {
    Name("AxisOnDevice")

    // Not behind the lock: Settings can still show the state while a download runs.
    AsyncFunction("status") Coroutine { -> status() }

    // Asks AICore to fetch the model and waits until that ends (done or failed).
    AsyncFunction("download") Coroutine { ->
      lock.withLock {
        if (!supported()) return@withLock unsupported()
        withClient { model ->
          if (model.checkStatus() == FeatureStatus.DOWNLOADABLE) {
            val end = model.download().first {
              it is DownloadStatus.DownloadCompleted || it is DownloadStatus.DownloadFailed
            }
            if (end is DownloadStatus.DownloadFailed) throw OnDeviceError(explain(end.e))
          }
        }
        status()
      }
    }

    AsyncFunction("generate") Coroutine { request: Map<String, Any?> ->
      lock.withLock { generate(request) }
    }
  }

  private fun supported() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O

  private fun unsupported() =
    result("unavailable", "", "The phone's own model needs Android 8 or later.")

  private suspend fun status(): Map<String, Any> {
    if (!supported()) return unsupported()
    return try {
      withClient { model ->
        when (model.checkStatus()) {
          FeatureStatus.AVAILABLE -> {
            val engine = try {
              model.getBaseModelName()
            } catch (e: Exception) {
              ""
            }
            result("available", engine, "")
          }
          FeatureStatus.DOWNLOADABLE ->
            result("downloadable", "", "Gemini Nano is supported here but not downloaded yet.")
          FeatureStatus.DOWNLOADING ->
            result("downloading", "", "Gemini Nano is downloading. Try again when it's done.")
          else -> result("unavailable", "", UNSUPPORTED_DEVICE)
        }
      }
    } catch (e: GenAiException) {
      result("unavailable", "", explain(e))
    } catch (e: Exception) {
      // No AICore at all (most phones and emulators) can surface as a plain exception.
      result("unavailable", "", "$UNSUPPORTED_DEVICE (${e.message ?: e.javaClass.simpleName})")
    }
  }

  private suspend fun generate(request: Map<String, Any?>): Map<String, Any?> {
    if (!supported()) throw OnDeviceError(unsupported()["detail"] as String)
    val system = (request["system"] as? String).orEmpty()
    val prompt = (request["prompt"] as? String).orEmpty()
    if (prompt.isBlank()) throw OnDeviceError("There's nothing to send.")
    val maxOut = (request["maxOutputTokens"] as? Number)?.toInt()
    return try {
      withClient { model ->
        if (model.checkStatus() != FeatureStatus.AVAILABLE) {
          throw OnDeviceError("Gemini Nano isn't ready on this phone. Check Settings → AI.")
        }
        val req =
          if (system.isNotBlank()) {
            generateContentRequest(SystemInstruction(system), TextPart(prompt)) {
              if (maxOut != null) maxOutputTokens = maxOut
            }
          } else {
            generateContentRequest(TextPart(prompt)) {
              if (maxOut != null) maxOutputTokens = maxOut
            }
          }
        // Input and output share a small window (about 4,000 tokens): say so plainly
        // instead of letting a long note fail with a generic error.
        val limit = try {
          model.getTokenLimit()
        } catch (e: Exception) {
          0
        }
        val used = try {
          model.countTokens(req).totalTokens
        } catch (e: Exception) {
          0
        }
        if (limit > 0 && used > limit) {
          throw OnDeviceError(
            "This is too long for the phone's own model (about $used tokens; it takes $limit). Try a shorter note or another provider.",
          )
        }
        val response = model.generateContent(req)
        val text = response.candidates.firstOrNull()?.text.orEmpty()
        val engine = try {
          model.getBaseModelName()
        } catch (e: Exception) {
          ""
        }
        val usage = response.usageMetadata
        mapOf(
          "text" to text,
          "engine" to engine,
          "inputTokens" to usage?.promptTokenCount,
          "outputTokens" to usage?.candidatesTokenCount,
        )
      }
    } catch (e: CodedException) {
      throw e
    } catch (e: GenAiException) {
      throw OnDeviceError(explain(e))
    } catch (e: Exception) {
      throw OnDeviceError("The phone's own model failed: ${e.message ?: e.javaClass.simpleName}")
    }
  }

  /** Runs `block` with a fresh client and always closes it, releasing the model. */
  private suspend fun <T> withClient(block: suspend (GenerativeModel) -> T): T {
    val model = Generation.getClient()
    try {
      return block(model)
    } finally {
      try {
        model.close()
      } catch (e: Exception) {
        // Closing is best effort; the request's own result or error is what matters.
      }
    }
  }

  private fun result(state: String, engine: String, detail: String): Map<String, Any> =
    mapOf(
      "state" to state,
      // The stable name vault allowlists use (`ondevice/gemini-nano`), whatever build of
      // Nano the phone has.
      "model" to if (state == "unavailable") "" else MODEL,
      "engine" to engine,
      "detail" to detail,
    )

  private fun explain(e: GenAiException): String =
    when (e.errorCode) {
      GenAiException.ErrorCode.NOT_AVAILABLE,
      GenAiException.ErrorCode.NOT_SUPPORTED,
      GenAiException.ErrorCode.AICORE_INCOMPATIBLE,
      GenAiException.ErrorCode.FEATURE_NOT_FOUND -> UNSUPPORTED_DEVICE
      GenAiException.ErrorCode.NEEDS_SYSTEM_UPDATE ->
        "Gemini Nano needs a system update on this phone (Android System Intelligence / AICore)."
      GenAiException.ErrorCode.NOT_ENOUGH_DISK_SPACE ->
        "There isn't enough free space on this phone for Gemini Nano."
      GenAiException.ErrorCode.BUSY ->
        "The phone's own model is busy. Try again in a moment."
      GenAiException.ErrorCode.PER_APP_BATTERY_USE_QUOTA_EXCEEDED ->
        "Android has paused the phone's own model for AXISNotes to save battery. Try again later."
      GenAiException.ErrorCode.BACKGROUND_USE_BLOCKED ->
        "The phone's own model only runs while AXISNotes is on screen."
      GenAiException.ErrorCode.REQUEST_TOO_LARGE ->
        "This is too long for the phone's own model. Try a shorter note or another provider."
      else -> "The phone's own model failed: ${e.message ?: "error ${e.errorCode}"}"
    }

  companion object {
    private const val MODEL = "gemini-nano"
    private const val UNSUPPORTED_DEVICE =
      "This phone can't run Gemini Nano. It needs a supported phone (for example a recent Pixel or Galaxy) with AICore, and a locked bootloader."
  }
}
