# Conversation concurrency safety

Socket conversation sends use `deliverOutboundConversationMessage`, the same delivery service as HTTP. They re-read the active user, section permission, tenant and session version/expiry before writing or sending. Successful events are sent once per currently authorized socket, with current phone-visibility redaction. The optional RabbitMQ consumer is not used to acknowledge these interactive sends.

Provider acceptance requires a message identifier. Definitive rejection produces `failed`; timeout/connection reset or a response without an identifier produces `pending` plus server-owned `metadata.deliveryState = unknown`, with `DELIVERY_UNKNOWN`. An unknown result is not retried or failed over to another number/provider. It must be reconciled before any manual resend. No historical messages are reclassified or replayed by this release.

Unread and reply timestamps are updated only after provider acceptance. This is not a distributed transaction with WhatsApp, and does not promise exactly-once delivery across process crashes. The existing message row is persisted before the provider call. No database migration or configuration change is required.

Message pagination uses the same `(timestamp, id)` ordering as its cursor. `limit` must be an integer from 1 through 200. Group participant display names are optional, cached separately per tenant/panel/group, refreshed in the background, and share a single lookup. The cache holds at most 128 entries and performs at most four simultaneous lookups. A cold or unavailable cache does not delay returning messages; names appear on a subsequent normal reload.

## Validation

`node backend/tests/concurrency-safety.test.js` uses an in-memory database and mocked WhatsApp only. It covers 20 simultaneous staff members, send rejection/timeout/missing acknowledgement/deferred success, revoked section permission, revoked token version, expired session, inactive user, changed tenant, hidden conversation, current phone visibility, equal-timestamp pagination, invalid limits, and nonblocking/deduplicated/tenant-separated/bounded group lookups.

`node backend/tests/whatsapp-replies.test.js` also verifies ambiguous sends cannot fail over to another number or from Cloud to QR. Both run in `npm run quality` and backend CI.

## Kaya publication

Deploy only this release's backend changes onto the existing runtime. Earlier runtime patches differ from the full checkout, so check patch application in a private staging overlay and run the same regression tests there before replacing files. Preserve existing source files for rollback. Snapshot the live database consistently, but never restore that snapshot to roll back application code: users may have written new data since the snapshot.

Record pre/post configuration fingerprints, container IDs, gateway readiness, schema, account data and existing-message hashes. Restart only backend using its existing service definition; leave gateway, Redis and standby untouched. On failed readiness, restore only replaced source files and restart backend. Validate database integrity and preservation of pre-existing records after publication, without sending messages or changing group membership.
