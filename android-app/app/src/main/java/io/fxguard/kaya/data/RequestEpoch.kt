/** Keeps late UI responses out of a newer screen or signed-in session.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/MOBILE-APP.md
 */
package io.fxguard.kaya.data

/** Accessed on the ViewModel's main dispatcher, including completion callbacks. */
class RequestEpoch {
    private var generation = 0L
    fun next(): Long = ++generation
    fun current(): Long = generation
    fun accepts(ticket: Long): Boolean = ticket == generation
    fun invalidate() { generation++ }
}

/** TOTP accepts Persian/Arabic keyboards but sends only the six ASCII digits. */
fun normalizeOtp(value: String): String = buildString {
    for (character in value) {
        val digit = Character.digit(character, 10)
        if (digit >= 0 && length < 6) append(('0'.code + digit).toChar())
    }
}

fun remainingDraft(current: String, submitted: String): String =
    if (current == submitted) "" else current

fun canExpireSession(requestToken: String?, currentToken: String?): Boolean =
    !requestToken.isNullOrBlank() && requestToken == currentToken
