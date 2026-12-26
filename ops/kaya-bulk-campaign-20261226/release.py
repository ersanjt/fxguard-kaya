import hashlib, json, os, pathlib, re, shutil, sqlite3, subprocess, sys, time, urllib.request, fcntl

ROOT = pathlib.Path('/srv/kaya-panel-migration/20261203T092600Z/candidate')
STAGE = pathlib.Path(__file__).resolve().parent
WORK = STAGE / 'overlay'
BE = 'kaya-panel-backend'
GW = 'kaya-panel-gateway'
REDIS = 'kaya-panel-redis'
IMAGE = 'kaya-panel-runtime:20261203'
COMMIT = '8ccc6885f4cb9c925aa9a9ea7fc7f8328edfbcb9'
SOURCE = ['backend/public/css/dashboard.css','backend/public/js/dashboard/src/chunk-03.js',
          'backend/public/js/i18n-en.js','backend/public/js/i18n-fa.js','backend/public/js/i18n-tr.js',
          'backend/public/partials/dashboard/html-part-06.html','backend/routes/bulk.js',
          'backend/routes/bulkCampaign.js']
GENERATED = ['backend/public/js/dashboard.js','backend/public/dashboard.html',
             'backend/public/login.html','backend/public/crm-build.json']
FILES = SOURCE + GENERATED

def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else None

def run(args, **kwargs):
    return subprocess.check_output(args, text=True, stderr=subprocess.STDOUT, timeout=120, **kwargs).strip()

def info(name):
    c = json.loads(run(['docker','inspect',name]))[0]
    s = c['State']
    return {'id':c['Id'], 'status':s['Status'], 'started':s['StartedAt'], 'pid':s['Pid'], 'restarts':c['RestartCount']}

def require_mount():
    for name in (BE,GW):
        c=json.loads(run(['docker','inspect',name]))[0]
        assert any(m['Source']==str(ROOT) and m['Destination']=='/app' for m in c['Mounts']), 'unexpected runtime mount'
        assert c['State']['Running'], name+' is not running'

def http_json(url):
    with urllib.request.urlopen(url, timeout=8) as f:
        return json.load(f)

def health():
    x=http_json('http://127.0.0.1:3202/health')
    assert x.get('status') == 'ok', 'backend health not ok'
    assert x.get('checks',{}).get('database',{}).get('status')=='ok', 'database not ok'
    assert x.get('checks',{}).get('redis',{}).get('status')=='ok', 'redis not ok'

def gateway():
    code='require("dotenv").config({quiet:true});fetch("http://127.0.0.1:"+(process.env.PORT||3201)+"/api/status",{headers:{"X-Gateway-Secret":process.env.GATEWAY_API_SECRET||""},signal:AbortSignal.timeout(8000)}).then(async r=>{const x=await r.json();console.log(JSON.stringify({http:r.status,status:x.status,phase:x.phase,usable:x.usable,suffix:String(x.number||"").replace(/\\D/g,"").slice(-4),redis:x.redis}));}).catch(()=>process.exit(1));'
    result=json.loads(run(['docker','exec',GW,'node','-e',code]).splitlines()[-1])
    assert result['http']==200 and result['usable'] is True and result['suffix']=='0880', 'primary 0880 not ready'
    return result

def versions():
    return {f:sha(ROOT/f) for f in FILES}

def config_hashes():
    return {f:sha(ROOT/f) for f in ['backend/.env','gateway/.env']}

def copy(src,dest):
    dest.parent.mkdir(parents=True,exist_ok=True)
    shutil.copy2(src,dest)

def write_json(name,x):
    (STAGE/name).write_text(json.dumps(x,indent=2),encoding='utf-8')
    (STAGE/name).chmod(0o600)

def prepare():
    assert not WORK.exists(), 'overlay already exists; do not overwrite a previous staging run'
    require_mount(); health(); print('Gateway before preparation:',gateway(),flush=True)
    WORK.mkdir(mode=0o755)
    before=versions()
    for f in FILES:
        if before[f]: copy(ROOT/f,WORK/f)
    assert before[SOURCE[-1]] is None, 'campaign route already exists'
    # The production JS contains additional chunks. Preserve all of them byte-for-byte.
    chunks=ROOT/'backend/public/js/dashboard/src'
    copies=WORK/'backend/public/js/dashboard/src'
    for f in sorted(chunks.glob('chunk-*.js')): copy(f,copies/f.name)
    assert b''.join(f.read_bytes() for f in sorted(copies.glob('chunk-*.js'))) == (ROOT/GENERATED[0]).read_bytes(), 'live JS differs from its chunks'
    merge_paths=[SOURCE[1],SOURCE[3]]
    for name in ['source.patch','html.patch']:
        excludes=['--exclude='+f for f in merge_paths] if name=='source.patch' else []
        print(run(['git','apply','--check',*excludes,str(STAGE/name)],cwd=WORK),flush=True)
        run(['git','apply',*excludes,str(STAGE/name)],cwd=WORK)
    for f in merge_paths:
        repo=STAGE/'release-repo'; base='700112447ee0250a80bb3b1f5879ae32aa8bff92'; n=pathlib.Path(f).name
        originals=STAGE/'merge-input'; originals.mkdir(exist_ok=True)
        b=originals/(n+'.base'); t=originals/(n+'.feature')
        b.write_bytes(subprocess.check_output(['git','-C',str(repo),'show',base+':'+f],timeout=90))
        t.write_bytes(subprocess.check_output(['git','-C',str(repo),'show',COMMIT+':'+f],timeout=90))
        result=subprocess.run(['git','merge-file','-p','-L','LIVE','-L','BASE','-L','FEATURE',str(WORK/f),str(b),str(t)],capture_output=True,timeout=45)
        merged=result.stdout.decode('utf-8')
        if result.returncode:
            # Reviewed live conflict: old single-step button state versus the new review workflow.
            assert f==SOURCE[1] and result.returncode==1, 'unreviewed merge conflict: '+f
            pattern=r'^<<<<<<< LIVE\n([\s\S]*?)^=======\n([\s\S]*?)^>>>>>>> FEATURE\n'
            blocks=list(re.finditer(pattern,merged,re.M)); assert len(blocks)==1,'unexpected conflict count'
            old,new=blocks[0].groups()
            assert "var submitBtn = document.getElementById('bulkSendSubmitBtn');" in old and 'submitBtn.title = n === 0' in old
            assert "var submit = bulkEl('bulkSendSubmitBtn'), reviewBtn = bulkEl('bulkReviewBtn');" in new and 'submit.disabled = busy || !bulkCampaign.review;' in new
            assert 'function setBulkSubmitState() {' in merged[max(0,blocks[0].start()-100):blocks[0].start()]
            merged=merged[:blocks[0].start()]+new+merged[blocks[0].end():]
        assert not re.search(r'^(<<<<<<< |=======\s*$|>>>>>>> )',merged,re.M), 'unresolved merge markers'
        (WORK/f).write_text(merged,encoding='utf-8')
        print('Merged live changes:', f,flush=True)
    (WORK/GENERATED[0]).write_bytes(b''.join(f.read_bytes() for f in sorted(copies.glob('chunk-*.js'))))
    old=json.loads((ROOT/GENERATED[3]).read_text())['id']
    new=hashlib.sha256((old+COMMIT+''.join(sha(WORK/f) for f in SOURCE)).encode()).hexdigest()[:12]
    for f in [GENERATED[1],GENERATED[2]]:
        p=WORK/f; raw=p.read_text(encoding='utf-8')
        raw=raw.replace(old,new)
        # Explicitly update dashboard asset cache keys, without rebuilding unrelated live HTML.
        raw=re.sub(r'((?:/|\b)(?:dashboard\.css|dashboard\.js|i18n-(?:fa|en|tr)\.js)\?v=)[^\s\"\'&<>]+',lambda m:m[1]+new,raw)
        p.write_text(raw,encoding='utf-8')
    manifest=json.loads((ROOT/GENERATED[3]).read_text()); manifest['id']=new
    (WORK/GENERATED[3]).write_text(json.dumps(manifest,indent=2)+'\n')
    for f in [SOURCE[-1],SOURCE[-2],GENERATED[0],*SOURCE[2:5]]:
        run(['node','--check',str(WORK/f)])
    assert b'bulkCampaign' in (WORK/SOURCE[-2]).read_bytes()
    assert b'/bulk/campaign/' in (WORK/GENERATED[0]).read_bytes()
    # Test with the active source's actual helper modules, with no network or production DB.
    iso=STAGE/'isolated'/'backend'; iso.mkdir(parents=True,mode=0o755)
    for name in ['lib','services','models','middleware','config','routes']:
        shutil.copytree(ROOT/'backend'/name,iso/name,symlinks=False,ignore=shutil.ignore_patterns('.env','*.sqlite','*.db','*.sqlite-*','node_modules','*.pem','*.key'))
    for f in SOURCE[-2:]: copy(WORK/f,STAGE/'isolated'/f)
    copy(STAGE/'bulk-campaign.test.js',iso/'tests/bulk-campaign.test.js')
    for p in [STAGE/'isolated',iso,iso/'tests']: p.chmod(0o755)
    for f in [iso/'tests/bulk-campaign.test.js',iso/'routes/bulkCampaign.js',iso/'routes/bulk.js']: f.chmod(0o644)
    (iso/'node_modules').mkdir(mode=0o755)
    (iso/'node_modules').chmod(0o755)
    # The existing runtime image supplies dependencies through its dependency path.
    cmd=['docker','run','--rm','--network','none','--entrypoint','node','-v',str(STAGE/'isolated')+':/app:ro','-v',str(ROOT/'backend/node_modules')+':/app/backend/node_modules:ro','-w','/app/backend',IMAGE,'tests/bulk-campaign.test.js']
    try:
        print(run(cmd),flush=True)
    except subprocess.CalledProcessError as e:
        # Stop, not deploy, if actual source and the mocked regression cannot be validated.
        print(e.output[-1800:],flush=True); raise
    assert versions()==before,'live source changed during preparation'
    after={f:sha(WORK/f) for f in FILES}
    write_json('prepared.json',{'base':before,'after':after,'oldBuild':old,'newBuild':new,'config':config_hashes(),'commit':COMMIT,'gateway':info(GW),'redis':info(REDIS),'mockTests':'passed'})
    print('PREPARED',json.dumps({'oldBuild':old,'newBuild':new,'files':len(FILES),'tests':'passed','gateway':'0880 ready'}),flush=True)

def restart():
    run(['docker','restart','-t','25',BE])
    limit=time.monotonic()+70
    while time.monotonic()<limit:
        try:
            health(); return
        except Exception: time.sleep(1)
    raise RuntimeError('backend did not return healthy')

def install(src,dest):
    assert dest.resolve().is_relative_to(ROOT)
    temp=dest.with_name(dest.name+'.bulk-release-temp')
    assert not temp.exists()
    shutil.copy2(src,temp)
    ref=dest.stat() if dest.exists() else dest.parent.stat()
    os.chmod(temp,(ref.st_mode&0o777) if dest.exists() else 0o644)
    os.chown(temp,ref.st_uid,ref.st_gid)
    os.replace(temp,dest)

def publish():
    p=json.loads((STAGE/'prepared.json').read_text()); assert p['mockTests']=='passed' and p['commit']==COMMIT
    assert not (STAGE/'published.json').exists() and not (STAGE/'rollback.json').exists()
    require_mount(); health(); gateway()
    assert versions()==p['base'] and config_hashes()==p['config'],'live files changed after preparation'
    assert {f:sha(WORK/f) for f in FILES}==p['after'],'staged files changed'
    gw=info(GW); redis=info(REDIS)
    assert gw==p['gateway'] and redis==p['redis'],'transport process changed after preparation'
    bk=STAGE/'source-before'; bk.mkdir(mode=0o700)
    for f in FILES:
        if p['base'][f]: copy(ROOT/f,bk/f)
    db=ROOT/'backend/database.sqlite'
    assert db.is_file(), 'database path mismatch'
    assert shutil.disk_usage(STAGE).free > max(db.stat().st_size*2,512*1024*1024),'insufficient free space to back up database'
    with sqlite3.connect('file:'+str(db)+'?mode=ro',uri=True,timeout=30) as live, sqlite3.connect(STAGE/'before.sqlite') as backup:
        live.backup(backup)
        assert backup.execute('PRAGMA quick_check').fetchone()[0]=='ok','DB backup failed quick_check'
    live.close(); backup.close()
    (STAGE/'before.sqlite').chmod(0o600)
    assert versions()==p['base'] and config_hashes()==p['config'],'source changed during backup'
    gateway(); assert info(GW)==gw and info(REDIS)==redis
    installed=[]
    try:
        for f in FILES:
            assert sha(ROOT/f)==p['base'][f], 'concurrent source update: '+f
            install(WORK/f,ROOT/f); installed.append(f)
        restart()
        assert versions()==p['after'] and config_hashes()==p['config'],'post-deploy files differ'
        assert info(GW)==gw and info(REDIS)==redis,'transport was restarted'
        final_gateway=gateway()
        assert http_json('http://127.0.0.1:3202/crm-build.json')['id']==p['newBuild'],'local manifest mismatch'
        public_verified=False
        for _ in range(5):
            try:
                url='https://kaya.fxguard.io/crm-build.json?bulkRelease='+p['newBuild']+'&check='+str(int(time.time()))
                public_verified=json.loads(run(['curl','-fsS','--max-time','8',url]))['id']==p['newBuild']
                if public_verified: break
            except (OSError,ValueError,KeyError,subprocess.SubprocessError): pass
            time.sleep(2)
        assert public_verified,'public manifest mismatch'
        result={'published':True,'commit':COMMIT,'build':p['newBuild'],'backendHealthy':True,'databaseBackup':True,'gateway':final_gateway,'gatewayRestarted':False,'redisRestarted':False,'configurationPreserved':True,'files':len(installed),'mockTests':'passed'}
        write_json('published.json',result); print('PUBLISHED',json.dumps(result),flush=True)
    except BaseException:
        for f in reversed(installed):
            if p['base'][f] is None: (ROOT/f).unlink(missing_ok=True)
            else: install(bk/f,ROOT/f)
        if installed: restart()
        write_json('rollback.json',{'restored':versions()==p['base'],'configurationPreserved':config_hashes()==p['config'],'gatewayUnchanged':info(GW)==gw,'redisUnchanged':info(REDIS)==redis})
        print('ROLLBACK', (STAGE/'rollback.json').read_text(),flush=True)
        raise

if __name__=='__main__':
    assert ROOT.resolve()==ROOT and ROOT.is_dir() and STAGE.name=='kaya-bulk-campaign-20261226'
    lock=open('/run/lock/kaya-panel-scoped-release.lock','a'); fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    assert sys.argv[1] in ['prepare','publish']
    {'prepare':prepare,'publish':publish}[sys.argv[1]]()
