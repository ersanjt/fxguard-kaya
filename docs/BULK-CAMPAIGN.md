# Reviewed bulk messaging

The web dashboard customer page now opens a responsive campaign dialog. The
existing bulk endpoint remains in place for older clients. The new dialog uses
only /api/bulk/campaign/{config,preview,send,status/:id,stop/:id}.

- Customer and active-staff audiences are separate. Staff sends require an
  owner/admin with bulk permission and never write customer or conversation
  records from this route.
- Review resolves recipient IDs on the server, excludes inactive, inaccessible,
  invalid and duplicate phone records, and issues a one-time five-minute token
  bound to the operator and tenant.
- The Gateway channel is limited to 20 recipients and a minimum 30-second
  delay. The user must acknowledge risk and review the connected sender.
  The worker checks the sender before every message and stops on error. It
  never fails over to a second number or retries an ambiguous send.
- Meta delivery uses a configured Cloud template without falling back to QR.
  The review shows the parameter sample, not the server-side template body.
- The stop control stops remaining sends; a request already in flight may
  complete. Job and preview state is in process memory, not durable across
  backend restarts. Do not automatically retry after a restart or lost status.
- No connection configuration, session, Gateway code, or migrations change.

Run the focused mocked-transport test with
node backend/tests/bulk-campaign.test.js from the repository root. It also
runs within the normal backend test:all gate. No actual WhatsApp sends occur.
