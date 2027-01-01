#!/usr/bin/env bash
# Demo without sudo: its own temporary MySQL, the server, and made-up organisations. Ctrl+C stops everything.
# The data lives in the temporary folder, so a computer restart may erase it. For real use run setup.sh and start.sh.
set -euo pipefail
cd "$(dirname "$0")"; . ./node-env.sh
export DB_PORT=${DEMO_DB_PORT:-3307} PORT=${DEMO_PORT:-4000} DB_HOST=127.0.0.1 HOST=127.0.0.1 DEMO_MODE=1
dir=${DEMO_DIR:-/tmp/facegate-demo-$(id -u)}; export PHOTO_DIR=$dir/photos
[ -f api/.env ] || { echo "api/.env is missing. Run ./setup.sh once; it creates the file even if the database step fails."; exit 1; }
[ -f web/dist/index.html ] || (cd web && npm run -s build)
busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
busy "$PORT" && { echo "FaceGate is already running: http://localhost:$PORT"; exit 0; }
busy "$DB_PORT" && { echo "Port $DB_PORT is used by another program."; exit 1; }
mkdir -p -m 700 "$dir"; [ -O "$dir" ] || { echo "$dir belongs to another user"; exit 1; }
val() { sed -n "s/^$1=//p" api/.env; }; user=$(val DB_USER) pw=$(val DB_PASSWORD) db=$(val DB_NAME)
if [ ! -f "$dir/ready" ]; then
  [ ! -e "$dir/data" ] || { echo "An earlier start did not finish. Delete $dir and try again."; exit 1; }
  echo "Preparing the demo database"
  (umask 077; cat > "$dir/init.sql" <<<"ALTER USER root@localhost IDENTIFIED BY '$(openssl rand -hex 24)'; CREATE DATABASE \`$db\`; CREATE USER '$user'@'localhost' IDENTIFIED BY '$pw'; GRANT ALL ON \`$db\`.* TO '$user'@'localhost'; GRANT SHUTDOWN ON *.* TO '$user'@'localhost';")
  mysqld --no-defaults --initialize-insecure --init-file="$dir/init.sql" --datadir="$dir/data" > "$dir/mysql.log" 2>&1 || { tail -5 "$dir/mysql.log"; exit 1; }
  rm "$dir/init.sql"; touch "$dir/ready"
fi
api=""
stop() { trap - EXIT INT TERM; echo; echo "Stopping"; [ -z "$api" ] || kill "$api" 2>/dev/null || true; MYSQL_PWD=$pw mysqladmin --no-defaults -u"$user" -h127.0.0.1 -P"$DB_PORT" shutdown 2>/dev/null || true; }
trap stop EXIT; trap 'exit 0' INT TERM
setsid mysqld --no-defaults --datadir="$dir/data" --port="$DB_PORT" --bind-address=127.0.0.1 --mysqlx=OFF --socket="$dir/s.sock" --pid-file="$dir/p.pid" >> "$dir/mysql.log" 2>&1 < /dev/null &
for _ in $(seq 60); do busy "$DB_PORT" && break; sleep 0.5; done
busy "$DB_PORT" || { tail -5 "$dir/mysql.log"; exit 1; }
cd api; npm run -s db
setsid node --env-file=.env --import tsx src/server.ts & api=$!
for _ in $(seq 60); do busy "$PORT" && break; sleep 0.25; done
echo "Open http://localhost:$PORT"
node --env-file=.env demo.mjs
