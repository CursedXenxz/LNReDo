package expo.modules.offlinetts

import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig
import java.io.File
import java.security.MessageDigest
import java.util.UUID

/**
 * On-device synthesis with the downloaded Bengali voice, plus the disk
 * cache for synthesised paragraphs: one WAV per (speaker, speed, text)
 * key, ~30 MB LRU trim, write-then-rename so a prefetch and a play
 * request for the same paragraph can never leave a half-written file.
 */
object OfflineTtsEngine {

  private const val MAX_CACHE_BYTES = 30L * 1024 * 1024
  const val NUM_SPEAKERS = 16

  private var tts: OfflineTts? = null
  private var ttsVoiceDir: String? = null

  @Synchronized
  private fun ensureTts(baseDir: File): OfflineTts {
    val dir = OfflineVoice.voiceDir(baseDir).absolutePath
    val existing = tts
    if (existing != null && ttsVoiceDir == dir) {
      return existing
    }
    existing?.release()
    val config = OfflineTtsConfig(
      model = OfflineTtsModelConfig(
        vits = OfflineTtsVitsModelConfig(
          model = OfflineVoice.modelFile(baseDir).absolutePath,
          tokens = OfflineVoice.tokensFile(baseDir).absolutePath,
          dataDir = OfflineVoice.dataDir(baseDir).absolutePath,
          // The voice pack's own synthesis settings.
          noiseScale = 0.5f,
          noiseScaleW = 0.333f,
          lengthScale = 1.0f,
        ),
        numThreads = 2,
        provider = "cpu",
      ),
    )
    val created = OfflineTts(config = config)
    tts = created
    ttsVoiceDir = dir
    return created
  }

  @Synchronized
  fun release() {
    tts?.release()
    tts = null
    ttsVoiceDir = null
  }

  private fun cacheKey(text: String, speaker: Int, speed: Float): String {
    val raw = "$speaker|${Math.round(speed * 1000)}|$text"
    val digest = MessageDigest.getInstance("SHA-256")
      .digest(raw.toByteArray(Charsets.UTF_8))
    return digest.joinToString("") { "%02x".format(it.toInt() and 0xFF) }
      .take(40)
  }

  /** Synthesises one paragraph to a cached WAV. Blocking. */
  @Synchronized
  fun ensureAudio(
    baseDir: File,
    cacheDir: File,
    text: String,
    speaker: Int,
    speed: Float,
  ): File {
    val sid = speaker.coerceIn(0, NUM_SPEAKERS - 1)
    val key = cacheKey(text, sid, speed)
    val wavFile = File(cacheDir, "$key.wav")
    if (wavFile.isFile && wavFile.length() > 0) {
      wavFile.setLastModified(System.currentTimeMillis())
      return wavFile
    }
    val audio = ensureTts(baseDir).generate(text, sid, speed)
    if (audio.samples.isEmpty()) {
      throw IllegalStateException("The offline voice produced no audio")
    }
    cacheDir.mkdirs()
    val tmp = File(cacheDir, "$key.${UUID.randomUUID().toString().take(8)}.tmp.wav")
    if (!audio.save(tmp.absolutePath)) {
      tmp.delete()
      throw IllegalStateException("The offline voice could not save audio")
    }
    tmp.renameTo(wavFile)
    trimCache(cacheDir)
    return wavFile
  }

  private fun trimCache(cacheDir: File) {
    val files = cacheDir.listFiles() ?: return
    var total = files.sumOf { it.length() }
    if (total <= MAX_CACHE_BYTES) return
    for (f in files.sortedBy { it.lastModified() }) {
      if (total <= MAX_CACHE_BYTES) break
      total -= f.length()
      f.delete()
    }
  }
}
