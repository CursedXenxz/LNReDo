package expo.modules.offlinetts

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import org.apache.commons.compress.archivers.tar.TarArchiveEntry
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import org.json.JSONObject

/**
 * The Offline Bengali voice package: a Piper VITS model (one voice pack,
 * 16 speakers) plus the shared speech data the on-device engine needs to
 * turn Bengali text into sounds.
 *
 * Nothing is bundled with the app. On demand this downloads three files
 * from their original sources, checks each against a pinned SHA-256,
 * and prepares them in app-private storage:
 *  - the model and its config from the Piper voice collection,
 *  - the speech data archive from the engine's official release.
 *
 * Preparation is two small transforms the desktop tooling normally does
 * ahead of time: the token list is derived from the model config
 * (symbols made of more than one character are skipped — the engine
 * reads one character per line, and the five Bengali diphthongs it
 * cannot list are still spoken as their two component sounds), and the
 * model file gets the descriptive header block the engine requires
 * stamped onto it.
 */
object OfflineVoice {

  private const val MODEL_URL =
    "https://huggingface.co/rhasspy/piper-voices/resolve/main/" +
      "bn/bn_BD/google/medium/bn_BD-google-medium.onnx"
  private const val MODEL_SHA256 =
    "825dd8c2315957e0287a14b9744eca1852a688bc369ae33cf8d005b28d9e4ab1"
  private const val MODEL_BYTES = 76_782_515L

  private const val CONFIG_URL = "$MODEL_URL.json"
  private const val CONFIG_SHA256 =
    "d33f871f293f8351498884ee61b23eba39daf92e760e997d7532d819258788fb"
  private const val CONFIG_BYTES = 6_556L

  private const val DATA_URL =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/" +
      "tts-models/espeak-ng-data.tar.bz2"
  private const val DATA_SHA256 =
    "4135ccf82e1f40613491c0874d4945ae9e9c7840933d8e25a6f9e003d9ebf533"
  private const val DATA_BYTES = 7_252_012L

  const val TOTAL_BYTES = MODEL_BYTES + CONFIG_BYTES + DATA_BYTES

  private const val READY_MARKER = "ready"
  private const val MODEL_FILE = "model.onnx"
  private const val TOKENS_FILE = "tokens.txt"
  private const val DATA_DIR = "espeak-ng-data"

  fun voiceDir(baseDir: File): File = File(baseDir, "offline_bengali_voice")

  fun isDownloaded(baseDir: File): Boolean {
    val dir = voiceDir(baseDir)
    return File(dir, READY_MARKER).isFile &&
      File(dir, MODEL_FILE).length() > MODEL_BYTES &&
      File(dir, TOKENS_FILE).isFile &&
      File(dir, "$DATA_DIR/bn_dict").isFile
  }

  fun modelFile(baseDir: File): File = File(voiceDir(baseDir), MODEL_FILE)

  fun tokensFile(baseDir: File): File = File(voiceDir(baseDir), TOKENS_FILE)

  fun dataDir(baseDir: File): File = File(voiceDir(baseDir), DATA_DIR)

  fun delete(baseDir: File) {
    voiceDir(baseDir).deleteRecursively()
  }

  private fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest()
      .joinToString("") { "%02x".format(it.toInt() and 0xFF) }
  }

  private fun download(
    url: String,
    dest: File,
    expectedSha256: String,
    onBytes: (Long) -> Unit,
  ) {
    val connection = URL(url).openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = 30_000
      connection.readTimeout = 60_000
      connection.instanceFollowRedirects = true
      connection.setRequestProperty("User-Agent", "LNReDo")
      if (connection.responseCode != 200) {
        throw IOException("voice download HTTP ${connection.responseCode}")
      }
      dest.parentFile?.mkdirs()
      val tmp = File(dest.parentFile, dest.name + ".part")
      FileOutputStream(tmp).use { out ->
        connection.inputStream.use { input ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            out.write(buffer, 0, read)
            onBytes(read.toLong())
          }
        }
      }
      if (sha256(tmp) != expectedSha256) {
        tmp.delete()
        throw IOException("voice download did not match its checksum")
      }
      if (!tmp.renameTo(dest)) {
        tmp.delete()
        throw IOException("voice download could not be stored")
      }
    } finally {
      connection.disconnect()
    }
  }

  /** Minimal length-delimited field writer for the model header stamp. */
  private fun writeVarint(out: ByteArrayOutputStream, value: Int) {
    var v = value
    while (true) {
      val b = v and 0x7F
      v = v ushr 7
      if (v == 0) {
        out.write(b)
        return
      }
      out.write(b or 0x80)
    }
  }

  private fun lengthDelimitedField(
    out: ByteArrayOutputStream,
    fieldNumber: Int,
    payload: ByteArray,
  ) {
    writeVarint(out, (fieldNumber shl 3) or 2)
    writeVarint(out, payload.size)
    out.write(payload)
  }

  private fun stringField(
    out: ByteArrayOutputStream,
    fieldNumber: Int,
    value: String,
  ) = lengthDelimitedField(out, fieldNumber, value.toByteArray(Charsets.UTF_8))

  /**
   * The engine refuses a Piper model without a descriptive header block
   * (model type, language, voice, speaker count, sample rate). The block
   * is a set of extra top-level fields appended to the model file — the
   * same values the desktop conversion stamps in.
   */
  private fun stampModelHeader(model: File, config: JSONObject) {
    val entries = listOf(
      "model_type" to "vits",
      "comment" to "piper",
      "language" to config.getJSONObject("language").getString("name_english"),
      "voice" to config.getJSONObject("espeak").getString("voice"),
      "has_espeak" to "1",
      "n_speakers" to config.getInt("num_speakers").toString(),
      "sample_rate" to config.getJSONObject("audio").getInt("sample_rate")
        .toString(),
    )
    val block = ByteArrayOutputStream()
    for ((key, value) in entries) {
      val entry = ByteArrayOutputStream()
      stringField(entry, 1, key)
      stringField(entry, 2, value)
      lengthDelimitedField(block, 14, entry.toByteArray())
    }
    FileOutputStream(model, true).use { it.write(block.toByteArray()) }
  }

  /**
   * Derives the engine's token list from the model config. Symbols made
   * of more than one character are skipped (see the class doc).
   */
  private fun writeTokens(config: JSONObject, dest: File) {
    val map = config.getJSONObject("phoneme_id_map")
    val keys = map.keys()
    val lines = mutableListOf<Pair<String, Int>>()
    while (keys.hasNext()) {
      val symbol = keys.next()
      if (symbol.codePointCount(0, symbol.length) > 1) {
        continue
      }
      lines.add(symbol to map.getJSONArray(symbol).getInt(0))
    }
    dest.writeText(
      lines.joinToString("\n") { (symbol, id) -> "$symbol $id" } + "\n",
      Charsets.UTF_8,
    )
  }

  private fun extractSpeechData(archive: File, destDir: File) {
    val root = destDir.canonicalFile
    TarArchiveInputStream(
      BZip2CompressorInputStream(
        BufferedInputStream(FileInputStream(archive)),
      ),
    ).use { tar ->
      var entry: TarArchiveEntry? = tar.nextEntry
      while (entry != null) {
        val out = File(root, entry.name).canonicalFile
        if (!out.path.startsWith(root.path)) {
          throw IOException("speech data archive entry escapes its folder")
        }
        if (entry.isDirectory) {
          out.mkdirs()
        } else {
          out.parentFile?.mkdirs()
          FileOutputStream(out).use { output ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
              val read = tar.read(buffer)
              if (read < 0) break
              output.write(buffer, 0, read)
            }
          }
        }
        entry = tar.nextEntry
      }
    }
  }

  /**
   * Downloads and prepares the whole voice package. Blocking — call on a
   * background thread. [onProgress] receives cumulative downloaded bytes
   * out of [TOTAL_BYTES] for the download phase.
   */
  fun downloadAndPrepare(baseDir: File, onProgress: (Long) -> Unit) {
    val dir = voiceDir(baseDir)
    dir.mkdirs()
    var downloaded = 0L
    val report: (Long) -> Unit = { n ->
      downloaded += n
      onProgress(downloaded)
    }
    val rawModel = File(dir, "model-raw.onnx")
    val configFile = File(dir, "model-config.json")
    val dataArchive = File(dir, "espeak-ng-data.tar.bz2")
    try {
      download(MODEL_URL, rawModel, MODEL_SHA256, report)
      download(CONFIG_URL, configFile, CONFIG_SHA256, report)
      download(DATA_URL, dataArchive, DATA_SHA256, report)

      val config = JSONObject(configFile.readText(Charsets.UTF_8))
      val model = File(dir, MODEL_FILE)
      if (!rawModel.renameTo(model)) {
        throw IOException("voice model could not be stored")
      }
      stampModelHeader(model, config)
      writeTokens(config, File(dir, TOKENS_FILE))
      extractSpeechData(dataArchive, dir)
      if (!File(dir, "$DATA_DIR/bn_dict").isFile) {
        throw IOException("speech data did not extract correctly")
      }
      File(dir, READY_MARKER).writeText("1")
    } finally {
      rawModel.delete()
      dataArchive.delete()
    }
    if (!isDownloaded(baseDir)) {
      throw IOException("voice package is incomplete")
    }
  }
}
