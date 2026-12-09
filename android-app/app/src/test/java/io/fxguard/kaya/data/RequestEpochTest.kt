/** Regressions for rapid chat switches, logout and typing during an in-flight send.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 */
package io.fxguard.kaya.data

import org.junit.Assert.*
import org.junit.Test

class RequestEpochTest {
    @Test fun slowerOldResponseCannotReplaceNewSearchResults() {
        val requests = RequestEpoch()
        val older = requests.next()
        val newer = requests.next()
        var displayed = ""
        if (requests.accepts(newer)) displayed = "new results"
        if (requests.accepts(older)) displayed = "stale results"
        assertEquals("new results", displayed)
    }

    @Test fun leavingAndReopeningSameChatInvalidatesItsOldSend() {
        val screen = RequestEpoch()
        val sending = screen.current()
        screen.invalidate() // leave chat A
        screen.invalidate() // reopen chat A, same ID but a fresh draft
        assertFalse(screen.accepts(sending))
        assertTrue(screen.accepts(screen.current()))
    }

    @Test fun logoutDiscardsEveryOutstandingResponse() {
        val requests = RequestEpoch()
        val loggedIn = requests.next()
        requests.invalidate()
        assertFalse(requests.accepts(loggedIn))
        assertTrue(requests.accepts(requests.next()))
    }

    @Test fun sendingPreservesNewDraftAndClearsOnlySubmittedDraft() {
        assertEquals("new typing", remainingDraft("new typing", "old message"))
        assertEquals("", remainingDraft("  submitted  ", "  submitted  "))
        assertEquals("submitted\nextra", remainingDraft("submitted\nextra", "submitted"))
    }

    @Test fun otpSupportsPersianArabicAndAsciiWithoutSendingOtherCharacters() {
        assertEquals("123456", normalizeOtp("۱۲۳۴۵۶"))
        assertEquals("012345", normalizeOtp("٠١٢٣٤٥"))
        assertEquals("123456", normalizeOtp(" 1-۲٣ 4۵67abc"))
        assertEquals("", normalizeOtp("abcdef"))
    }

    @Test fun lateUnauthorizedResponseCannotExpireNewLogin() {
        assertFalse(canExpireSession("old-test-session", "new-test-session"))
        assertFalse(canExpireSession(null, "new-test-session"))
        assertFalse(canExpireSession("old-test-session", null))
        assertTrue(canExpireSession("same-test-session", "same-test-session"))
    }
}
