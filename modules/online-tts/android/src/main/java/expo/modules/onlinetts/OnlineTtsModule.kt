package expo.modules.onlinetts

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class OnlineTtsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OnlineTts")

    AsyncFunction("fetchVoices") { promise: Promise ->
      Thread {
        try {
          promise.resolve(OnlineTts.fetchVoicesJson())
        } catch (e: Exception) {
          promise.reject(
            "ONLINE_TTS_VOICES_FAILED",
            e.message ?: "Failed to load the online voice list",
            e,
          )
        }
      }.start()
    }

    AsyncFunction("synthesize") {
        text: String,
        voiceShortName: String,
        locale: String,
        ratePercent: Int,
        pitchHz: Int,
        promise: Promise ->
      Thread {
        try {
          val cacheDir = File(appContext.cacheDirectory, "online_tts")
          val (file, boundaries) = OnlineTtsStore.ensureAudio(
            cacheDir,
            text,
            voiceShortName,
            locale,
            ratePercent,
            pitchHz,
          )
          promise.resolve(
            mapOf(
              "path" to file.absolutePath,
              "boundaries" to boundaries.map {
                mapOf(
                  "startMs" to it.startMs,
                  "endMs" to it.endMs,
                  "charStart" to it.charStart,
                  "charEnd" to it.charEnd,
                )
              },
            ),
          )
        } catch (e: Exception) {
          promise.reject(
            "ONLINE_TTS_SYNTH_FAILED",
            e.message ?: "Online synthesis failed",
            e,
          )
        }
      }.start()
    }
  }
}
