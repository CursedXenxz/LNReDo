package expo.modules.onlinetts

import java.util.Locale

/**
 * Sec-MS-GEC token generation for the Edge read-aloud service
 * (v3.2.2), ported from the current edge-tts reference (v7.4.2,
 * drm.py). The v2 token is "<CS64>-<SHA256 variant>" over the string
 * "<windows ticks rounded down to 5 minutes><trusted token>", where
 * the digests are a seeded SHA-256 variant and a custom checksum —
 * transcribed literally and verified byte-for-byte against the
 * reference implementation's outputs (see harness/statstest vectors
 * and BUILDLOG).
 */
object EdgeGec {

    // Exactly as in the reference constants — case matters, the token
    // string itself is part of the hashed input.
    const val TRUSTED_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4"
    const val GEC_VERSION = "2-143.0.3650.75"
    const val CHROMIUM_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 " +
        "Safari/537.36 Edg/143.0.0.0"

    private const val WIN_EPOCH = 11644473600L

    fun generate(unixSeconds: Long): String {
        // Mirror the reference's float arithmetic exactly.
        var ticks = unixSeconds.toDouble() + WIN_EPOCH.toDouble()
        ticks -= ticks % 300.0
        ticks *= 1e7 // S_TO_NS / 100 -> 100ns ticks
        val str = "%.0f".format(Locale.US, ticks) + TRUSTED_TOKEN
        return tokenHash(str.toByteArray(Charsets.US_ASCII))
    }

    internal fun tokenHash(data: ByteArray): String {
        val digest = sha256Variant(data)
        val cs = cs64(data, digest)
        val csHex = buildString {
            for (v in cs) {
                for (shift in 0..24 step 8) {
                    append("%02X".format((v ushr shift) and 0xFF))
                }
            }
        }
        val shaHex = digest.joinToString("") { "%02X".format(it.toInt() and 0xFF) }
        return "$csHex-$shaHex"
    }

    // ---------------- seeded SHA-256 variant ----------------

    private val SHA256_INITIAL = intArrayOf(
        0x6A09E667, 0xBB67AE85.toInt(), 0x3C6EF372, 0xA54FF53A.toInt(),
        0x510E527F, 0x9B05688C.toInt(), 0x1F83D9AB, 0x5BE0CD19
    )
    private val SHA256_STATE = intArrayOf(
        0xFD9FBEA2.toInt(), 0x91243CE7.toInt(), 0xBE499094.toInt(), 0xCD2E1E0A.toInt(),
        0x6C006F49, 0x04BD35AB, 0xFEB0A7E4.toInt(), 0x03EFFBD2
    )
    private val SHA256_SCHEDULE = intArrayOf(
        0xEB24BF9E.toInt(), 0x1558691F, 0xA0C09EE2.toInt(), 0x0CFA32BA,
        0xA622EE8C.toInt(), 0xD1DD9491.toInt(), 0xC0DD25A0.toInt(), 0xF9E70AB6.toInt(),
        0xF0C31573.toInt(), 0x7058CE4E, 0x7188E606, 0x00E5AB33,
        0xD258B060.toInt(), 0x72766564
    )
    private val SHA256_K = intArrayOf(
        0x428A2F98, 0x71374491, 0xB5C0FBCF.toInt(), 0xE9B5DBA5.toInt(),
        0x3956C25B, 0x59F111F1, 0x923F82A4.toInt(), 0xAB1C5ED5.toInt(),
        0xD807AA98.toInt(), 0x12835B01, 0x243185BE, 0x550C7DC3,
        0x72BE5D74, 0x80DEB1FE.toInt(), 0x9BDC06A7.toInt(), 0xC19BF174.toInt(),
        0xE49B69C1.toInt(), 0xEFBE4786.toInt(), 0x0FC19DC6, 0x240CA1CC,
        0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
        0x983E5152.toInt(), 0xA831C66D.toInt(), 0xB00327C8.toInt(), 0xBF597FC7.toInt(),
        0xC6E00BF3.toInt(), 0xD5A79147.toInt(), 0x06CA6351, 0x14292967,
        0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13,
        0x650A7354, 0x766A0ABB, 0x81C2C92E.toInt(), 0x92722C85.toInt(),
        0xA2BFE8A1.toInt(), 0xA81A664B.toInt(), 0xC24B8B70.toInt(), 0xC76C51A3.toInt(),
        0xD192E819.toInt(), 0xD6990624.toInt(), 0xF40E3585.toInt(), 0x106AA070,
        0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5,
        0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3,
        0x748F82EE, 0x78A5636F, 0x84C87814.toInt(), 0x8CC70208.toInt(),
        0x90BEFFFA.toInt(), 0xA4506CEB.toInt(), 0xBEF9A3F7.toInt(), 0xC67178F2.toInt()
    )
    private const val SHA256_ADJUSTMENT = 0xC9DC06A7.toInt()
    private const val SIGMA0_ADJUSTMENT = 0x059C0B80
    private const val SIGMA1_ADJUSTMENT = 0x000B92C0

    private fun blockConstants(): IntArray {
        val out = SHA256_K.copyOf()
        out[14] = SHA256_ADJUSTMENT
        return out
    }

    private fun sigma0(x: Int): Int =
        (x ushr 7) xor (x shl 25) xor (x ushr 18) xor (x shl 14) xor (x ushr 3)

    private fun sigma1(x: Int): Int =
        (x ushr 17) xor (x shl 15) xor (x ushr 19) xor (x shl 13) xor (x ushr 10)

    private fun rounds(state: IntArray, words: List<Int>, firstRound: Int): IntArray {
        val constants = if (firstRound == 14) blockConstants() else SHA256_K
        var a = state[0]; var b = state[1]; var c = state[2]; var d = state[3]
        var e = state[4]; var f = state[5]; var g = state[6]; var h = state[7]
        for (i in firstRound until 64) {
            val s1 = Integer.rotateRight(e, 6) xor Integer.rotateRight(e, 11) xor
                Integer.rotateRight(e, 25)
            val ch = g xor (e and (f xor g))
            val t1 = h + s1 + ch + constants[i] + words[i]
            val s0 = Integer.rotateRight(a, 2) xor Integer.rotateRight(a, 13) xor
                Integer.rotateRight(a, 22)
            val maj = (a and b) or (c and (a or b))
            val t2 = s0 + maj
            h = g; g = f; f = e; e = d + t1
            d = c; c = b; b = a; a = t1 + t2
        }
        return intArrayOf(a, b, c, d, e, f, g, h)
    }

    private fun expand(words: MutableList<Int>, firstWord: Int = 16) {
        for (i in firstWord until 64) {
            words.add(sigma1(words[i - 2]) + words[i - 7] + sigma0(words[i - 15]) + words[i - 16])
        }
    }

    private fun be32(bytes: ByteArray, offset: Int, length: Int): Int {
        var v = 0
        for (i in 0 until length) v = (v shl 8) or (bytes[offset + i].toInt() and 0xFF)
        return v
    }

    private fun sha256Init(data7: ByteArray): IntArray {
        val words = mutableListOf<Int>()
        repeat(14) { words.add(0) }
        words.add(be32(data7, 0, 3))
        words.add(be32(data7, 3, 4))
        for (index in 16..29) {
            var value = SHA256_SCHEDULE[index - 16]
            if (index - 2 >= 14) {
                value += if (index == 16) {
                    sigma1(words[index - 2]) xor SIGMA1_ADJUSTMENT
                } else sigma1(words[index - 2])
            }
            if (index - 7 >= 14) value += words[index - 7]
            if (index - 15 >= 14) {
                value += if (index == 29) {
                    sigma0(words[index - 15]) xor SIGMA0_ADJUSTMENT
                } else sigma0(words[index - 15])
            }
            words.add(value)
        }
        words.add(
            sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] +
                SHA256_ADJUSTMENT - SHA256_K[14]
        )
        expand(words, 31)
        val working = rounds(SHA256_STATE, words, 14)
        return IntArray(8) { SHA256_INITIAL[it] + working[it] }
    }

    internal fun sha256Variant(data: ByteArray): ByteArray {
        require(data.size >= 7) { "Token salt must contain at least seven bytes" }
        val length = 57 + data.size
        val padded = mutableListOf<Byte>()
        for (i in 7 until data.size) padded.add(data[i])
        padded.add(0x80.toByte())
        repeat(Math.floorMod(55 - length, 64)) { padded.add(0) }
        val bitLength = length.toLong() * 8
        for (shift in 56 downTo 0 step 8) padded.add((bitLength ushr shift).toByte())
        val bytes = ByteArray(padded.size) { padded[it] }
        var state = sha256Init(data.copyOfRange(0, 7))
        var offset = 0
        while (offset < bytes.size) {
            val words = mutableListOf<Int>()
            for (i in 0 until 16) words.add(be32(bytes, offset + i * 4, 4))
            expand(words)
            val working = rounds(state, words, 0)
            state = IntArray(8) { state[it] + working[it] }
            offset += 64
        }
        val out = ByteArray(32)
        for (i in 0 until 8) {
            out[i * 4] = (state[i] ushr 24).toByte()
            out[i * 4 + 1] = (state[i] ushr 16).toByte()
            out[i * 4 + 2] = (state[i] ushr 8).toByte()
            out[i * 4 + 3] = state[i].toByte()
        }
        return out
    }

    // ---------------- CS64 checksum ----------------

    private const val CS64_FACTOR = -2104936141 // 0x82893933
    private const val CS64_ADJUSTMENT0 = 0xF2F90B1A.toInt()
    private const val CS64_ADJUSTMENT1 = 0x0B1A0000

    private val CS64_COEFFICIENTS = arrayOf(
        intArrayOf(0xE82E91B1.toInt(), 0xB32700D0.toInt()),
        intArrayOf(0x44DE24C6, 0x88DFF51D.toInt()),
        intArrayOf(0x3BEB65BC, 0x29514038),
        intArrayOf(0xC89C5933.toInt(), 0xB328CBDF.toInt()),
        intArrayOf(0x8D1EC211.toInt(), 0xD405B4D5.toInt()),
        intArrayOf(0x314EF5D5, 0x26E55F3C),
        intArrayOf(0xE92491B1.toInt(), 0x607801C6),
        intArrayOf(0xF0A5B9D5.toInt(), 0x82B2C1FB.toInt()),
        intArrayOf(0x06064CF3, 0xFA51A3DA.toInt()),
        intArrayOf(0xDA79FA60.toInt(), 0x207CC464),
        intArrayOf(0xBED20560.toInt(), 0x3C3C74F3),
        intArrayOf(0x89F9C9F8.toInt(), 0xD2D14B61.toInt()),
        intArrayOf(0x35FA38C6, 0xBB04A2C1.toInt()),
        intArrayOf(0xCB49E3C6.toInt(), 0xC5626167.toInt())
    )

    private fun rol16(v: Int): Int = (v shl 16) or (v ushr 16)

    private fun le32(bytes: ByteArray, offset: Int): Int {
        var v = 0
        for (i in 3 downTo 0) v = (v shl 8) or (bytes[offset + i].toInt() and 0xFF)
        return v
    }

    private fun wordsLe4Even(data: ByteArray): List<Int> {
        val paddedSize = (data.size + 3) / 4 * 4
        if (paddedSize == 0) return emptyList()
        val words = mutableListOf<Int>()
        var i = 0
        while (i < paddedSize) {
            var v = 0
            for (j in 3 downTo 0) {
                val b = if (i + j < data.size) data[i + j].toInt() and 0xFF else 0
                v = (v shl 8) or b
            }
            words.add(v)
            i += 4
        }
        if (words.size % 2 == 1) words.add(0)
        return words
    }

    internal fun cs64(data: ByteArray, digest: ByteArray): IntArray {
        val keyA = le32(digest, 0) or 1
        val keyB = le32(digest, 4) or 1
        val factors = intArrayOf(keyA * CS64_FACTOR, keyB * CS64_FACTOR)
        val terms = mutableListOf<Int>()
        val offsets = mutableListOf<Int>()
        CS64_COEFFICIENTS.forEachIndexed { index, pair ->
            terms.add(pair[0] * factors[index % 2])
            offsets.add(pair[1])
        }
        val input = ByteArray(data.size + 1)
        System.arraycopy(data, 0, input, 1, data.size)
        wordsLe4Even(input).forEachIndexed { index, word ->
            var term = word * (if (index % 2 == 0) keyA else keyB)
            var offset = rol16(word) *
                (if (index % 2 == 0) 0xEF0569FB.toInt() else 0xC31713DB.toInt())
            if (index == 0) {
                term += CS64_ADJUSTMENT0 * factors[0]
                offset += CS64_ADJUSTMENT1
            }
            terms.add(term)
            offsets.add(offset)
        }
        var swapAcc = 0
        var swapLast = 0
        var state = 0
        var acc = 0
        var index = 0
        while (index < terms.size) {
            val x = terms[index]
            val y = terms[index + 1]
            var t = rol16(offsets[index] + x)
            var q = t * 0x76F50F34
            swapAcc += rol16(q) * 0xC3EFEA97.toInt() + q
            t = rol16(offsets[index + 1] + y)
            q = t * 0x1881CE3C
            swapLast = rol16(q) * 0x35BD1EC9 + q
            swapAcc += swapLast

            state = state * keyA + x
            state = rol16(state) * 0xCF98B111.toInt()
            state = rol16(state) * 0x87085B9F.toInt()
            state = rol16(state) * 0x12CEB96D
            state = rol16(state) * 0x257E1D83
            acc += state
            var t2 = state * keyB + y
            t2 = rol16(t2) * 0xA27416F5.toInt()
            t2 = rol16(t2) * 0xD38396FF.toInt()
            state = rol16(rol16(t2) * 0x7C932B89.toInt()) * 0xBFA49F69.toInt()
            acc += state
            index += 2
        }
        return intArrayOf(swapLast xor state, swapAcc xor acc)
    }
}
