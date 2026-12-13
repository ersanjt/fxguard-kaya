# Reconcile a historical inbound gap

This is an operator recovery tool, not an automatic message sender. It preserves
existing message content, edits, deletions, assignments, read state and customer
records. Normal live reception remains separate.

1. Establish a fixed historical range from the last stored inbound message to
   the resumption of reception. Allow a small overlap for deduplication. The end
   must be at least twenty minutes old and the range at most forty-eight hours.
2. Use the existing authenticated, tenant-bound Gateway connection to read
   `GET /api/recovery/history?chatId=...&from=...&until=...`. This only reads
   message models and loads older history; it does not send, mark read, edit,
   revoke or change group membership. Work sequentially. Persist private exports
   outside the public web root. If `complete` is false, continue the same chat
   until coverage is established; do not equate partial cached history with a
   complete recovery. Preserve unavailable-chat errors in the report.
3. Build a bundle `{tenantId, from, until, chats:[{id,phone,name,complete,rows}]}`.
   Deduplicate canonical chat aliases. Download missing attachments using the
   existing media decryptor. Keep encryption keys only in private exports,
   never message metadata. Files must use `wa-recovery-<sha256>.<ext>`, be at most
   20 MiB and have verified hashes and sizes. Do not fabricate missing media.
4. Run `backend/scripts/recover-whatsapp-history.js <bundle> --tenant=<uuid>` for a
   read-only preview. An ambiguous identity, unsupported type, incomplete chat
   or unavailable attachment blocks application. New identities/conversations
   are restricted/hidden pending administrator review; existing visibility and
   assignments are not changed.
   Use `--platform` only for genuinely legacy null-tenant data; do not infer
   null ownership from a customer's public hostname. Pin the actual tenant ID
   from the verified database and match it against the bundle.
5. Make a consistent SQLite backup. Rehearse application against an isolated
   restored copy with networking disabled. Compare **all pre-existing rows**,
   and rerun to verify zero additional inserts.
6. Before live application, freeze every backend database writer and verify its
   paused state. Keep the Gateway's durable inbound journal running. With a
   short maintenance window, invoke the CLI with `--apply --writers-stopped`.
   The caller is responsible for proving writers are stopped; the CLI flag is
   an operational contract, not a distributed lock. SQLite `BEGIN IMMEDIATE`
   protects the transaction. No schema or configuration change is required.
7. Verify old rows are unchanged, provider IDs are not duplicated, integrity is
   good, and a second preview has zero insertable messages. Unpause the backend,
   check reception, and record counts without publishing messages or contacts.
   Never restore a live database to roll back source code or overwrite new work.

Only messages made available by WhatsApp can be reconciled. A coverage failure,
missing media or inaccessible history must be reported as unresolved rather than
declared recovered. No automatic replies or staff notifications are invoked by
the insert-only importer.

Sources: `gateway/src/historyRecovery.js`,
`backend/services/whatsappHistoryRecovery.js`,
`backend/scripts/recover-whatsapp-history.js`.

The optional `backend/scripts/whatsapp-history-operator.py` automates these stages
with a private manifest containing explicit runtime paths, container names,
commit/blob hashes and historical bounds. Run `prepare`, then `publish` only
after CI succeeds, followed by `export`, `media`, `rehearse` and `apply`.
It never discovers or changes standby systems. Publication rolls back source
on readiness failure. Application requires a successful isolated rehearsal,
verified media, a durable incoming buffer, a frozen backend writer, and a fresh
backup. Docker pause retains in-flight handlers and sockets; a `finally` block
always unpauses it, including import failures. An existing SQLite write lock
causes safe transaction failure, with no attempt to force the lock. Missing media hashes or
incomplete chat coverage block application. All exports and logs are private;
publish only aggregate counts. Do not reuse this operator for multi-writer or
multi-tenant deployments without explicitly extending its safety checks.
