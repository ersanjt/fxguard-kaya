#!/usr/bin/env bash
# FXGuard — scoped app mail deployment; never touches Kaya or its standby.
# @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
set -euo pipefail
ROOT=/var/www/kayaCRM-app
STAGE="$HOME/fxguard-brand-mail-stage"
test -f "$STAGE/release.tar"
test -f "$ROOT/backend/database.sqlite"
test "$(pm2 jlist | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{let p=JSON.parse(s).find(x=>x.name==="crm-backend-app");if(!p)process.exit(1);process.stdout.write(p.pm2_env.pm_cwd)})')" = "$ROOT/backend"
curl -fsS --max-time 5 http://127.0.0.1:3102/health >/dev/null
BACKUP="$HOME/fxguard-brand-mail-backup-$(date -u +%Y%m%dT%H%M%SZ)"
install -d -m 700 "$BACKUP" "$STAGE/unpack"
tar -xf "$STAGE/release.tar" -C "$STAGE/unpack"
FILES=(backend/services/emailService.js backend/services/mailIdentity.js backend/services/platformMail.js backend/services/contactNotificationMail.js backend/services/config/panelSettingsLoader.js backend/services/staffLifecycleNotifier.js backend/routes/tenants.js backend/public/signup.html backend/public/js/signup.js)
for f in "${FILES[@]}"; do
  test -f "$STAGE/unpack/$f"
  if [[ "$f" == *.js ]]; then node --check "$STAGE/unpack/$f"; fi
  if [ -f "$ROOT/$f" ]; then mkdir -p "$BACKUP/$(dirname "$f")"; cp -p "$ROOT/$f" "$BACKUP/$f"; fi
done
python3 - "$ROOT/backend/database.sqlite" "$BACKUP/database.sqlite" <<'PY'
import sqlite3,sys
src=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True)
dst=sqlite3.connect(sys.argv[2]);src.backup(dst)
assert dst.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
dst.close();src.close()
print('APP_DATABASE_BACKUP_INTEGRITY_OK')
PY
rollback() {
  for f in "${FILES[@]}"; do
    if [ -f "$BACKUP/$f" ]; then cp -p "$BACKUP/$f" "$ROOT/$f"; fi
  done
  pm2 restart crm-backend-app --update-env >/dev/null
  echo "ROLLED_BACK_FILES_ONLY $BACKUP"
}
trap 'rollback' ERR
for f in "${FILES[@]}"; do install -m 644 "$STAGE/unpack/$f" "$ROOT/$f"; done
pm2 restart crm-backend-app --update-env >/dev/null
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 3 http://127.0.0.1:3102/health > "$STAGE/health.json"; then
    node -e 'const h=require(process.argv[1]);if(!h.ok && h.status!=="ok")process.exit(1)' "$STAGE/health.json"
    trap - ERR
    printf '%s\n' "$DEPLOY_SHA" > "$ROOT/backend/brand-mail-version.txt"
    echo "APP_BRAND_MAIL_DEPLOYED $DEPLOY_SHA BACKUP $BACKUP"
    exit 0
  fi
  sleep 1
done
false
