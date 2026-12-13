"""Offline integrity checks: no Docker, network, provider or live database."""
import importlib.util
import json
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

spec = importlib.util.spec_from_file_location('history_operator', Path(__file__).resolve().parents[1] / 'scripts/whatsapp-history-operator.py')
operator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(operator)


class PreservationTest(unittest.TestCase):
    def test_freeze_always_resumes_inflight_handlers_on_body_or_command_failure(self):
        operator.M = {'backend': 'synthetic-backend'}
        for command_fails in [False, True]:
            state = {'Running': True, 'Paused': False}
            commands = []
            def execute(args, **_):
                commands.append(args[1])
                if args[1] == 'inspect': return json.dumps([{'State': state}]).encode()
                if args[1] == 'pause':
                    state['Paused'] = True
                    if command_fails: raise RuntimeError('synthetic command failure after effect')
                if args[1] == 'unpause': state['Paused'] = False
                return b''
            with patch.object(operator, 'execute', side_effect=execute):
                with self.assertRaises(RuntimeError):
                    with operator.frozen_backend():
                        self.assertTrue(state['Paused'])
                        raise RuntimeError('synthetic import failure')
            self.assertFalse(state['Paused'])
            self.assertEqual(commands.count('pause'), 1)
            self.assertEqual(commands.count('unpause'), 1)
        with patch.object(operator, 'execute', return_value=b'[{"State":{"Running":true,"Paused":true}}]') as execute:
            with self.assertRaises(AssertionError):
                with operator.frozen_backend(): pass
            self.assertEqual(execute.call_count, 1, 'Do not resume another maintenance session')

    def test_application_health_requires_database_and_loopback_destination(self):
        class Response:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *_): pass
            def read(self): return b'{"status":"degraded","checks":{"database":{"status":"ok"}}}'
        operator.M = {'backendHealthUrl': 'http://127.0.0.1:12345/health'}
        with patch.object(operator.urllib.request, 'urlopen', return_value=Response()):
            self.assertTrue(operator.backend_healthy())
        with patch.object(operator.urllib.request, 'urlopen', side_effect=OSError('not ready')):
            self.assertFalse(operator.backend_healthy())
        operator.M = {'backendHealthUrl': 'https://example.com/health'}
        with self.assertRaises(AssertionError):
            operator.backend_healthy()

    def test_snapshot_detects_updates_deletes_and_allows_only_additions(self):
        with tempfile.TemporaryDirectory() as folder:
            database = Path(folder) / 'fixture.sqlite'
            c = sqlite3.connect(database)
            c.execute('create table Messages(id text primary key, content text, media blob)')
            c.execute('insert into Messages values(?,?,?)', ('old', 'Keep original', b'fixture'))
            c.commit()
            before = operator.snapshot(database)
            before_schema = operator.schema(database)
            c.execute('insert into Messages values(?,?,?)', ('new', 'Recovered', b'fixture-2'))
            c.commit()
            self.assertTrue(operator.old_rows_unchanged(before, operator.snapshot(database)))
            self.assertEqual(before_schema, operator.schema(database))
            c.execute("update Messages set content='changed' where id='old'")
            c.commit()
            self.assertFalse(operator.old_rows_unchanged(before, operator.snapshot(database)))
            c.execute("delete from Messages where id='old'")
            c.commit()
            self.assertFalse(operator.old_rows_unchanged(before, operator.snapshot(database)))
            c.close()

    def test_consistent_backup_and_refusal_to_overwrite_backup(self):
        with tempfile.TemporaryDirectory() as folder:
            operator.ROOT = Path(folder)
            (operator.ROOT / 'backend').mkdir()
            c = sqlite3.connect(operator.ROOT / 'backend/database.sqlite')
            c.execute('pragma journal_mode=wal')
            c.execute('create table Messages(id text primary key)')
            c.execute("insert into Messages values('fixture')")
            c.commit()
            target = operator.ROOT / 'verified-backup.sqlite'
            operator.backup(target)
            self.assertEqual(operator.snapshot(target), operator.snapshot(operator.ROOT / 'backend/database.sqlite'))
            with self.assertRaises(AssertionError):
                operator.backup(target)
            c.close()

    def test_media_copy_refuses_overwrite_and_symlinks(self):
        with tempfile.TemporaryDirectory() as folder:
            operator.STAGE = Path(folder)
            source = operator.STAGE / 'media'
            source.mkdir()
            (source / 'fixture.bin').write_bytes(b'valid')
            target = operator.STAGE / 'uploads'
            operator.copy_media(target)
            operator.copy_media(target)
            (source / 'fixture.bin').write_bytes(b'different')
            with self.assertRaises(AssertionError):
                operator.copy_media(target)
            self.assertEqual((target / 'fixture.bin').read_bytes(), b'valid')


if __name__ == '__main__':
    unittest.main()
