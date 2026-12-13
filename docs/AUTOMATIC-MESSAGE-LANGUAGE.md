# Automatic message language

Assignment, employee introduction and closure notices use the customer's explicit
`customFields.preferredLanguage` first (`fa`, `tr`, `ar`, `en`; locale variants
such as `fa-IR` are accepted). Otherwise they use the customer's international
phone number. Explicitly recorded WhatsApp LID digits are never a phone number,
even if they resemble an Iranian or Turkish prefix.

For LID-only contacts the backend asks the same tenant's authenticated Gateway
for `/api/contacts/verified-phone?chatId=<lid>`. The Gateway uses the installed
WhatsApp client's `getContactLidAndPhone` method and accepts only an exact
requested LID paired with a valid PN JID. Conflicting mappings, group IDs,
number-shaped LIDs, the connected business number and unavailable lookups fail
closed. Positive mappings are cached for five minutes, negative results for
thirty seconds; concurrent requests share one lookup. Account/session changes
invalidate the cache. Lookup is bounded and never sends or reads a chat message.

Resolved numbers are an ephemeral rendering context: no customer fields,
conversation identity, server settings or delivery targets are modified. If
neither a supported preference nor a real number is available, the automatic
notice is skipped, with no sent marker or placeholder message. Ordinary staff
messages remain independent. Groups retain the prior Persian default unless an
explicit group language is set; a member's phone does not determine group language.

Built-in templates support Persian, Turkish, Arabic and English. Deliberate
custom text is preserved; a JSON language map supplies explicit translations.
Existing announcements in all four languages are checked to avoid replaying an
old assignment when identity resolution is corrected. Deployment never rewrites,
deletes or resends previously stored messages.

Tests: `backend/tests/automatic-message-language.test.js` uses mocked transport;
`gateway/tests/verified-phone-identity.test.js` uses synthetic provider mappings.
Live release verification must render the affected contact's notices without
calling a send function, compare configuration fingerprints, and preserve stored
messages. No real WhatsApp test send is needed for this fix.
