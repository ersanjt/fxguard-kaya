"""Refresh only hashed CSS/JS for the reviewed production campaign release."""
import gzip, hashlib, json, pathlib, re, subprocess, fcntl, time
from release import ROOT, STAGE, BE, GW, REDIS, health, gateway, info, require_mount, config_hashes, versions, sha, copy, install, write_json

lock = open('/run/lock/kaya-panel-scoped-release.lock','a')
fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
p = json.loads((STAGE/'prepared.json').read_text())
receipt = json.loads((STAGE/'published.json').read_text())
assert receipt['published'] and receipt['build']==p['newBuild'] and versions()==p['after']
assert config_hashes()==p['config']
require_mount(); health(); gateway()
transport = {n:info(n) for n in (BE,GW,REDIS)}
public=ROOT/'backend/public'; original=STAGE/'source-before/backend/public'
work=STAGE/'asset-correction'; work.mkdir(mode=0o700)
backup=work/'before'; backup.mkdir(); staged=work/'after'; staged.mkdir()
paths=['dashboard.html','login.html','crm-build.json']
for name in paths: copy(public/name,backup/name)
html=(public/'dashboard.html').read_text(encoding='utf-8')
pat=r'const manifest = (\{[^\r\n]*\});'
m=re.findall(pat,html); assert len(m)==1
old=json.loads(m[0]); assert set(old)=={'css','js'}
manifest={}; assets={}
for k,rel in [('css','css/dashboard.css'),('js','js/dashboard.js')]:
    def old_asset(h):
        assert re.fullmatch('[0-9a-f]{64}',h)
        b=(public/('asset-'+h+'.bin')).read_bytes(); assert hashlib.sha256(b).hexdigest()==h
        return b
    parts=[old_asset(h) for h in old[k]]
    assert gzip.decompress(b''.join(parts))==(original/rel).read_bytes(), 'previous served asset differs from source backup'
    data=(public/rel).read_bytes()
    assert data!=(original/rel).read_bytes()
    assert (b'bulk-send-modal' in data if k=='css' else b'/api/bulk/campaign/config' in data)
    compressed=gzip.compress(data,compresslevel=9,mtime=0)
    size=len(parts[0]); assert 4096<=size<=250000
    manifest[k]=[]
    for i in range(0,len(compressed),size):
        segment=compressed[i:i+size]; digest=hashlib.sha256(segment).hexdigest(); name='asset-'+digest+'.bin'
        manifest[k].append(digest); assets[name]=segment
    assert gzip.decompress(b''.join(assets['asset-'+h+'.bin'] for h in manifest[k]))==data
new=hashlib.sha256((p['newBuild']+json.dumps(manifest,sort_keys=True)).encode()).hexdigest()[:12]
html,n=re.subn(pat,lambda _: 'const manifest = '+json.dumps(manifest,separators=(',',':'))+';',html); assert n==1
html,n=re.subn(r"const build = '[0-9a-f]+';",lambda _: "const build = '"+new+"';",html); assert n==1
html=html.replace(p['newBuild'],new)
(staged/'dashboard.html').write_text(html,encoding='utf-8')
(staged/'login.html').write_text((public/'login.html').read_text(encoding='utf-8').replace(p['newBuild'],new),encoding='utf-8')
meta=json.loads((public/'crm-build.json').read_text()); meta['id']=new
(staged/'crm-build.json').write_text(json.dumps(meta,indent=2)+'\n')
for name,data in assets.items():
    dest=public/name
    if dest.exists(): assert sha(dest)==hashlib.sha256(data).hexdigest()
    else:
        (staged/name).write_bytes(data); install(staged/name,dest)
# New immutable assets are installed before the HTML references them. Keep old assets.
def fetch(url):
    return subprocess.check_output(['curl','-fsS','--max-time','12',url],timeout=20)
for name,data in assets.items():
    assert fetch('http://127.0.0.1:3202/'+name)==data, 'local hash asset mismatch'
    assert fetch('https://kaya.fxguard.io/'+name)==data, 'public hash asset mismatch'
assert versions()==p['after'] and config_hashes()==p['config']
assert transport=={n:info(n) for n in transport}; gateway(); health()
installed=[]
try:
    for name in paths:
        assert sha(public/name)==sha(backup/name)
        install(staged/name,public/name); installed.append(name)
    local=fetch('http://127.0.0.1:3202/dashboard'); assert new.encode() in local and all(h.encode() in local for seq in manifest.values() for h in seq)
    external=fetch('https://kaya.fxguard.io/dashboard?assetCorrection='+new); assert new.encode() in external and all(h.encode() in external for seq in manifest.values() for h in seq)
    assert json.loads(fetch('https://kaya.fxguard.io/crm-build.json?assetCorrection='+new))['id']==new
    health(); result=gateway(); assert transport=={n:info(n) for n in transport}; assert config_hashes()==p['config']
    write_json('asset-correction-published.json',{'published':True,'build':new,'assets':len(assets),'gateway':result,'noContainerRestart':True,'staticFiles':paths})
    print('ASSET_CORRECTION_PUBLISHED',json.dumps({'build':new,'assets':len(assets),'gateway':result,'noContainerRestart':True}),flush=True)
except BaseException:
    for name in reversed(installed): install(backup/name,public/name)
    health(); gateway(); print('STATIC_ROLLBACK',flush=True); raise
