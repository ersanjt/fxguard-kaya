"""Scoped optional accounting release. Inputs are a private, hash-verified manifest.

prepare builds an overlay and rehearses on an online SQLite backup.
publish replaces only the prepared files and restarts only the named backend.
Configuration, permissions, activation flags, gateway and standby are preserved.
"""
import difflib
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import time
import traceback
import urllib.request
import zipfile


def digest(data):
    if not isinstance(data, bytes):
        data = json.dumps(data, sort_keys=True, default=str).encode()
    return hashlib.sha256(data).hexdigest()


def private(name, value):
    target = STAGE / name
    target.write_text(json.dumps(value, sort_keys=True))
    target.chmod(0o600)


def run(args, data=None, timeout=180):
    r = subprocess.run(args, input=data, capture_output=True, timeout=timeout)
    if r.returncode:
        log = STAGE / 'command-error.log'
        log.write_bytes(r.stdout + r.stderr)
        log.chmod(0o600)
        raise RuntimeError('COMMAND_FAILED_SEE_PRIVATE_LOG')
    return r.stdout


def read_db(file, operation):
    con = sqlite3.connect('file:' + str(file) + '?mode=ro', uri=True, timeout=30)
    try:
        return operation(con)
    finally:
        con.close()


def backup(target):
    assert not target.exists()
    destination = sqlite3.connect(target)
    try:
        read_db(ROOT / 'backend/database.sqlite', lambda c: c.backup(destination))
        assert destination.execute('pragma quick_check').fetchone()[0] == 'ok'
    finally:
        destination.close()
    target.chmod(0o600)


def protected(file):
    def collect(c):
        result = {}
        fields = {
            'Users': ['id', 'tenantId', 'name', 'email', 'password', 'role', 'permissions', 'isActive', 'tokenVersion'],
            'Messages': ['id', 'tenantId', 'conversationId', 'customerId', 'userId', 'whatsappId', 'direction', 'content', 'type', 'hasMedia', 'mediaData', 'timestamp', 'isAutoReply'],
            'Tenants': ['id', 'slug', 'panelKey', 'industry', 'enabledSkills'],
            'Transactions': ['id', 'tenantId', 'type', 'amount', 'currency', 'status', 'metadata'],
        }
        for table, columns in fields.items():
            actual = {r[1] for r in c.execute('pragma table_info("' + table + '")')}
            selected = [name for name in columns if name in actual]
            assert selected and selected[0] == 'id'
            query = 'select ' + ','.join('"' + name + '"' for name in selected) + ' from "' + table + '"'
            result[table] = {str(row[0]): digest(list(row[1:])) for row in c.execute(query)}
        return result
    return read_db(file, collect)


def old_schema(file):
    return read_db(file, lambda c: {r[0]: r[1] for r in c.execute("select name,sql from sqlite_master where name not like 'sqlite_%'")})


def assert_preserved(before, after):
    for table, rows in before.items():
        assert all(after[table].get(key) == value for key, value in rows.items()), 'PROTECTED_ROWS_CHANGED:' + table


def configurations():
    info = json.loads(run(['docker', 'inspect', M['backend'], M['gateway'], M['redis']]))
    return {
        'files': {f: digest((ROOT / f).read_bytes()) for f in ['backend/.env', 'gateway/.env']},
        'containers': {r['Name']: {'config': digest({k: r[k] for k in ['Config', 'HostConfig', 'Mounts', 'Image']}), 'started': r['State']['StartedAt']} for r in info},
    }


def isolated(arguments, env='test', timeout=180, volume=None):
    overlay = volume or STAGE / 'overlay'
    return run(['docker', 'run', '--rm', '--network', 'none', '--read-only', '--cpus', '2', '--memory', '1g', '--pids-limit', '128',
                '--tmpfs', '/tmp:rw,nosuid,size=128m', '-e', 'NODE_ENV=' + env, '-e', 'USE_SQLITE=true', '-e', 'LOG_DIR=/tmp/fx-test-logs',
                '-v', str(overlay) + ':/app:rw', '-v', str(ROOT / 'backend/node_modules') + ':/app/backend/node_modules:ro',
                '-v', str(ROOT / 'gateway/node_modules') + ':/app/gateway/node_modules:ro', '-w', '/app/backend', M['image'], 'node', *arguments], timeout=timeout)


def patch(current, left, right, file):
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, left, right, autojunk=False).get_opcodes():
        if tag == 'equal':
            continue
        old, new = ''.join(left[i1:i2]), ''.join(right[j1:j2])
        if old and current.count(old) == 1:
            current = current.replace(old, new, 1)
            continue
        found = False
        for width in [1, 2, 3, 4, 5, 8]:
            pre, post = ''.join(left[max(0, i1-width):i1]), ''.join(left[i2:i2+width])
            context = pre + old + post
            if context and current.count(context) == 1:
                current = current.replace(context, pre + new + post, 1)
                found = True
                break
        assert found, 'SOURCE_CONTEXT_MISMATCH:' + file + ':' + str(i1)
    return current


def prepare():
    assert not (STAGE / 'prepared.json').exists()
    before = configurations()
    source_before = {f: digest((ROOT / f).read_bytes()) if (ROOT / f).exists() else None for f in M['runtimeFiles']}
    with urllib.request.urlopen('https://codeload.github.com/' + M['repository'] + '/zip/' + M['head'], timeout=60) as r:
        (STAGE / 'source.zip').write_bytes(r.read())
    overlay = STAGE / 'overlay'
    ignore = shutil.ignore_patterns('node_modules', '.env', '.env.*', 'uploads', 'public', 'logs', '*.log', '*.sqlite*', '*.db*', 'backups', '.git', 'sessions*', '.wwebjs*')
    shutil.copytree(ROOT / 'backend', overlay / 'backend', ignore=ignore)
    for folder in ['js', 'css', 'partials']:
        shutil.copytree(ROOT / 'backend/public' / folder, overlay / 'backend/public' / folder)
    for name in ['dashboard.html', 'login.html', 'crm-build.json']:
        shutil.copy2(ROOT / 'backend/public' / name, overlay / 'backend/public' / name)
    for folder in ['backend/node_modules', 'gateway/node_modules', 'backend/uploads']:
        (overlay / folder).mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(STAGE / 'source.zip') as archive:
        prefix = archive.namelist()[0]
        for file, expected in M['files'].items():
            assert file.startswith('backend/') and '..' not in Path(file).parts
            content = archive.read(prefix + file)
            assert digest(content) == expected, 'VERIFIED_BLOB_MISMATCH:' + file
            target = overlay / file
            target.parent.mkdir(parents=True, exist_ok=True)
            if file.startswith('backend/tests/'):
                target.write_bytes(content)
            elif file in M['baseFiles']:
                with urllib.request.urlopen('https://raw.githubusercontent.com/' + M['repository'] + '/' + M['base'] + '/' + file, timeout=30) as response:
                    base = response.read()
                assert digest(base) == M['baseFiles'][file]
                target.write_text(patch(target.read_text(), base.decode().splitlines(True), content.decode().splitlines(True), file))
            else:
                assert not target.exists(), 'NEW_FILE_ALREADY_EXISTS:' + file
                target.write_bytes(content)
    for file in M['files']:
        if file.endswith('.js') and '/dashboard/src/' not in file:
            isolated(['--check', '/app/' + file])
    isolated(['scripts/bundle-dashboard.js'])
    isolated(['scripts/bundle-dashboard.js', '--check'])
    for test in ['tests/fx-accounting.test.js', 'tests/tenant-skills.test.js', 'tests/chat-transfer.test.js']:
        isolated([test], timeout=240)
    baseline_failures = 0
    try:
        isolated(['tests/suite.test.js'], timeout=240)
    except RuntimeError:
        candidate_log = (STAGE / 'command-error.log').read_text()
        baseline = STAGE / 'baseline'
        shutil.copytree(overlay, baseline)
        for file in M['runtimeFiles']:
            target = baseline / file
            if (ROOT / file).exists():
                shutil.copy2(ROOT / file, target)
            else:
                target.unlink(missing_ok=True)
        baseline_failed = False
        try:
            isolated(['tests/suite.test.js'], timeout=240, volume=baseline)
        except RuntimeError:
            baseline_failed = True
        assert baseline_failed, 'CANDIDATE_ONLY_REGRESSION'
        baseline_log = (STAGE / 'command-error.log').read_text()
        counts = lambda text: re.search(r'Results:\s*(\d+) passed, (\d+) failed', text)
        candidate_counts, baseline_counts = counts(candidate_log), counts(baseline_log)
        assert candidate_counts and baseline_counts and candidate_counts.groups() == baseline_counts.groups()
        assert candidate_counts.group(2) == '1', 'UNREVIEWED_BASELINE_FAILURE'
        summary = lambda text: re.findall(r'✗\s*(.+)', text.split('Failed tests:')[-1])
        assert summary(candidate_log) == summary(baseline_log)
        assert len(summary(candidate_log)) == 1 and summary(candidate_log)[0].startswith('incoming LID prefers the conversation staff just used'), 'UNREVIEWED_BASELINE_FAILURE'
        baseline_failures = 1
        private('suite-baseline-comparison.json', {'identicalPreexistingFailures': 1, 'candidatePassed': int(candidate_counts.group(1)), 'baselinePassed': int(baseline_counts.group(1))})
    backup(STAGE / 'rehearsal-before.sqlite')
    original = protected(STAGE / 'rehearsal-before.sqlite')
    schema = old_schema(STAGE / 'rehearsal-before.sqlite')
    shutil.copyfile(STAGE / 'rehearsal-before.sqlite', overlay / 'backend/database.sqlite')
    isolated(['-e', "(async()=>{const m=require('./models');await m.sequelize.sync();await m.sequelize.close();})().catch(()=>process.exit(1));"], env='development')
    assert_preserved(original, protected(overlay / 'backend/database.sqlite'))
    actual = old_schema(overlay / 'backend/database.sqlite')
    assert all(actual.get(k) == v for k, v in schema.items()), 'EXISTING_SCHEMA_CHANGED'
    read_db(overlay / 'backend/database.sqlite', lambda c: [(_ for _ in ()).throw(AssertionError('NONEMPTY_ACCOUNTING_TABLE')) if c.execute('select count(*) from "' + table + '"').fetchone()[0] else None for table in ['FxAccountingBooks', 'FxAccountingEntries', 'FxReceiptDrafts']])
    current = configurations()
    assert source_before == {f: digest((ROOT / f).read_bytes()) if (ROOT / f).exists() else None for f in M['runtimeFiles']}, 'SOURCES_CHANGED_DURING_PREPARATION'
    assert current == before, 'SERVICES_CHANGED_DURING_PREPARATION'
    prepared = {'configuration': current, 'before': {f: digest((ROOT / f).read_bytes()) if (ROOT / f).exists() else None for f in M['runtimeFiles']}, 'after': {f: digest((overlay / f).read_bytes()) for f in M['runtimeFiles']}}
    private('prepared.json', prepared)
    print(json.dumps({'prepared': True, 'newModuleTestsPassed': True, 'baselineEquivalentSuiteFailures': baseline_failures, 'databaseRehearsalPassed': True, 'existingSchemaPreserved': True, 'liveChanges': 0}), flush=True)


def healthy():
    start = time.monotonic()
    while time.monotonic() - start < 65:
        try:
            with urllib.request.urlopen(M['healthUrl'], timeout=5) as r:
                data = json.load(r)
                if data.get('status') in ['ok', 'degraded'] and data.get('checks', {}).get('database', {}).get('status') == 'ok':
                    return
        except Exception:
            pass
        time.sleep(2)
    raise RuntimeError('BACKEND_NOT_READY')


def atomic_copy(source, target):
    assert target.resolve().is_relative_to(ROOT) and not target.is_symlink()
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name(target.name + '.fx-release-tmp')
    assert not temp.exists()
    prior = target.stat() if target.exists() else (ROOT / 'backend/server.js').stat()
    shutil.copyfile(source, temp)
    os.chmod(temp, prior.st_mode & 0o777)
    os.chown(temp, prior.st_uid, prior.st_gid)
    os.replace(temp, target)


def publish():
    assert M['ciConclusion'] == 'success'
    p = json.loads((STAGE / 'prepared.json').read_text())
    assert configurations() == p['configuration'], 'CONFIG_CHANGED_SINCE_REHEARSAL'
    for file, sha in p['before'].items():
        assert (digest((ROOT / file).read_bytes()) if (ROOT / file).exists() else None) == sha, 'LIVE_FILE_CHANGED:' + file
    backup(STAGE / 'before.sqlite')
    old = protected(STAGE / 'before.sqlite')
    schema = old_schema(STAGE / 'before.sqlite')
    saved = STAGE / 'source-before'
    saved.mkdir(mode=0o700)
    for file, sha in p['before'].items():
        if sha is not None:
            target = saved / file
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / file, target)
    start = time.monotonic()
    try:
        for file in M['runtimeFiles']:
            atomic_copy(STAGE / 'overlay' / file, ROOT / file)
        run(['docker', 'restart', '-t', '20', M['backend']], timeout=45)
        healthy()
        assert_preserved(old, protected(ROOT / 'backend/database.sqlite'))
        actual = old_schema(ROOT / 'backend/database.sqlite')
        assert all(actual.get(k) == v for k, v in schema.items()), 'OLD_SCHEMA_CHANGED'
        current = configurations()
        assert current['files'] == p['configuration']['files']
        for name, previous in p['configuration']['containers'].items():
            assert current['containers'][name]['config'] == previous['config']
            if name != '/' + M['backend']:
                assert current['containers'][name]['started'] == previous['started']
        code = "(async()=>{const m=require('./models');try{const t=await m.Tenant.findOne({where:{slug:require('./lib/tenantHost').PLATFORM_SLUG}});const raw=t&&t.enabledSkills;const enabled=raw?JSON.parse(raw):null;const s=require('./lib/tenantSkills');if(s.isSkillEnabled({isPlatform:true,enabledSkills:enabled},'fx_accounting'))throw Error('UNEXPECTED_ACTIVATION');const p=require('./lib/permissions');for(const role of ['manager','supervisor','agent'])if(p.getPermissions({role,permissions:{}}).accounting)throw Error('UNEXPECTED_GRANT');const r=await require('./lib/gatewayClient').gatewayGet('/api/status',{timeout:15000});if(r.data.status!=='ready'||!r.data.inbound?.polling)throw Error('GATEWAY_NOT_READY');console.log(JSON.stringify({moduleDisabled:true,staffAccessDefaultOff:true,gatewayReady:true,inboundPolling:true}));}finally{await m.sequelize.close();}})().catch(()=>process.exit(1));"
        check = json.loads(run(['docker', 'exec', '-w', '/app/backend', M['backend'], 'node', '-e', code], timeout=30).decode().strip().splitlines()[-1])
        for file in ['backend/public/js/dashboard.js', 'backend/public/js/modules/constants.js']:
            with urllib.request.urlopen(M['healthUrl'].split('/health')[0] + '/' + file.split('backend/public/')[1], timeout=10) as r:
                assert digest(r.read()) == p['after'][file]
        backup(STAGE / 'after.sqlite')
        result = {'published': True, 'head': M['head'], 'releaseSeconds': round(time.monotonic()-start, 2), 'backendHealthy': True, 'gatewayNotRestarted': True, 'redisNotRestarted': True, 'configurationPreserved': True, 'oldDataPreserved': True, 'existingSchemaPreserved': True, 'postBackupVerified': True, **check}
        private('completed.json', result)
        print(json.dumps(result), flush=True)
    except Exception:
        for file, sha in p['before'].items():
            if sha is not None:
                atomic_copy(saved / file, ROOT / file)
            else:
                target = ROOT / file
                assert target.resolve().is_relative_to(ROOT)
                target.unlink(missing_ok=True)
        run(['docker', 'restart', '-t', '20', M['backend']], timeout=45)
        healthy()
        private('rollback.json', {'sourceRolledBack': True, 'databaseRestored': False})
        raise


if __name__ == '__main__':
    STAGE = Path(sys.argv[2]).resolve()
    assert STAGE.is_dir() and STAGE.stat().st_mode & 0o077 == 0
    M = json.loads((STAGE / 'manifest.json').read_text())
    ROOT = Path(M['runtimeRoot']).resolve()
    assert ROOT.is_dir() and not STAGE.is_relative_to(ROOT)
    assert M['backend'] != M['gateway'] and M['runtimeFiles'] and all(f.startswith('backend/') and '..' not in Path(f).parts for f in M['runtimeFiles'])
    try:
        {'prepare': prepare, 'publish': publish}[sys.argv[1]]()
    except Exception:
        log = STAGE / 'release-traceback.log'
        log.write_text(traceback.format_exc())
        log.chmod(0o600)
        print(json.dumps({'ok': False, 'code': 'RELEASE_FAILED_SEE_PRIVATE_LOG'}), flush=True)
        raise SystemExit(1)
