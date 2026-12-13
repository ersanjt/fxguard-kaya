"""Operator orchestration; all host details and verified blob hashes are private manifest inputs.

Never emits message contents or credentials. Does not modify configuration, schema,
previous records, or standby systems. See docs/WHATSAPP-HISTORY-RECOVERY.md.
"""
import base64
import collections
import contextlib
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import zipfile
import traceback


def digest(value):
    if not isinstance(value, bytes):
        value = json.dumps(value, sort_keys=True, default=str).encode()
    return hashlib.sha256(value).hexdigest()


def private(name, value):
    p = STAGE / name
    p.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    p.write_text(json.dumps(value, ensure_ascii=False))
    p.chmod(0o600)


def execute(args, *, data=None, timeout=180):
    r = subprocess.run(args, input=data, capture_output=True, timeout=timeout)
    if r.returncode:
        p = STAGE / 'operator-error.log'
        p.write_bytes(r.stdout + r.stderr)
        p.chmod(0o600)
        raise RuntimeError('OPERATION_FAILED_PRIVATE_LOG')
    return r.stdout


def gateway_get(path):
    assert path in ['/api/status', '/api/chats', '/api/inbound-queue'] or path.startswith('/api/recovery/history?')
    code = '''(async()=>{const m=require('./models');try{const p=JSON.parse(require('fs').readFileSync(0,'utf8')).path;const r=await require('./lib/gatewayClient').gatewayGet(p,{timeout:70000});process.stdout.write(JSON.stringify(r.data));}catch(e){process.stdout.write(JSON.stringify({error:true,status:e.response?.status||0}));}finally{await m.sequelize.close();}})();'''
    raw = execute(['docker', 'exec', '-i', '-w', '/app/backend', M['backend'], 'node', '-e', code], data=json.dumps({'path': path}).encode(), timeout=80)
    return json.loads(raw)


def container_fingerprints():
    rows = json.loads(execute(['docker', 'inspect', M['backend'], M['gateway'], M['redis']]))
    return {d['Name']: {'config': digest({k: d[k] for k in ['Config', 'HostConfig', 'Mounts', 'Image']}),
                       'startedAt': d['State']['StartedAt']} for d in rows}


def config_hashes():
    return {f: digest((ROOT / f).read_bytes()) for f in ['backend/.env', 'gateway/.env']}


def connect(p, readonly=False):
    return sqlite3.connect('file:' + str(p) + ('?mode=ro' if readonly else ''), uri=True, timeout=30)


def backup(dest):
    assert not dest.exists()
    a = connect(ROOT / 'backend/database.sqlite', True)
    b = connect(dest)
    try:
        a.backup(b)
        assert b.execute('pragma quick_check').fetchone()[0] == 'ok'
    finally:
        a.close()
        b.close()
    dest.chmod(0o600)


def snapshot(p):
    c = connect(p, True)
    result = {}
    try:
        for (table,) in c.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%'"):
            quoted = '"' + table.replace('"', '""') + '"'
            cursor = c.execute('select rowid,* from ' + quoted)
            result[table] = {str(row[0]): digest(list(row[1:])) for row in cursor}
    finally:
        c.close()
    return result


def schema(p):
    c = connect(p, True)
    try:
        return c.execute('select type,name,tbl_name,sql from sqlite_master order by type,name').fetchall()
    finally:
        c.close()


def old_rows_unchanged(before, after):
    return all(all(after.get(t, {}).get(k) == v for k, v in rows.items()) for t, rows in before.items())


def atomic_copy(source, target):
    assert target.resolve().is_relative_to(ROOT) and not target.is_symlink()
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name(target.name + '.history-tmp')
    assert not temp.exists()
    previous = target.stat() if target.exists() else None
    shutil.copyfile(source, temp)
    os.chmod(temp, previous.st_mode & 0o777 if previous else 0o644)
    if previous:
        os.chown(temp, previous.st_uid, previous.st_gid)
    os.replace(temp, target)


def isolated(args, *, production=False, live=False):
    volume = ROOT if live else STAGE / 'overlay'
    cmd = ['docker', 'run', '--rm', '--network', 'none', '--read-only', '--cpus', '2', '--memory', '1g', '--pids-limit', '128',
           '--tmpfs', '/tmp:rw,nosuid,size=128m', '-e', 'NODE_ENV=' + ('production' if production else 'test'), '-e', 'USE_SQLITE=true',
           '-e', 'LOG_DIR=/tmp/recovery-logs', '-v', str(volume) + ':/app:rw', '-v', str(STAGE) + ':/recovery:ro',
           '-v', str(ROOT / 'backend/node_modules') + ':/app/backend/node_modules:ro',
           '-v', str(ROOT / 'gateway/node_modules') + ':/app/gateway/node_modules:ro', '-w', '/app/backend', M['image'], 'node', *args]
    return execute(cmd)


def prepare():
    archive = STAGE / 'source.zip'
    urllib.request.urlretrieve('https://codeload.github.com/' + M['repository'] + '/zip/' + M['head'], archive)
    overlay = STAGE / 'overlay'
    assert not overlay.exists()
    ignore = shutil.ignore_patterns('node_modules', '.env', '.env.*', 'uploads', 'public', 'logs', '*.log', '*.sqlite*', '*.db*', 'backups', '.git', 'sessions*', '.wwebjs*')
    shutil.copytree(ROOT / 'backend', overlay / 'backend', ignore=ignore)
    for folder in ['src', 'tests']:
        shutil.copytree(ROOT / 'gateway' / folder, overlay / 'gateway' / folder, ignore=ignore)
    for folder in ['backend/node_modules', 'gateway/node_modules', 'backend/uploads']:
        (overlay / folder).mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive) as z:
        prefix = z.namelist()[0]
        for f, sha in M['files'].items():
            assert '..' not in Path(f).parts and f.startswith(('backend/', 'gateway/'))
            content = z.read(prefix + f)
            assert digest(content) == sha, 'VERIFIED_BLOB_MISMATCH'
            if f == 'gateway/src/index.js':
                fresh = content.decode()
                start = fresh.index("require('./historyRecovery').registerHistoryRecovery")
                registration = fresh[start:fresh.index("require('./messageActions')", start)]
                target = overlay / f
                current = target.read_text()
                anchor = "app.use('/api/', requireGatewaySecret);"
                assert current.count(anchor) == 1 and "require('./historyRecovery')" not in current
                target.write_text(current.replace(anchor, anchor + '\n' + registration))
            else:
                target = overlay / f
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(content)
    isolated(['--check', '../gateway/src/index.js'])
    isolated(['--test', '../gateway/tests/history-recovery.test.js', '../gateway/tests/inbound-browser-context.test.js'])
    isolated(['tests/whatsapp-history-recovery.test.js'])
    private('prepared.json', {'config': config_hashes(), 'containers': container_fingerprints(),
        'before': {f: digest((ROOT / f).read_bytes()) if (ROOT / f).exists() else None for f in M['runtimeFiles']},
        'after': {f: digest((overlay / f).read_bytes()) for f in M['runtimeFiles']}})
    print(json.dumps({'prepared': True, 'liveFilesChanged': 0, 'isolatedTestsPassed': True}), flush=True)


def warm_gateway():
    start = time.monotonic()
    while time.monotonic() - start < 100:
        d = gateway_get('/api/status')
        if d.get('phase') == 'authenticated':
            gateway_get('/api/chats')
        if d.get('status') == 'ready' and d.get('inbound', {}).get('lastPollSuccessAt'):
            return round(time.monotonic() - start, 2)
        time.sleep(2)
    raise RuntimeError('GATEWAY_WARMUP_NOT_READY')


def publish():
    assert M['ciConclusion'] == 'success'
    p = json.loads((STAGE / 'prepared.json').read_text())
    assert config_hashes() == p['config']
    for f, h in p['before'].items():
        assert (digest((ROOT / f).read_bytes()) if (ROOT / f).exists() else None) == h
    assert not (STAGE / 'source-before').exists()
    (STAGE / 'source-before').mkdir(mode=0o700)
    for f in M['runtimeFiles']:
        if (ROOT / f).exists():
            dest = STAGE / 'source-before' / f
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / f, dest)
    try:
        for f in M['runtimeFiles']:
            atomic_copy(STAGE / 'overlay' / f, ROOT / f)
        execute(['docker', 'restart', '-t', '20', M['gateway']], timeout=45)
        seconds = warm_gateway()
    except Exception:
        # Roll back source only. Never restore a live database.
        for f, h in p['before'].items():
            if h is not None:
                atomic_copy(STAGE / 'source-before' / f, ROOT / f)
        execute(['docker', 'restart', '-t', '20', M['gateway']], timeout=45)
        warm_gateway()
        raise RuntimeError('SOURCE_ROLLED_BACK')
    assert config_hashes() == p['config']
    current = container_fingerprints()
    assert all(current[k]['config'] == v['config'] and (k == '/' + M['gateway'] or current[k]['startedAt'] == v['startedAt']) for k, v in p['containers'].items())
    private('published.json', {'published': True, 'warmupSeconds': seconds, 'configurationPreserved': True, 'standbyUntouched': True})
    print(json.dumps({'published': True, 'warmupSeconds': seconds}), flush=True)


def export():
    if (STAGE / 'bundle.json').exists():
        raise RuntimeError('EXPORT_ALREADY_EXISTS')
    listing = gateway_get('/api/chats')
    assert not listing.get('error') and not listing.get('stale'), 'CHAT_ENUMERATION_NOT_FRESH'
    chats = listing.get('chats', [])
    assert 0 < len(chats) <= 2000
    c = connect(ROOT / 'backend/database.sqlite', True)
    tenants = [r[0] for r in c.execute('select distinct tenantId from Messages')]
    assert len(tenants) == 1 and tenants[0], 'EXACT_SINGLE_TENANT_REQUIRED'
    tenant = tenants[0]
    c.close()
    merged = {}
    failures = []
    private('source-chats.json', listing)
    for number, chat in enumerate(chats, 1):
        progress = []
        result = None
        for _ in range(12):
            query = urllib.parse.urlencode({'chatId': chat['id'], 'from': M['from'], 'until': M['until']})
            result = gateway_get('/api/recovery/history?' + query)
            if result.get('error') or result.get('complete'):
                break
            progress.append((result.get('scanned'), result.get('oldest')))
            if len(progress) > 1 and progress[-1] == progress[-2]:
                break
            time.sleep(1)
        private('exports/' + digest(chat['id']) + '.json', result)
        if not result or result.get('error') or not result.get('complete'):
            failures.append({'chatId': chat['id'], 'reason': 'HISTORY_UNAVAILABLE_OR_INCOMPLETE'})
        else:
            canonical = result['chatId']
            row = merged.setdefault(canonical, {'id': canonical, 'phone': chat.get('phone') or '', 'name': chat.get('name') or '', 'complete': True, 'rows': {}})
            for message in result['rows']:
                previous = row['rows'].get(message['id'])
                assert previous is None or previous == message, 'CONFLICTING_HISTORY_EXPORT'
                row['rows'][message['id']] = message
        if number % 10 == 0 or number == len(chats):
            print(json.dumps({'scannedChats': number, 'totalChats': len(chats), 'incompleteChats': len(failures), 'exportedIncoming': sum(len(v['rows']) for v in merged.values())}), flush=True)
        time.sleep(1.5)
    bundle = {'tenantId': tenant, 'from': M['from'], 'until': M['until'], 'chats': [{**v, 'rows': list(v['rows'].values())} for v in merged.values()]}
    private('bundle.json', bundle)
    private('export-failures.json', failures)
    print(json.dumps({'exportComplete': not failures, 'coveredChats': len(merged), 'unresolvedChats': len(failures), 'incomingRows': sum(len(v['rows']) for v in bundle['chats'])}), flush=True)


def provider_id(value):
    if value and value.startswith(('true_', 'false_')):
        return value.split('_', 3)[2]
    return value


def media():
    bundle = json.loads((STAGE / 'bundle.json').read_text())
    c = connect(ROOT / 'backend/database.sqlite', True)
    existing = {provider_id(r[0]) for r in c.execute('select whatsappId from Messages where tenantId=?', (bundle['tenantId'],))}
    c.close()
    folder = STAGE / 'media'
    folder.mkdir(mode=0o700, exist_ok=True)
    # Fetch only provider-owned CDN URLs. Verify the expected plaintext SHA256;
    # unknown/missing hashes fail closed rather than silently creating bad media.
    code = """(async()=>{try{const meta=JSON.parse(require('fs').readFileSync(0,'utf8'));const urls=[meta.url,meta.directPath&&'https://mmg.whatsapp.net'+meta.directPath].filter(Boolean);if(!urls.length||urls.some(v=>{const u=new URL(v);return u.protocol!=='https:'||!/(^|\\.)whatsapp\\.net$/.test(u.hostname)}))throw Error('INVALID_MEDIA_HOST');if(!meta.filehash)throw Error('MISSING_MEDIA_HASH');const r=await require('./src/waMediaDecrypt').downloadAndDecryptWhatsAppMedia({...meta,url:urls[0]});if(r.error||!r.data)throw Error('MEDIA_UNAVAILABLE');const data=Buffer.from(r.data,'base64');if(!data.length||data.length>20*1024*1024)throw Error('INVALID_MEDIA_SIZE');const hash=require('crypto').createHash('sha256').update(data).digest();if(!hash.equals(Buffer.from(meta.filehash,'base64')))throw Error('MEDIA_INTEGRITY_FAILED');process.stdout.write(JSON.stringify({data:r.data,mimetype:r.mimetype,filename:r.filename}));}catch(_){process.stdout.write(JSON.stringify({error:true}));}})();"""
    failures = []
    recovered = 0
    total = 0
    extensions = {'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'video/mp4': 'mp4', 'application/pdf': 'pdf'}
    for chat in bundle['chats']:
        for row in chat['rows']:
            if not row.get('hasMedia') or provider_id(row['id']) in existing:
                continue
            total += 1
            raw = execute(['docker', 'exec', '-i', '-w', '/app/gateway', M['gateway'], 'node', '-e', code], data=json.dumps(row.get('mediaMeta') or {}).encode(), timeout=150)
            result = json.loads(raw)
            if result.get('error'):
                failures.append({'chatId': chat['id'], 'id': row['id'], 'reason': 'MEDIA_UNAVAILABLE_OR_UNVERIFIED'})
                continue
            content = base64.b64decode(result['data'], validate=True)
            assert 0 < len(content) <= 20 * 1024 * 1024
            sha = digest(content)
            mimetype = result.get('mimetype') or 'application/octet-stream'
            ext = extensions.get(mimetype.split(';')[0], 'bin')
            name = 'wa-recovery-' + sha + '.' + ext
            target = folder / name
            if target.exists():
                assert digest(target.read_bytes()) == sha
            else:
                target.write_bytes(content)
                target.chmod(0o600)
            row['mediaData'] = {'url': '/uploads/' + name, 'filename': result.get('filename') or name, 'mimetype': mimetype, 'size': len(content), 'sha256': sha}
            recovered += 1
            if total % 10 == 0:
                print(json.dumps({'processedMedia': total, 'verifiedMedia': recovered, 'unresolvedMedia': len(failures)}), flush=True)
            time.sleep(1)
    private('media-failures.json', failures)
    private('bundle-ready.json', bundle)
    print(json.dumps({'processedMedia': total, 'verifiedMedia': recovered, 'unresolvedMedia': len(failures)}), flush=True)


def cli(*args, live=False):
    bundle = json.loads((STAGE / 'bundle-ready.json').read_text())
    raw = isolated(['scripts/recover-whatsapp-history.js', '/recovery/bundle-ready.json', '--tenant=' + bundle['tenantId'], *args], production=True, live=live)
    # dotenv/dependency warnings may precede the one structured result line.
    result = json.loads(raw.decode().strip().splitlines()[-1])
    assert result.get('ok') is not False
    return result


def copy_media(destination):
    destination.mkdir(parents=True, exist_ok=True)
    for source in (STAGE / 'media').iterdir():
        assert source.is_file() and not source.is_symlink()
        target = destination / source.name
        assert not target.is_symlink()
        if target.exists():
            assert digest(target.read_bytes()) == digest(source.read_bytes())
        else:
            # A content-addressed new path is never allowed to overwrite a file.
            with target.open('xb') as out:
                out.write(source.read_bytes())
            target.chmod(0o644)


def backend_healthy():
    # Some existing deployments intentionally have no Docker HEALTHCHECK.
    # Verify the actual application and database through its local health API.
    url = M['backendHealthUrl']
    parsed = urllib.parse.urlparse(url)
    assert parsed.scheme == 'http' and parsed.hostname == '127.0.0.1' and parsed.path == '/health'
    try:
        with urllib.request.urlopen(url, timeout=3) as response:
            report = json.loads(response.read())
            return response.status == 200 and report.get('status') in ['ok', 'degraded'] and report.get('checks', {}).get('database', {}).get('status') == 'ok'
    except (OSError, ValueError):
        return False


@contextlib.contextmanager
def frozen_backend():
    def state():
        return json.loads(execute(['docker', 'inspect', M['backend']]))[0]['State']
    previous = state()
    assert previous['Running'] and not previous['Paused'], 'BACKEND_MUST_ALREADY_BE_RUNNING'
    try:
        # Freeze in-flight handlers rather than terminating their sockets or
        # losing pending provider acknowledgments. SQLite still enforces its
        # transaction lock; a pre-existing write transaction fails safely.
        execute(['docker', 'pause', M['backend']], timeout=30)
        current = state()
        assert current['Running'] and current['Paused'], 'BACKEND_NOT_FROZEN'
        yield
    finally:
        # Also covers a pause command that took effect but returned an error.
        if state()['Paused']:
            execute(['docker', 'unpause', M['backend']], timeout=30)


def rehearse():
    assert not json.loads((STAGE / 'export-failures.json').read_text()), 'INCOMPLETE_CHAT_EXPORT'
    assert not json.loads((STAGE / 'media-failures.json').read_text()), 'UNVERIFIED_MEDIA'
    database = STAGE / 'overlay/backend/database.sqlite'
    backup(database)
    copy_media(STAGE / 'overlay/backend/uploads')
    before = snapshot(database)
    before_schema = schema(database)
    preview = cli()
    assert preview['blocked'] == 0 and preview['incompleteChats'] == 0, 'REHEARSAL_PREVIEW_BLOCKED'
    result = cli('--apply', '--writers-stopped')
    assert result['inserted'] == preview['insertable']
    assert old_rows_unchanged(before, snapshot(database)), 'REHEARSAL_CHANGED_OLD_ROWS'
    assert schema(database) == before_schema, 'REHEARSAL_CHANGED_SCHEMA'
    assert cli()['insertable'] == 0, 'REHEARSAL_NOT_IDEMPOTENT'
    c = connect(database, True)
    assert c.execute('pragma quick_check').fetchone()[0] == 'ok'
    c.close()
    proof = {'bundleSha256': digest((STAGE / 'bundle-ready.json').read_bytes()), 'preview': preview, 'result': result, 'oldRowsPreserved': True, 'schemaPreserved': True, 'rerunInsertable': 0}
    private('rehearsal.json', proof)
    print(json.dumps(proof), flush=True)


def apply():
    proof = json.loads((STAGE / 'rehearsal.json').read_text())
    assert digest((STAGE / 'bundle-ready.json').read_bytes()) == proof['bundleSha256']
    prepared = json.loads((STAGE / 'prepared.json').read_text())
    assert config_hashes() == prepared['config']
    assert all(digest((ROOT / f).read_bytes()) == h for f, h in prepared['after'].items())
    status = gateway_get('/api/status')
    queue = gateway_get('/api/inbound-queue')
    enabled = execute(['docker', 'exec', '-w', '/app/gateway', M['gateway'], 'node', '-e', "require('dotenv').config();process.stdout.write(JSON.stringify(process.env.DURABLE_INBOUND!=='false'))"])
    assert status.get('status') == 'ready' and json.loads(enabled) is True and queue.get('paused') is False and isinstance(queue.get('pending'), int), 'DURABLE_INBOUND_BUFFER_REQUIRED'
    assert not (STAGE / 'live-apply.json').exists()
    copy_media(ROOT / 'backend/uploads')
    started = time.monotonic()
    result = None
    # Gateway stays running and journals inbound messages. Only backend
    # execution is briefly frozen; its process and connections are retained.
    with frozen_backend():
        backup(STAGE / 'live-before.sqlite')
        database = ROOT / 'backend/database.sqlite'
        before = snapshot(database)
        before_schema = schema(database)
        private('live-row-hashes-before.json', before)
        result = cli('--apply', '--writers-stopped', live=True)
        assert old_rows_unchanged(before, snapshot(database)), 'LIVE_OLD_ROWS_CHANGED'
        assert before_schema == schema(database), 'LIVE_SCHEMA_CHANGED'
        assert cli(live=True)['insertable'] == 0, 'LIVE_RERUN_NOT_IDEMPOTENT'
        c = connect(database, True)
        assert c.execute('pragma quick_check').fetchone()[0] == 'ok'
        c.close()
        private('live-apply.json', {'result': result, 'oldRowsPreserved': True, 'schemaPreserved': True, 'rerunInsertable': 0})
    health = False
    for _ in range(30):
        if backend_healthy():
            health = True
            break
        time.sleep(2)
    assert health, 'BACKEND_HEALTH_NOT_READY'
    assert config_hashes() == prepared['config']
    current = container_fingerprints()
    assert all(current[k]['config'] == v['config'] for k, v in prepared['containers'].items())
    assert current['/' + M['redis']]['startedAt'] == prepared['containers']['/' + M['redis']]['startedAt']
    private('completed.json', {'result': result, 'maintenanceSeconds': round(time.monotonic() - started, 2), 'configurationPreserved': True, 'standbyUntouched': True, 'backendHealthy': True})
    print((STAGE / 'completed.json').read_text(), flush=True)


def main():
    {'prepare': prepare, 'publish': publish, 'export': export, 'media': media, 'rehearse': rehearse, 'apply': apply}[sys.argv[1]]()


if __name__ == '__main__':
    STAGE = Path(sys.argv[2]).resolve()
    assert STAGE.is_dir() and STAGE.stat().st_mode & 0o077 == 0
    M = json.loads((STAGE / 'manifest.json').read_text())
    ROOT = Path(M['runtimeRoot']).resolve()
    assert ROOT.is_dir() and not ROOT.is_symlink() and not STAGE.is_relative_to(ROOT)
    try:
        main()
    except Exception as error:
        (STAGE / 'operator-traceback.log').write_text(traceback.format_exc())
        (STAGE / 'operator-traceback.log').chmod(0o600)
        print(json.dumps({'ok': False, 'code': 'OPERATOR_FAILED_SEE_PRIVATE_LOG'}), flush=True)
        raise SystemExit(1)
