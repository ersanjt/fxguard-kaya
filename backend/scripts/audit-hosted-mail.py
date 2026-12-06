#!/usr/bin/env python3
"""FXGuard: read-only hosted-mail metadata for fxguard.io.
@owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
Never print account configuration, secrets, or message contents.
"""
import json
import pathlib
import socket
import subprocess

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
