package com.aarogyam.staff.android.ui.story

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StoryWebViewPolicyTest {
    private val signed = setOf("https://sunrise.example/api/v1/attachments/x1/content?sig=abc")

    @Test
    fun allowsExactSignedXraySubresourceGet() {
        assertTrue(
            isAllowedStorySubresource(
                url = "https://sunrise.example/api/v1/attachments/x1/content?sig=abc",
                scheme = "https",
                method = "GET",
                isForMainFrame = false,
                allowedUrls = signed,
            ),
        )
    }

    @Test
    fun refusesMainFrameNavigationsEvenForAllowedUrl() {
        assertFalse(
            isAllowedStorySubresource(
                url = "https://sunrise.example/api/v1/attachments/x1/content?sig=abc",
                scheme = "https",
                method = "GET",
                isForMainFrame = true,
                allowedUrls = signed,
            ),
        )
    }

    @Test
    fun refusesUnlistedExternalUrlsAndNonGetMethods() {
        assertFalse(
            isAllowedStorySubresource(
                url = "https://evil.example/tracker.png",
                scheme = "https",
                method = "GET",
                isForMainFrame = false,
                allowedUrls = signed,
            ),
        )
        assertFalse(
            isAllowedStorySubresource(
                url = "https://sunrise.example/api/v1/attachments/x1/content?sig=abc",
                scheme = "https",
                method = "POST",
                isForMainFrame = false,
                allowedUrls = signed,
            ),
        )
        assertFalse(
            isAllowedStorySubresource(
                url = "file:///etc/passwd",
                scheme = "file",
                method = "GET",
                isForMainFrame = false,
                allowedUrls = setOf("file:///etc/passwd"),
            ),
        )
    }
}
