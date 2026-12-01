package expo.modules.onlinetts

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

/**
 * Microsoft Edge read-aloud TTS client — the free neural voices behind
 * Edge's Read Aloud feature, spoken to with the public edge-tts protocol
 * (v7.4.2 constants): voices list over HTTPS, synthesis over a WebSocket
 * with a Sec-MS-GEC token ([EdgeGec]), speech.config with word boundaries
 * enabled, SSML with prosody rate/pitch. Binary frames carry MP3 chunks;
 * text metadata frames carry WordBoundary timings (100 ns ticks).
 *
 * Ported from the user's Wtr-lab app, where this exact code was verified
 * live (318 voices; synthesis returns MP3 + word boundaries) and the GEC
 * token port was verified byte-for-byte against the reference.
 *
 * This is an unofficial endpoint — it can change or break without
 * notice; the reader falls back to the device TTS engine on failure.
 */
object OnlineTts {

  data class Voice(
    val shortName: String,
    val locale: String,
  )

  /** A spoken word's timing (ms) and its char range in the spoken text. */
  data class Boundary(
    val startMs: Long,
    val endMs: Long,
    val charStart: Int,
    val charEnd: Int,
  )

  class Result(val mp3: ByteArray, val boundaries: List<Boundary>)

  private const val BASE =
    "speech.platform.bing.com/consumer/speech/synthesize/readaloud"
  private const val ORIGIN = "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold"
  const val DEFAULT_VOICE = "en-US-AvaNeural"

  /** Fetch the full voice list as the service's raw JSON array. */
  fun fetchVoicesJson(): String {
    val url =
      URL("https://$BASE/voices/list?trustedclienttoken=${EdgeGec.TRUSTED_TOKEN}")
    val connection = url.openConnection() as HttpURLConnection
    try {
      connection.requestMethod = "GET"
      connection.connectTimeout = 20_000
      connection.readTimeout = 30_000
      connection.setRequestProperty("User-Agent", EdgeGec.CHROMIUM_UA)
      connection.setRequestProperty("Origin", ORIGIN)
      connection.setRequestProperty("Accept-Language", "en-US,en;q=0.9")
      connection.setRequestProperty(
        "Sec-CH-UA",
        "\" Not;A Brand\";v=\"99\", \"Microsoft Edge\";v=\"143\", \"Chromium\";v=\"143\"",
      )
      connection.setRequestProperty("Sec-CH-UA-Mobile", "?0")
      connection.setRequestProperty("Accept", "*/*")
      if (connection.responseCode != 200) {
        throw IOException("voice list HTTP ${connection.responseCode}")
      }
      return connection.inputStream.bufferedReader().use { it.readText() }
    } finally {
      connection.disconnect()
    }
  }

  private fun jsDate(): String {
    val fmt = SimpleDateFormat(
      "EEE MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'",
      Locale.US,
    )
    fmt.timeZone = TimeZone.getTimeZone("UTC")
    return fmt.format(Date())
  }

  private fun escapeXml(s: String): String = buildString(s.length) {
    for (ch in s) {
      when (ch) {
        '<' -> append("&lt;")
        '>' -> append("&gt;")
        '&' -> append("&amp;")
        '"' -> append("&quot;")
        '\'' -> append("&apos;")
        else -> append(ch)
      }
    }
  }

  private fun percentString(percent: Int): String =
    if (percent >= 0) "+$percent%" else "$percent%"

  /**
   * Synthesise one paragraph. Blocking — call on a background thread.
   * [ratePercent] is an SSML prosody percent (0 = normal); [pitchHz] is
   * an SSML prosody pitch in Hz — the service accepts only Hz for pitch
   * (the reference client rejects percent pitch outright).
   */
  fun synthesize(
    text: String,
    voice: Voice,
    ratePercent: Int = 0,
    pitchHz: Int = 0,
  ): Result {
    val connectionId = UUID.randomUUID().toString().replace("-", "")
    val requestId = UUID.randomUUID().toString().replace("-", "")
    val gec = EdgeGec.generate(System.currentTimeMillis() / 1000)
    val url = "wss://$BASE/edge/v1?TrustedClientToken=${EdgeGec.TRUSTED_TOKEN}" +
      "&ConnectionId=$connectionId&Sec-MS-GEC=$gec&Sec-MS-GEC-Version=${EdgeGec.GEC_VERSION}"
    val muid = UUID.randomUUID().toString().replace("-", "").uppercase()
    val ws = EdgeWs.connect(
      url,
      mapOf(
        "User-Agent" to EdgeGec.CHROMIUM_UA,
        "Origin" to ORIGIN,
        "Pragma" to "no-cache",
        "Cache-Control" to "no-cache",
        "Accept-Language" to "en-US,en;q=0.9",
        "Accept-Encoding" to "gzip, deflate, br, zstd",
        "Cookie" to "muid=$muid;",
      ),
    )
    try {
      val ts = jsDate()
      ws.sendText(
        "X-Timestamp:$ts\r\nContent-Type:application/json; charset=utf-8\r\n" +
          "Path:speech.config\r\n\r\n" +
          "{\"context\":{\"synthesis\":{\"audio\":{\"metadataoptions\":" +
          "{\"sentenceBoundaryEnabled\":\"false\",\"wordBoundaryEnabled\":\"true\"}," +
          "\"outputFormat\":\"audio-24khz-48kbitrate-mono-mp3\"}}}}",
      )
      val lang = voice.locale.ifBlank { "en-US" }
      val pitchString = if (pitchHz >= 0) "+${pitchHz}Hz" else "${pitchHz}Hz"
      val ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' " +
        "xml:lang='$lang'><voice name='${voice.shortName}'>" +
        "<prosody pitch='$pitchString' " +
        "rate='${percentString(ratePercent)}' volume='+0%'>" +
        escapeXml(text) +
        "</prosody></voice></speak>"
      ws.sendText(
        "X-RequestId:$requestId\r\nContent-Type:application/ssml+xml\r\n" +
          "X-Timestamp:$ts\r\nPath:ssml\r\n\r\n$ssml",
      )
      val audio = ByteArrayOutputStream()
      val rawBoundaries = mutableListOf<Triple<Long, Long, String>>()
      var turnEnded = false
      ws.readLoop { isText, payload ->
        if (isText) {
          val msg = String(payload, Charsets.UTF_8)
          val path = Regex("Path:(\\S+)").find(msg)?.groupValues?.get(1) ?: ""
          when (path) {
            "audio.metadata" -> {
              val body = msg.substringAfter("\r\n\r\n", "")
              rawBoundaries.addAll(parseBoundaries(body))
            }
            "turn.end" -> {
              turnEnded = true
              ws.close()
            }
          }
        } else {
          if (payload.size >= 2) {
            val headerLen = ((payload[0].toInt() and 0xFF) shl 8) or
              (payload[1].toInt() and 0xFF)
            if (payload.size > 2 + headerLen) {
              val header = String(payload, 2, headerLen, Charsets.US_ASCII)
              if (header.contains("Path:audio")) {
                audio.write(payload, 2 + headerLen, payload.size - 2 - headerLen)
              }
            }
          }
        }
      }
      val mp3 = audio.toByteArray()
      if (mp3.isEmpty()) {
        throw IOException(
          if (turnEnded) "Online voice returned no audio"
          else "Online connection closed before the audio finished",
        )
      }
      return Result(mp3, mapCharRanges(text, rawBoundaries))
    } finally {
      runCatching { ws.close() }
    }
  }

  /**
   * Extract (offsetTicks, durationTicks, word) triples from a metadata
   * body. The service pretty-prints this JSON (spaces after colons),
   * so every pattern tolerates whitespace.
   */
  private fun parseBoundaries(body: String): List<Triple<Long, Long, String>> {
    val out = mutableListOf<Triple<Long, Long, String>>()
    val segments = body.split(Regex("\"Type\"\\s*:\\s*\"WordBoundary\""))
    for (i in 1 until segments.size) {
      val seg = segments[i].take(500)
      val offset = Regex("\"Offset\"\\s*:\\s*(\\d+)").find(seg)?.groupValues?.get(1)
        ?.toLongOrNull() ?: continue
      val duration = Regex("\"Duration\"\\s*:\\s*(\\d+)").find(seg)?.groupValues?.get(1)
        ?.toLongOrNull() ?: 0L
      val word = Regex("\"Text\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"").find(seg)
        ?.groupValues?.get(1) ?: continue
      out.add(Triple(offset, duration, unescapeJson(word)))
    }
    return out
  }

  private fun unescapeJson(s: String): String {
    if (!s.contains('\\')) return s
    val sb = StringBuilder(s.length)
    var i = 0
    while (i < s.length) {
      val ch = s[i]
      if (ch == '\\' && i + 1 < s.length) {
        when (val next = s[i + 1]) {
          'n' -> { sb.append('\n'); i += 2 }
          't' -> { sb.append('\t'); i += 2 }
          'r' -> { sb.append('\r'); i += 2 }
          'u' -> {
            val hex = s.substring(i + 2, minOf(i + 6, s.length))
            hex.toIntOrNull(16)?.let { sb.append(it.toChar()) }
            i += 2 + hex.length
          }
          else -> { sb.append(next); i += 2 }
        }
      } else {
        sb.append(ch)
        i++
      }
    }
    return sb.toString()
  }

  /**
   * Map boundary timings onto char ranges of the SPOKEN text: walk a
   * cursor through the text, locating each reported word in order.
   * Words that can't be located are dropped.
   */
  private fun mapCharRanges(
    text: String,
    raw: List<Triple<Long, Long, String>>,
  ): List<Boundary> {
    val out = mutableListOf<Boundary>()
    var cursor = 0
    for ((offsetTicks, durationTicks, word) in raw) {
      if (word.isEmpty()) continue
      val idx = text.indexOf(word, cursor)
      if (idx < 0) continue
      out.add(
        Boundary(
          startMs = offsetTicks / 10_000,
          endMs = (offsetTicks + durationTicks) / 10_000,
          charStart = idx,
          charEnd = idx + word.length,
        ),
      )
      cursor = idx + word.length
    }
    return out
  }
}

/**
 * Disk cache for synthesised paragraphs: one MP3 + one word-boundary
 * sidecar per (voice, rate, pitch, text) key, ~30 MB LRU trim,
 * write-then-rename so concurrent synthesis of the same paragraph can
 * never leave a half-written file behind.
 */
object OnlineTtsStore {

  private const val MAX_CACHE_BYTES = 30L * 1024 * 1024

  private fun cacheKey(
    text: String,
    voiceShortName: String,
    ratePercent: Int,
    pitchHz: Int,
  ): String {
    val raw = "$voiceShortName|$ratePercent|$pitchHz|$text"
    val digest = MessageDigest.getInstance("SHA-256")
      .digest(raw.toByteArray(Charsets.UTF_8))
    return digest.joinToString("") { "%02x".format(it.toInt() and 0xFF) }.take(40)
  }

  fun ensureAudio(
    cacheDir: File,
    text: String,
    voiceShortName: String,
    locale: String,
    ratePercent: Int,
    pitchHz: Int,
  ): Pair<File, List<OnlineTts.Boundary>> {
    val key = cacheKey(text, voiceShortName, ratePercent, pitchHz)
    val mp3File = File(cacheDir, "$key.mp3")
    val wbFile = File(cacheDir, "$key.wb")
    if (mp3File.isFile && mp3File.length() > 0) {
      mp3File.setLastModified(System.currentTimeMillis())
      val boundaries = if (wbFile.isFile) {
        wbFile.readLines().mapNotNull { line ->
          val parts = line.split(" ")
          if (parts.size == 4) {
            val start = parts[0].toLongOrNull() ?: return@mapNotNull null
            val end = parts[1].toLongOrNull() ?: return@mapNotNull null
            val charStart = parts[2].toIntOrNull() ?: return@mapNotNull null
            val charEnd = parts[3].toIntOrNull() ?: return@mapNotNull null
            OnlineTts.Boundary(start, end, charStart, charEnd)
          } else null
        }
      } else emptyList()
      return mp3File to boundaries
    }
    val result = OnlineTts.synthesize(
      text,
      OnlineTts.Voice(voiceShortName, locale),
      ratePercent,
      pitchHz,
    )
    cacheDir.mkdirs()
    // Unique temp names: a prefetch and a play request for the same
    // paragraph may synthesise concurrently; both rename over the same
    // final file, which is fine because the content is identical.
    val unique = UUID.randomUUID().toString().take(8)
    val tmpMp3 = File(cacheDir, "$key.$unique.mp3.tmp")
    tmpMp3.writeBytes(result.mp3)
    tmpMp3.renameTo(mp3File)
    val tmpWb = File(cacheDir, "$key.$unique.wb.tmp")
    tmpWb.writeText(
      result.boundaries.joinToString("\n") {
        "${it.startMs} ${it.endMs} ${it.charStart} ${it.charEnd}"
      },
    )
    tmpWb.renameTo(wbFile)
    trimCache(cacheDir)
    return mp3File to result.boundaries
  }

  /** Keep the cache under ~30 MB, oldest files first. */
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
