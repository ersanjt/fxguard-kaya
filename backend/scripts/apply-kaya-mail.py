#!/usr/bin/env python3
"""Kaya-only mail release; credentials remain root-private; no standby changes.
@owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
Run as root on the existing primary after CI, with the exact release SHA.
"""
import email
import hashlib
import imaplib
import json
import os
import pathlib
import re
import shutil
import shlex
import smtplib
import sqlite3
import ssl
import subprocess
import sys
import time
import urllib.request
from email.utils import parseaddr

STAGE = pathlib.Path('/srv/kaya-panel-migration/20261203T092600Z')
APP = STAGE / 'candidate'
ADDRESS = 'notifications@kaya.fxguard.io'
FILES = ['backend/services/' + x + '.js' for x in
         ['emailService', 'mailIdentity', 'platformMail', 'contactNotificationMail',
          'mainAdminIncidentNotifier', 'staffLifecycleNotifier']]
FILES += ['backend/services/config/panelSettingsLoader.js']
FIELDS = ['smtpHost', 'smtpPort', 'smtpUser', 'smtpPass', 'smtpFrom', 'smtpFromName', 'smtpSecure', 'logoUrl']

def run(args, data=None, timeout=30):
    return subprocess.run(args, input=data, capture_output=True, text=True,
                          check=True, timeout=timeout)

def health():
    with urllib.request.urlopen('http://127.0.0.1:3202/health', timeout=4) as r:
        h = json.load(r)
    assert h['checks']['database']['status'] == 'ok' and h['checks']['redis']['status'] == 'ok'
    return h

def wait_healthy():
    for _ in range(45):
        try:
            return health()
        except Exception:
            time.sleep(1)
    raise RuntimeError('Kaya health did not recover')

def private_write(path, content, uid=0, gid=0):
    assert not path.is_symlink()
    tmp = path.with_name(path.name + '.mail-next')
    with os.fdopen(os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as f:
        f.write(content)
        f.flush()
        os.fsync(f.fileno())
    os.chown(tmp, uid, gid)
    os.replace(tmp, path)

def smtp_verify(host, port, user, password):
    assert host == 'server.netinode.net' and int(port) == 465
    ctx = ssl.create_default_context()
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    with smtplib.SMTP_SSL(host, int(port), timeout=20, context=ctx) as smtp:
        smtp.login(user, password)

def dns_ready(config):
    expected = [('kaya.fxguard.io', 'MX', '10 mail.fxguard.io.'),
                ('kaya.fxguard.io', 'TXT', config['public_dns']['spf'])]
    expected += [(x['name'], 'TXT', x['value']) for x in config['public_dns']['dkim']]
    for name, kind, value in expected:
        req = urllib.request.Request('https://cloudflare-dns.com/dns-query?name=' + name + '&type=' + kind,
                                     headers={'Accept': 'application/dns-json'})
        with urllib.request.urlopen(req, timeout=15) as response:
            data = json.load(response)
        values = [''.join(shlex.split(x['data'])) if kind == 'TXT' else x['data']
                  for x in data.get('Answer', [])]
        assert value in values, 'Required Kaya mail DNS is not ready'

def restore_settings(old):
    with sqlite3.connect(APP / 'backend/database.sqlite', timeout=15) as d:
        d.execute('UPDATE panel_settings SET ' + ','.join('"' + k + '"=?' for k in FIELDS) + ' WHERE id=?',
                  [old[k] for k in FIELDS] + ['default'])

def probe(customer):
    marker = 'KAYA-MAIL-IDENTITY-' + time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())
    script = """require('dotenv').config();
const svc=require('./services/emailService');
const settings=require('./services/panelSettingsLoader');
(async()=>{const s=await settings.getPanelSettings();
const r=await svc.sendMailWithRetry({to:'notifications@kaya.fxguard.io',subject:process.argv[1],
text:'Technical verification of the dedicated Kaya notification mailbox. No customer data.',
html:svc.baseHtml('Kaya mail verification','<p>Technical verification only. No customer data.</p>',{siteName:s.siteName})});
if(!r.ok)process.exit(2);console.log('KAYA_SELF_PROBE_ACCEPTED');
process.exit(0);})().catch(()=>process.exit(3));"""
    result = run(['docker', 'exec', '-i', '-w', '/app/backend', 'kaya-panel-backend', 'node', '-e', script, marker], timeout=50)
    assert 'KAYA_SELF_PROBE_ACCEPTED' in result.stdout
    ctx = ssl.create_default_context()
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    with imaplib.IMAP4_SSL(customer['host'], 993, ssl_context=ctx, timeout=20) as imap:
        imap.login(customer['user'], customer['password'])
        for _ in range(12):
            imap.select('INBOX', readonly=True)
            status, ids = imap.search(None, 'SUBJECT', '"' + marker + '"')
            if status == 'OK' and ids[0]:
                _, data = imap.fetch(ids[0].split()[-1], '(BODY.PEEK[])')
                msg = email.message_from_bytes(next(x[1] for x in data if isinstance(x, tuple)))
                assert parseaddr(msg.get('From', ''))[1].lower() == ADDRESS
                html = '\n'.join((x.get_payload(decode=True) or b'').decode('utf-8', 'replace')
                                 for x in msg.walk() if x.get_content_type() == 'text/html')
                assert 'kaya-logo.png' in html and 'FXGuard' not in html
                return dict(marker=marker, received=True, sender=ADDRESS, kaya_logo=True)
            time.sleep(2)
    raise RuntimeError('Kaya self-probe not yet visible in its mailbox')

def main():
    sha = sys.argv[1]
    assert re.fullmatch('[0-9a-f]{40}', sha) and os.geteuid() == 0
    secret = STAGE / 'kaya-mail-config.private.json'
    assert not secret.is_symlink() and secret.stat().st_mode & 0o077 == 0
    config = json.loads(secret.read_text())
    customer, platform = config['customer'], config['platform']
    assert customer['user'] == ADDRESS and platform['CONTACT_SMTP_USER'] == 'notifications@fxguard.io'
    health()
    dns_ready(config)
    smtp_verify(customer['host'], customer['port'], customer['user'], customer['password'])
    smtp_verify(platform['CONTACT_SMTP_HOST'], platform['CONTACT_SMTP_PORT'],
                platform['CONTACT_SMTP_USER'], platform['CONTACT_SMTP_PASS'])
    release = STAGE / ('kaya-mail-release-' + sha)
    release.mkdir(mode=0o700, exist_ok=True)
    for rel in FILES:
        path = release / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen('https://raw.githubusercontent.com/ersanjt/fxguard-kaya/' + sha + '/' + rel, timeout=25) as r:
            path.write_bytes(r.read())
    sources = {rel: (release / rel).read_text() for rel in FILES}
    run(['docker', 'exec', '-i', 'kaya-panel-backend', 'node', '-e',
         "const vm=require('vm');let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{for(const [f,c] of Object.entries(JSON.parse(s)))new vm.Script(c,{filename:f});console.log('MAIL_SYNTAX_OK')});"],
        json.dumps(sources))
    # Public HTTPS image was verified from the client; do not depend on server-to-self proxy access.
    assert (APP / 'backend/public/brand/kaya-logo.png').read_bytes().startswith(bytes([137, 80, 78, 71, 13, 10, 26, 10]))
    backup = STAGE / ('kaya-mail-rollback-' + time.strftime('%Y%m%dT%H%M%SZ', time.gmtime()))
    backup.mkdir(mode=0o700)
    env_path = APP / 'backend/.env'
    env_stat = env_path.stat()
    shutil.copy2(env_path, backup / 'backend.env')
    os.chmod(backup / 'backend.env', 0o600)
    with sqlite3.connect('file:' + str(APP / 'backend/database.sqlite') + '?mode=ro', uri=True) as src:
        src.row_factory = sqlite3.Row
        old = dict(src.execute('SELECT ' + ','.join('"' + k + '"' for k in FIELDS) + ' FROM panel_settings WHERE id=?', ['default']).fetchone())
        with sqlite3.connect(backup / 'database.sqlite') as dst:
            src.backup(dst)
            assert dst.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
    os.chmod(backup / 'database.sqlite', 0o600)
    private_write(backup / 'old-settings.json', json.dumps(old))
    prior = {}
    for rel in FILES:
        file = APP / rel
        prior[rel] = file.exists()
        if file.exists():
            target = backup / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(file, target)
    updates = {'CUSTOMER_PANEL_EMAIL': 'true', 'EMAIL_PANEL_URL': 'https://kaya.fxguard.io/login',
               'PLATFORM_SERVICE_MAIL_ENABLED': 'true'}
    for key in ['HOST', 'PORT', 'USER', 'PASS']:
        updates['PLATFORM_SMTP_' + key] = str(platform['CONTACT_SMTP_' + key])
    lines = [line for line in env_path.read_text().splitlines() if line.partition('=')[0].strip() not in updates]
    lines += [key + '=' + json.dumps(value) for key, value in updates.items()]
    started = time.monotonic()
    run(['docker', 'stop', '-t', '15', 'kaya-panel-backend'], timeout=25)
    try:
        for rel in FILES:
            shutil.copyfile(release / rel, APP / rel)
            os.chown(APP / rel, 10001, 10001)
            os.chmod(APP / rel, 0o644)
        private_write(env_path, '\n'.join(lines) + '\n', env_stat.st_uid, env_stat.st_gid)
        with sqlite3.connect(APP / 'backend/database.sqlite', timeout=15) as d:
            values = dict(smtpHost=customer['host'], smtpPort=int(customer['port']), smtpUser=ADDRESS,
                          smtpPass=customer['password'], smtpFrom=ADDRESS, smtpFromName='صرافی کایا', smtpSecure=1,
                          logoUrl=old['logoUrl'] or '/brand/kaya-logo.png')
            d.execute('UPDATE panel_settings SET ' + ','.join('"' + k + '"=?' for k in FIELDS) + ' WHERE id=?',
                      [values[k] for k in FIELDS] + ['default'])
        run(['docker', 'start', 'kaya-panel-backend'])
        wait_healthy()
    except Exception:
        run(['docker', 'stop', '-t', '10', 'kaya-panel-backend'], timeout=20)
        for rel in FILES:
            if prior[rel]:
                shutil.copyfile(backup / rel, APP / rel)
                os.chown(APP / rel, 10001, 10001)
        private_write(env_path, (backup / 'backend.env').read_text(), env_stat.st_uid, env_stat.st_gid)
        restore_settings(old)
        run(['docker', 'start', 'kaya-panel-backend'])
        wait_healthy()
        raise RuntimeError('Kaya mail files/settings rolled back; no customer database restore')
    availability = round(time.monotonic() - started, 2)
    # A failed delivery probe must not restart a healthy service or restore the DB.
    result = probe(customer)
    timer = run(['systemctl', 'is-active', 'kaya-panel-standby-backup.timer']).stdout.strip()
    report = dict(revision=sha, status='active', sender=ADDRESS, platform_sender='notifications@fxguard.io',
                  service_mail_roles=['owner', 'admin'], backup=str(backup), backup_integrity='ok',
                  restart_to_healthy_seconds=availability, probe=result, backup_timer=timer,
                  runtime_sha256={rel: hashlib.sha256((APP / rel).read_bytes()).hexdigest() for rel in FILES})
    private_write(STAGE / 'kaya-mail-deployed.json', json.dumps(report, indent=2))
    print(json.dumps(report))

if __name__ == '__main__':
    main()
