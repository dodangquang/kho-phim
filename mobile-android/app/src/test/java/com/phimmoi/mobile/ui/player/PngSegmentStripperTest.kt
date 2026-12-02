package com.phimmoi.mobile.ui.player

import org.junit.Assert.assertEquals
import org.junit.Test

class PngSegmentStripperTest {
    @Test
    fun stripsFakePngHeaderBeforeTsSyncBytes() {
        val fakePngLen = 128
        val data = ByteArray(fakePngLen + 188 * 3)
        data[0] = 0x89.toByte()
        data[1] = 0x50.toByte()
        data[2] = 0x4E.toByte()
        data[3] = 0x47.toByte()
        data[fakePngLen] = 0x47
        data[fakePngLen + 188] = 0x47
        data[fakePngLen + 376] = 0x47

        assertEquals(fakePngLen, PngSegmentStripper.findTsOffsetAfterFakePng(data, data.size))
    }

    @Test
    fun leavesNormalTsSegmentUntouched() {
        val data = ByteArray(188 * 3)
        data[0] = 0x47
        data[188] = 0x47
        data[376] = 0x47

        assertEquals(0, PngSegmentStripper.findTsOffsetAfterFakePng(data, data.size))
    }
}
