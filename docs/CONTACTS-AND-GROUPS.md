# Contacts, connected numbers and WhatsApp groups

Administrators can grant/revoke six independent permissions in Users → Permissions → Contacts, numbers and groups. Contact creation keeps its existing section-based default; contact removal and connected-number management retain their existing role defaults. All three group write permissions default **off**, including for owners. Saving these grants does not change credentials or existing messages.

- Adding/removing CRM contacts is separate from connecting a WhatsApp line. Contact removal archives conversations and retains message/history rows. Creator visibility persists through an audit record and never overrides later restrictions.
- WhatsApp settings retain the existing primary/standby connection setup. A display phone is not a new WhatsApp session; a standby needs its own supported connection/credentials. Removal disables/archives standby identity without deleting historical references; primary cannot be removed. Connection, QR, start/stop and logout use the independent management grant plus WhatsApp section access. Server-process launch remains administrator-only.
- Conversations → Create group accepts a title and up to ten international phone numbers, with explicit confirmation. Group sync displays the created group through the existing synchronization path. Existing groups expose Members when the staff member has an applicable grant. Reading participants also requires phone-visibility permission and conversation access.
- Add/remove checks the connected business number's actual group-admin role, verified PN/LID identity, and the latest membership snapshot. These actions act as that connected number, not the staff member's personal WhatsApp identity. Self and group creator cannot be removed here. Privacy-restricted additions do not send automatic private invitations.

## Durability and uncertain outcomes

Backend stores tenant/actor-scoped intent in ActivityLogs before contacting the gateway. Results with participant details are encrypted using the existing audit encryption key. The gateway fsyncs private receipts under the existing WhatsApp session directory (`group-operation-receipts`), before remote dispatch. Include this subdirectory in session backups and preserve it across gateway upgrades.

Double clicks and replayed operation IDs never dispatch again. A pending/unknown operation blocks another operation by that actor; Check result performs a read only. Add/remove can reconcile actual membership after restart. A created group with a known ID can reconcile without creating another group. If creation is uncertain and no group ID was returned, automatic retry stays blocked: an administrator must investigate the WhatsApp group list and gateway receipt before resolving the audit. Do not guess by group title or clear pending intents to make the button work.

No schema migration, environment change, real grant, group change, session reset or server deployment is included in this PR. Existing unsupported transports return a clear QR-connection requirement. This feature does not provide protection from WhatsApp account restrictions.

## Validation

`npm run quality` includes in-memory tenant/API tests and gateway mock tests for independent grants/revocation, cross-tenant/actor isolation, input limits, creator visibility, history retention, archived-number identity, actual admin verification, protected members, stale versions, privacy rejections, uncertain removal, receipt replay/restart and late completion. Browser QA uses a local synthetic adapter with external connections blocked; it never sends to WhatsApp.

SDK references: [GroupChat](https://docs.wwebjs.dev/GroupChat.html), [Client](https://docs.wwebjs.dev/Client.html). Live behavior remains subject to the installed provider implementation and WhatsApp restrictions.
