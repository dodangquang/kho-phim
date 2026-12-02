package com.phimmoi.mobile.ui.player

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import kotlin.math.min

object PngSegmentStripper {
    private const val PROBE_SIZE = 16 * 1024
    private const val TS_PACKET_SIZE = 188
    private const val TS_SYNC_BYTE: Byte = 0x47

    fun shouldInspectUri(uri: Uri?): Boolean {
        val path = uri?.path?.lowercase() ?: return true
        return !path.endsWith(".m3u8") && !path.endsWith(".vtt") && !path.endsWith(".srt")
    }

    fun findTsOffsetAfterFakePng(buffer: ByteArray, length: Int): Int {
        if (length < 8 + TS_PACKET_SIZE * 2 + 1) return 0
        val isPng = buffer[0] == 0x89.toByte() &&
            buffer[1] == 0x50.toByte() &&
            buffer[2] == 0x4E.toByte() &&
            buffer[3] == 0x47.toByte()
        if (!isPng) return 0

        val limit = min(length, PROBE_SIZE) - TS_PACKET_SIZE * 2
        for (i in 8 until limit) {
            if (buffer[i] == TS_SYNC_BYTE &&
                buffer[i + TS_PACKET_SIZE] == TS_SYNC_BYTE &&
                buffer[i + TS_PACKET_SIZE * 2] == TS_SYNC_BYTE
            ) {
                return i
            }
        }
        return 0
    }
}

@UnstableApi
class PngStrippingDataSource(
    private val upstream: DataSource
) : DataSource {

    class Factory(
        private val upstreamFactory: DataSource.Factory
    ) : DataSource.Factory {
        override fun createDataSource(): DataSource =
            PngStrippingDataSource(upstreamFactory.createDataSource())
    }

    private var probeBuffer: ByteArray? = null
    private var probeOffset = 0
    private var probeLimit = 0

    override fun addTransferListener(transferListener: TransferListener) {
        upstream.addTransferListener(transferListener)
    }

    override fun open(dataSpec: DataSpec): Long {
        probeOffset = 0
        probeLimit = 0
        val rawLength = upstream.open(dataSpec)
        if (dataSpec.position != 0L || !PngSegmentStripper.shouldInspectUri(dataSpec.uri)) {
            return rawLength
        }

        val buf = ByteArray(16 * 1024)
        var filled = 0
        while (filled < buf.size) {
            val n = upstream.read(buf, filled, buf.size - filled)
            if (n == C.RESULT_END_OF_INPUT || n <= 0) break
            filled += n
        }

        if (filled > 0) {
            val tsOffset = PngSegmentStripper.findTsOffsetAfterFakePng(buf, filled)
            probeBuffer = buf
            probeOffset = tsOffset
            probeLimit = filled
            if (tsOffset > 0 && rawLength != C.LENGTH_UNSET.toLong() && rawLength > tsOffset) {
                return rawLength - tsOffset
            }
        }
        return rawLength
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        val cached = probeBuffer
        if (cached != null && probeOffset < probeLimit) {
            val toCopy = min(length, probeLimit - probeOffset)
            System.arraycopy(cached, probeOffset, buffer, offset, toCopy)
            probeOffset += toCopy
            if (probeOffset >= probeLimit) {
                probeBuffer = null
            }
            return toCopy
        }
        return upstream.read(buffer, offset, length)
    }

    override fun getUri(): Uri? = upstream.uri

    override fun getResponseHeaders(): Map<String, List<String>> = upstream.responseHeaders

    override fun close() {
        probeBuffer = null
        probeOffset = 0
        probeLimit = 0
        upstream.close()
    }
}
