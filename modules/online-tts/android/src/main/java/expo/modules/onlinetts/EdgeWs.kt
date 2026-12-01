package expo.modules.onlinetts

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Socket
import java.security.SecureRandom
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLSocketFactory

/**
 * Minimal RFC 6455 WebSocket client (v3.2.2) — just enough for the
 * Edge read-aloud stream: text/binary frames, fragmentation, ping/pong,
 * close. Written by hand because OkHttp's WebSocket rejects this
 * service's 101 response ("Connection: upgrade, close" — verified live;
 * OkHttp demands the header be exactly "Upgrade", and its handshake
 * path bypasses user interceptors, so it can't be normalised).
 *
 * No extensions are offered, so the server never compresses frames.
 * Hostname verification uses the platform default verifier.
 */
class EdgeWs private constructor(
    private val input: InputStream,
    private val output: OutputStream,
    private val socket: Socket
) {
    private val random = SecureRandom()
    @Volatile private var closed = false

    fun sendText(text: String) {
        writeFrame(OP_TEXT, text.toByteArray(Charsets.UTF_8))
    }

    private fun writeFrame(opcode: Int, payload: ByteArray) {
        synchronized(output) {
            val mask = ByteArray(4).also { random.nextBytes(it) }
            val header = ByteArrayOutputStream()
            header.write(0x80 or opcode)
            val len = payload.size
            when {
                len < 126 -> header.write(0x80 or len)
                len <= 0xFFFF -> {
                    header.write(0x80 or 126)
                    header.write((len ushr 8) and 0xFF)
                    header.write(len and 0xFF)
                }
                else -> {
                    header.write(0x80 or 127)
                    val l = len.toLong()
                    for (shift in 56 downTo 0 step 8) header.write((l ushr shift).toInt() and 0xFF)
                }
            }
            header.write(mask)
            output.write(header.toByteArray())
            val masked = ByteArray(len) { i -> (payload[i].toInt() xor mask[i % 4].toInt()).toByte() }
            output.write(masked)
            output.flush()
        }
    }

    /**
     * Read messages until the peer closes or [close] is called.
     * [onMessage] gets (isText, payload) for each complete message.
     */
    fun readLoop(onMessage: (Boolean, ByteArray) -> Unit) {
        val fragments = ByteArrayOutputStream()
        var fragmentOpcode = -1
        try {
            while (!closed) {
                val b0 = input.read()
                if (b0 < 0) break
                val fin = b0 and 0x80 != 0
                val opcode = b0 and 0x0F
                val b1 = readByte()
                val masked = b1 and 0x80 != 0
                var len = (b1 and 0x7F).toLong()
                if (len == 126L) len = (readByte().toLong() shl 8) or readByte().toLong()
                else if (len == 127L) {
                    len = 0
                    repeat(8) { len = (len shl 8) or readByte().toLong() }
                }
                val mask = if (masked) ByteArray(4) { readByte().toByte() } else null
                val payload = ByteArray(len.toInt())
                var read = 0
                while (read < payload.size) {
                    val n = input.read(payload, read, payload.size - read)
                    if (n < 0) throw IOException("socket closed mid-frame")
                    read += n
                }
                if (mask != null) {
                    for (i in payload.indices) {
                        payload[i] = (payload[i].toInt() xor mask[i % 4].toInt()).toByte()
                    }
                }
                when (opcode) {
                    OP_PING -> writeFrame(OP_PONG, payload)
                    OP_PONG -> Unit
                    OP_CLOSE -> {
                        closed = true
                        break
                    }
                    OP_CONT, OP_TEXT, OP_BINARY -> {
                        if (opcode != OP_CONT) fragmentOpcode = opcode
                        fragments.write(payload)
                        if (fin) {
                            onMessage(fragmentOpcode == OP_TEXT, fragments.toByteArray())
                            fragments.reset()
                            fragmentOpcode = -1
                        }
                    }
                }
            }
        } catch (e: IOException) {
            if (!closed) throw e
        }
    }

    private fun readByte(): Int {
        val b = input.read()
        if (b < 0) throw IOException("socket closed")
        return b
    }

    fun close() {
        closed = true
        runCatching {
            writeFrame(OP_CLOSE, ByteArray(0))
        }
        runCatching { socket.close() }
    }

    companion object {
        private const val OP_CONT = 0
        private const val OP_TEXT = 1
        private const val OP_BINARY = 2
        private const val OP_CLOSE = 8
        private const val OP_PING = 9
        private const val OP_PONG = 10

        /**
         * Open a wss:// connection. [proxy] (host, port, base64 auth or
         * null) exists for the JVM proof in the sandbox; the app passes
         * null and connects directly.
         */
        fun connect(
            url: String,
            headers: Map<String, String>,
            proxy: Triple<String, Int, String?>? = null
        ): EdgeWs {
            require(url.startsWith("wss://")) { "EdgeWs only supports wss://" }
            val withoutScheme = url.removePrefix("wss://")
            val hostPort = withoutScheme.substringBefore("/").substringBefore("?")
            val path = "/" + withoutScheme.substringAfter("/", "")
            val host = hostPort.substringBefore(":")
            val port = hostPort.substringAfter(":", "443").toInt()

            val raw: Socket = if (proxy != null) {
                val s = Socket(proxy.first, proxy.second)
                s.soTimeout = 30_000
                val out = s.getOutputStream()
                val inStream = BufferedInputStream(s.getInputStream())
                val auth = proxy.third?.let { "\r\nProxy-Authorization: Basic $it" } ?: ""
                out.write(
                    ("CONNECT $host:$port HTTP/1.1\r\nHost: $host:$port$auth\r\n\r\n")
                        .toByteArray(Charsets.US_ASCII)
                )
                out.flush()
                val statusLine = readHttpLine(inStream)
                if (!statusLine.contains(" 200")) {
                    s.close()
                    throw IOException("proxy CONNECT failed: $statusLine")
                }
                // Drain proxy response headers.
                while (true) {
                    val line = readHttpLine(inStream)
                    if (line.isEmpty()) break
                }
                val ssl = (SSLSocketFactory.getDefault() as SSLSocketFactory)
                    .createSocket(s, host, port, true) as javax.net.ssl.SSLSocket
                ssl.startHandshake()
                verifyHost(host, ssl)
                return finishHandshake(ssl, inStreamOf(ssl), ssl.getOutputStream(), host, port, path, headers)
            } else {
                val ssl = (SSLSocketFactory.getDefault() as SSLSocketFactory)
                    .createSocket(host, port) as javax.net.ssl.SSLSocket
                ssl.soTimeout = 30_000
                ssl.startHandshake()
                verifyHost(host, ssl)
                ssl
            }
            return finishHandshake(
                raw, BufferedInputStream(raw.getInputStream()), raw.getOutputStream(),
                host, port, path, headers
            )
        }

        private fun inStreamOf(socket: Socket): InputStream =
            BufferedInputStream(socket.getInputStream())

        /** Tiny Base64 (no Android/JDK version constraints for 16-byte keys). */
        private fun base64(data: ByteArray): String {
            val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
            val sb = StringBuilder()
            var i = 0
            while (i < data.size) {
                val b0 = data[i].toInt() and 0xFF
                val b1 = if (i + 1 < data.size) data[i + 1].toInt() and 0xFF else 0
                val b2 = if (i + 2 < data.size) data[i + 2].toInt() and 0xFF else 0
                sb.append(alphabet[b0 ushr 2])
                sb.append(alphabet[((b0 and 0x03) shl 4) or (b1 ushr 4)])
                sb.append(if (i + 1 < data.size) alphabet[((b1 and 0x0F) shl 2) or (b2 ushr 6)] else '=')
                sb.append(if (i + 2 < data.size) alphabet[b2 and 0x3F] else '=')
                i += 3
            }
            return sb.toString()
        }

        private fun verifyHost(host: String, socket: javax.net.ssl.SSLSocket) {
            val session = socket.session
            if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, session)) {
                socket.close()
                throw IOException("hostname verification failed for $host")
            }
        }

        private fun readHttpLine(input: InputStream): String {
            val sb = StringBuilder()
            while (true) {
                val b = input.read()
                if (b < 0) break
                if (b == '\n'.code) break
                if (b != '\r'.code) sb.append(b.toChar())
            }
            return sb.toString()
        }

        private fun finishHandshake(
            socket: Socket,
            input: InputStream,
            output: OutputStream,
            host: String,
            port: Int,
            path: String,
            headers: Map<String, String>
        ): EdgeWs {
            val keyBytes = ByteArray(16).also { SecureRandom().nextBytes(it) }
            val key = base64(keyBytes)
            val sb = StringBuilder()
            sb.append("GET $path HTTP/1.1\r\n")
            sb.append("Host: $host:$port\r\n")
            sb.append("Upgrade: websocket\r\n")
            sb.append("Connection: Upgrade\r\n")
            sb.append("Sec-WebSocket-Key: $key\r\n")
            sb.append("Sec-WebSocket-Version: 13\r\n")
            for ((k, v) in headers) sb.append("$k: $v\r\n")
            sb.append("\r\n")
            output.write(sb.toString().toByteArray(Charsets.US_ASCII))
            output.flush()
            val statusLine = readHttpLine(input)
            if (!statusLine.contains(" 101")) {
                // Read a snippet of the error body for diagnostics.
                var body = ""
                runCatching {
                    val buf = ByteArray(512)
                    var total = 0
                    // Headers first.
                    while (true) {
                        val line = readHttpLine(input)
                        if (line.isEmpty()) break
                    }
                    val n = input.read(buf)
                    if (n > 0) body = String(buf, 0, n, Charsets.UTF_8)
                    total = n
                    body += "($total bytes)"
                }
                socket.close()
                throw IOException("WebSocket handshake failed: $statusLine $body".trim())
            }
            // Drain response headers.
            while (true) {
                val line = readHttpLine(input)
                if (line.isEmpty()) break
            }
            return EdgeWs(input, output, socket)
        }
    }
}
