#!/usr/bin/env python3
"""FXGuard dedicated sales SMTP provisioning.
@owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
Stdout contains credentials: caller must redirect it to a private file, never logs.
Existing sales/support passwords are not modified.
"""
import crypt
import json
import os
import pathlib
import secrets
import subprocess

uapi = '/usr/local/cpanel/bin/uapi'
def call(function, **params):
    result = subprocess.run([uapi, '--output=json', 'Email', function] + [k + '=' + str(v) for k, v in params.items()], stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=45)
    payload = json.loads(result.stdout).get('result', {})
    if payload.get('status') != 1:
        raise RuntimeError('Hosted mail operation failed: ' + function)
    return payload.get('data')

rows = call('list_pops', domain='fxguard.io') or []
addresses = {x.get('email') or x.get('login'): x for x in rows}
assert 'sales@fxguard.io' in addresses, 'Sales mailbox must already exist'
assert not addresses['sales@fxguard.io'].get('suspended_incoming'), 'Sales mailbox is suspended'
private = pathlib.Path.home() / '.fxguard-mail'
assert not private.is_symlink()
private.mkdir(mode=0o700, exist_ok=True)
os.chmod(str(private), 0o700)
credential = private / 'notifications.json'
if credential.exists():
    assert not credential.is_symlink() and credential.stat().st_mode & 0o077 == 0
    config = json.loads(credential.read_text())
    assert config['CONTACT_SMTP_USER'] == 'notifications@fxguard.io'
else:
    assert 'notifications@fxguard.io' not in addresses, 'Existing sender has no managed credential; stop instead of resetting it'
    config = {'CONTACT_EMAIL': 'sales@fxguard.io', 'CONTACT_SMTP_HOST': 'server.netinode.net', 'CONTACT_SMTP_PORT': '465', 'CONTACT_SMTP_USER': 'notifications@fxguard.io', 'CONTACT_SMTP_PASS': secrets.token_urlsafe(48)}
    with os.fdopen(os.open(str(credential), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as f:
        json.dump(config, f)
if 'notifications@fxguard.io' not in addresses:
    password_hash = crypt.crypt(config['CONTACT_SMTP_PASS'], crypt.mksalt(crypt.METHOD_SHA512))
    call('add_pop', email='notifications', domain='fxguard.io', password_hash=password_hash, quota=250, send_welcome_email=0)
backup = private / 'routing-before.json'
if not backup.exists():
    with os.fdopen(os.open(str(backup), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as f:
        json.dump(call('list_mxs', domain='fxguard.io'), f)
call('set_always_accept', domain='fxguard.io', alwaysaccept='local')
print(json.dumps(config))
