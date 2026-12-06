#!/usr/bin/env python3
"""Create a temporary sales-only Webmail session via existing hosting ownership.
@owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
Stdout is a credential: redirect privately. Does not change any password.
"""
import ipaddress
import json
import os
import re
import subprocess

address = str(ipaddress.IPv4Address(os.environ['SESSION_REMOTE_ADDRESS']))
r = subprocess.run(['/usr/local/cpanel/bin/uapi', '--output=json', 'Session', 'create_webmail_session_for_mail_user', 'domain=fxguard.io', 'login=sales', 'locale=en', 'remote_address=' + address], stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=30)
result = json.loads(r.stdout).get('result', {})
if result.get('status') != 1:
    raise RuntimeError('Could not create sales Webmail session')
data = result.get('data') or {}
assert re.match(r'^/cpsess[0-9]+/?$', data.get('token', ''))
assert data.get('session') and isinstance(data['session'], str)
assert data.get('hostname') in [None, '', 'server.netinode.net']
print(json.dumps({'hostname': 'server.netinode.net', 'token': data['token'], 'session': data['session']}))
