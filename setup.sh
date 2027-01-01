#!/usr/bin/env bash
# First-time setup on this computer: settings, database, packages, web build. Safe to run again; it keeps .env and data.
set -euo pipefail
cd "$(dirname "$0")"; . ./node-env.sh
chmod 700 .   # keeps a web server on this machine from serving the source, .env or photos
if [ ! -f api/.env ]; then
  email=${SUPER_EMAIL:-admin@gmail.com}   # only a login name; no mail is sent to it
  rand() { node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"; }
  pass=FaceGate-$(rand | cut -c1-12)
  (umask 077; EMAIL=$email PASS=$pass DBP=$(rand) JWT=$(rand) PHOTO=$(rand) node -e '
    const e=process.env,fs=require("fs");let s=fs.readFileSync("api/.env.example","utf8");
    const set=(k,v)=>{s=s.replace(new RegExp("^"+k+"=.*$","m"),()=>k+"="+v)};
    set("DB_PASSWORD",e.DBP);set("JWT_SECRET",e.JWT);set("PHOTO_KEY",e.PHOTO);set("SUPER_EMAIL",e.EMAIL);set("SUPER_PASSWORD","\""+e.PASS+"\"");fs.writeFileSync("api/.env",s)')
  echo "Created api/.env. Back up PHOTO_KEY: without it the photos cannot be read."
fi
val() { sed -n "s/^$1=//p" api/.env; }
db=$(val DB_NAME); user=$(val DB_USER); pw=$(val DB_PASSWORD)
sql=$(for d in "$db" "${db}_test"; do echo "CREATE DATABASE IF NOT EXISTS \`$d\`;"; done
  for h in localhost 127.0.0.1; do echo "CREATE USER IF NOT EXISTS '$user'@'$h'; ALTER USER '$user'@'$h' IDENTIFIED BY '$pw';"
    for d in "$db" "${db}_test"; do echo "GRANT ALL ON \`$d\`.* TO '$user'@'$h';"; done; done)
echo "Creating the database."
if [ -n "${MYSQL_ADMIN:-}" ]; then $MYSQL_ADMIN <<<"$sql"
else
  echo "Type the password you use to log in to this COMPUTER (not a FaceGate password). Nothing shows while typing."
  sudo mysql <<<"$sql" || {
    echo; echo "That did not work. Trying the MySQL root password instead (the one used in phpMyAdmin)."
    mysql -u root -p <<<"$sql" || { echo; echo "The database was not created. Nothing is broken: run ./setup.sh again when you have one of these two passwords."; exit 1; }
  }
fi
(cd api && npm ci --no-fund --no-audit && npm run -s db)
(cd web && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-fund --no-audit && npm run -s build)
cat <<T

Done. Now run: ./start.sh
Then log in at http://localhost:$(val PORT)
  Email:    $(val SUPER_EMAIL)
  Password: $(val SUPER_PASSWORD | tr -d '"')     (the first password; change it after logging in)
T
