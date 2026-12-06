#!/usr/bin/env python3
"""FXGuard: read-only hosted-mail metadata for fxguard.io.
@owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
Never print account configuration, secrets, or message contents.
"""
import json
import pathlib
import socket
import subprocess
import time
from email.parser import BytesHeaderParser, BytesParser

hostname = socket.getfqdn()
print('HOSTED_MAIL_SERVER', json.dumps({'hostname': hostname, 'address': socket.gethostbyname(hostname)}))
uapi = pathlib.Path('/usr/local/cpanel/bin/uapi')
if not uapi.exists():
    raise RuntimeError('cPanel UAPI is unavailable on the deployment host')
result = subprocess.run([str(uapi), '--output=json', 'Email', 'list_pops', 'domain=fxguard.io'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=30)
data = json.loads(result.stdout).get('result', {})
if data.get('status') != 1:
    print('MAILBOX_INVENTORY_FAILED')
    raise SystemExit(1)
rows = data.get('data') or []
for mailbox in ['sales', 'support', 'notifications']:
    address = mailbox + '@fxguard.io'
    row = next((x for x in rows if x.get('email') == address or x.get('login') == address), None)
    print('REQUESTED_MAILBOX', json.dumps({'address': address, 'exists': row is not None, 'suspendedIncoming': row.get('suspended_incoming') if row else None, 'suspendedLogin': row.get('suspended_login') if row else None, 'maildirExists': (pathlib.Path.home() / 'mail' / 'fxguard.io' / mailbox).is_dir()}))

# Read only our technical probe and explicitly marked acceptance-test messages.
maildir = pathlib.Path.home() / 'mail' / 'fxguard.io' / 'sales'
found_probe = False
found_purposes = set()
paths = []
for folder in ['new', 'cur']:
    if (maildir / folder).is_dir():
        paths.extend((maildir / folder).iterdir())
for path in sorted(paths, key=lambda p: p.stat().st_mtime, reverse=True)[:100]:
    if not path.is_file() or path.stat().st_mtime < time.time() - 3600:
        continue
    with path.open('rb') as stream:
        header = b''
        while len(header) < 65536:
            line = stream.readline()
            if line in [b'', b'\n', b'\r\n']:
                break
            header += line
    parsed = BytesHeaderParser().parsebytes(header)
    if parsed.get('Message-ID') == '<fxguard-sales-smtp-20261206@fxguard.io>':
        found_probe = True
        print('SMTP_PROBE_IN_SALES_INBOX', json.dumps({'delivered': True, 'senderIsDedicated': 'notifications@fxguard.io' in parsed.get('From', ''), 'recipientIsSales': 'sales@fxguard.io' in parsed.get('To', '')}))
    if 'qa-sales-email-20261206@example.invalid' not in parsed.get('Reply-To', ''):
        continue
    with path.open('rb') as stream:
        message = BytesParser().parse(stream)
    text = ''
    for part in message.walk():
        if part.get_content_type() == 'text/plain':
            text += (part.get_payload(decode=True) or b'').decode(part.get_content_charset() or 'utf-8', errors='replace')
    for purpose in ['DEMO', 'QUOTE']:
        if 'FXGUARD-SALES-E2E-20261206-' + purpose in text:
            found_purposes.add(purpose)
            print('SALES_FORM_NOTIFICATION_IN_INBOX', json.dumps({'purpose': purpose.lower(), 'delivered': True, 'senderIsDedicated': 'notifications@fxguard.io' in parsed.get('From', ''), 'recipientIsSales': 'sales@fxguard.io' in parsed.get('To', ''), 'replyToIsApplicant': True}))
print('SALES_DELIVERY_SUMMARY', json.dumps({'smtpProbeDelivered': found_probe, 'formPurposesDelivered': sorted(found_purposes)}))
