package expo.modules.offlinetts

import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class OfflineTtsModule : Module() {

  private val baseDir: File
    get() = appContext.reactContext?.filesDir ?: appContext.cacheDirectory

  private fun isSupportedAbi(): Boolean =
    Build.SUPPORTED_ABIS.any { it in SUPPORTED_ABIS }

  private fun ensureSupportedAbi() {
    if (!isSupportedAbi()) {
      val abi = Build.SUPPORTED_ABIS.firstOrNull() ?: "unknown"
      throw IllegalStateException(
        "Offline Bengali is not available for this device architecture ($abi).",
      )
    }
  }

  override fun definition() = ModuleDefinition {
    Name("OfflineTts")

    Events("onVoiceDownloadProgress")

    AsyncFunction("isSupported") {
      isSupportedAbi()
    }

    AsyncFunction("isVoiceDownloaded") {
      OfflineVoice.isDownloaded(baseDir)
    }

    AsyncFunction("voiceDownloadSize") {
      OfflineVoice.TOTAL_BYTES.toDouble()
    }

    AsyncFunction("downloadVoice") { promise: Promise ->
      Thread {
        try {
          ensureSupportedAbi()
          OfflineVoice.downloadAndPrepare(baseDir) { downloaded ->
            sendEvent(
              "onVoiceDownloadProgress",
              mapOf(
                "downloadedBytes" to downloaded.toDouble(),
                "totalBytes" to OfflineVoice.TOTAL_BYTES.toDouble(),
              ),
            )
          }
          promise.resolve(null)
        } catch (e: Exception) {
          promise.reject(
            "OFFLINE_TTS_DOWNLOAD_FAILED",
            e.message ?: "The offline voice download failed",
            e,
          )
        }
      }.start()
    }

    AsyncFunction("deleteVoice") { promise: Promise ->
      Thread {
        try {
          try {
            OfflineTtsEngine.release()
          } catch (_: LinkageError) {
            // The native libraries are absent on unsupported ABIs; deleting
            // the downloaded voice files should still work there.
          }
          OfflineVoice.delete(baseDir)
          promise.resolve(null)
        } catch (e: Exception) {
          promise.reject(
            "OFFLINE_TTS_DELETE_FAILED",
            e.message ?: "The offline voice could not be deleted",
            e,
          )
        }
      }.start()
    }

    AsyncFunction("synthesize") {
        text: String,
        speaker: Int,
        speed: Double,
        promise: Promise ->
      Thread {
        try {
          ensureSupportedAbi()
          if (!OfflineVoice.isDownloaded(baseDir)) {
            throw IllegalStateException(
              "The Offline Bengali voice needs to be downloaded first.",
            )
          }
          val cacheDir = File(appContext.cacheDirectory, "offline_tts")
          val file = OfflineTtsEngine.ensureAudio(
            baseDir,
            cacheDir,
            text,
            speaker,
            speed.toFloat(),
          )
          promise.resolve(mapOf("path" to file.absolutePath))
        } catch (e: LinkageError) {
          promise.reject(
            "OFFLINE_TTS_UNSUPPORTED",
            "Offline Bengali is not available for this device architecture.",
            e,
          )
        } catch (e: Exception) {
          promise.reject(
            "OFFLINE_TTS_SYNTH_FAILED",
            e.message ?: "Offline synthesis failed",
            e,
          )
        }
      }.start()
    }
  }
}

private val SUPPORTED_ABIS = setOf("arm64-v8a", "armeabi-v7a", "x86_64")
