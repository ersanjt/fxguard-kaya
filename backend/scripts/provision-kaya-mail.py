#!/usr/bin/env python3
"""Provision only Kaya's approved notification mailbox on existing cPanel hosting.
@owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
Stdout is PRIVATE JSON; caller must redirect it and never log it.
"""
import crypt
import json
import os
import pathlib
import secrets
import smtplib
import ssl
import subprocess

DOMAIN = 'kaya.fxguard.io'
ADDRESS = 'notifications@' + DOMAIN

def call(module, function, **params):
    result = subprocess.run(['/usr/local/cpanel/bin/uapi', '--output=json', module, function] +
                            [k + '=' + str(v) for k, v in params.items()],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            universal_newlines=True, timeout=60)
    payload = json.loads(result.stdout).get('result', {})
    if payload.get('status') != 1:
        raise RuntimeError('cPanel operation failed: ' + module + '/' + function)
    return payload.get('data')

domains = call('DomainInfo', 'list_domains') or {}
present = DOMAIN in sum([v for v in domains.values() if isinstance(v, list)], []) or DOMAIN == domains.get('main_domain')
if not present:
    # Local cPanel vhost only; authoritative Cloudflare tunnel records are not changed.
    call('SubDomain', 'addsubdomain', domain='kaya', rootdomain='fxguard.io', dir='kaya-mail-domain')

private = pathlib.Path.home() / '.fxguard-mail'
assert not private.is_symlink()
private.mkdir(mode=0o700, exist_ok=True)
os.chmod(str(private), 0o700)
path = private / 'kaya-notifications.json'
rows = call('Email', 'list_pops', domain=DOMAIN) or []
existing = any((r.get('email') or r.get('login')) == ADDRESS for r in rows)
if path.exists():
    assert not path.is_symlink() and path.stat().st_mode & 0o077 == 0
    customer = json.loads(path.read_text())
    assert customer['user'] == ADDRESS
else:
    assert not existing, 'Stop: existing mailbox has no managed password; never reset it'
    customer = dict(host='server.netinode.net', port=465, user=ADDRESS,
                    password=secrets.token_urlsafe(48), sender=ADDRESS)
    with os.fdopen(os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as f:
        json.dump(customer, f)
if not existing:
    password_hash = crypt.crypt(customer['password'], crypt.mksalt(crypt.METHOD_SHA512))
    call('Email', 'add_pop', email='notifications', domain=DOMAIN,
         password_hash=password_hash, quota=250, send_welcome_email=0)
call('Email', 'set_always_accept', domain=DOMAIN, alwaysaccept='local')
call('EmailAuth', 'enable_dkim', domain=DOMAIN)
dkim = call('EmailAuth', 'validate_current_dkims', domain=DOMAIN) or []
records = [dict(name=r.get('domain'), value=r.get('expected')) for r in dkim if r.get('expected')]
assert records, 'DKIM public key unavailable; stop before deployment'
context = ssl.create_default_context()
if hasattr(ssl, "TLSVersion"):
    context.minimum_version = ssl.TLSVersion.TLSv1_2
else:
    context.options |= ssl.OP_NO_TLSv1 | ssl.OP_NO_TLSv1_1
with smtplib.SMTP_SSL(customer['host'], customer['port'], timeout=25, context=context) as smtp:
    smtp.login(customer['user'], customer['password'])
platform_path = private / 'notifications.json'
assert platform_path.stat().st_mode & 0o077 == 0
platform = json.loads(platform_path.read_text())
assert platform['CONTACT_SMTP_USER'] == 'notifications@fxguard.io'
print(json.dumps(dict(customer=customer, platform=platform, public_dns=dict(
    domain=DOMAIN, mx='mail.fxguard.io', spf='v=spf1 include:secureserver.net -all',
    dkim=records), smtp_authenticated=True)))
