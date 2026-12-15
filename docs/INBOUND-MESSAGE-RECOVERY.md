# Inbound ownership and retry

`backend/lib/inboundMessageLease.js` owns the short processing lease used by
`services/incomingMessage.js`. A Redis marker is never proof that a message was
committed. The database lookup and unique WhatsApp ID constraint remain authoritative.

The lease uses a random owner token, a 120-second TTL, 30-second renewal, ownership
verification before insertion and compare-and-delete release on every exit path.
The process-local guard also rejects concurrent duplicate execution. Redis errors
fail the attempt instead of acknowledging an unpersisted message. A crashed worker's
lease expires; old `wa:incoming:*` two-day markers do not block the new namespace.

Messages delayed more than 20 minutes are persisted without welcome messages,
automatic assignment/rerouting, auto-responses, AI replies or push notification
bursts. This does not alter an already stored message or resend its side effects.
Current messages keep the normal automation policy.

## Incident recovery

1. Confirm gateway readiness, polling and durable queue status independently of API health.
2. Preserve a consistent SQLite backup, queued payloads and source/config fingerprints privately.
3. Match queued provider IDs to database rows. Never flush Redis or discard the queue to clear a warning.
4. Test the exact runtime patch in a network-isolated container with an in-memory database.
5. Pause only queue delivery briefly during a scoped backend replacement; retain incoming journaling.
6. Resume delivery and verify every queued ID has one committed row, previous message contents and
   account permissions remain intact, and configuration fingerprints remain unchanged.
7. Keep diagnostics and rollback files private. Do not publish message payloads, server credentials,
   session files, database backups or environment files.

Validation: `npm run quality`, including `inbound-message-lease.test.js` and
`inbound-retry.test.js` (database failure/retry, 15 duplicate deliveries, no delayed
outbound transport, legacy markers, lease ownership, expiry and Redis outage).

The live runtime contains additional journal/identity changes. Deploy these two backend
files by a reviewed scoped patch; do not overwrite the gateway or the whole runtime
with this checkout. LID selection is shared through `incomingConversationIdentity.js`: exact
recorded aliases within the current tenant are considered together. The latest visible
active conversation is used unless a human staff reply anchors another active copy.
Automatic replies, hidden/closed/archived conversations and a canonical phone alone
do not override that activity. Selection performs no merges, renames or history updates.
The CI base-branch filter includes `codex/self-service-chat-transfer` for PR 33.
The Windows receipt-rename regression only retries atomic file replacement; it never
repeats a WhatsApp group action and leaves Linux behavior unchanged.
