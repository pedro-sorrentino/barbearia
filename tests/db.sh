#!/usr/bin/env bash
# Sobe um PostgreSQL temporário e aplica stub + schema. Uso: tests/db.sh
set -e
cd "$(dirname "$0")/.."
B=/usr/lib/postgresql/16/bin; D=/tmp/barbpg
RUN() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else bash -c "$*"; fi; }
RUN "$B/pg_ctl -D $D stop -m immediate" >/dev/null 2>&1 || true
rm -rf $D; mkdir -p $D; [ "$(id -u)" = 0 ] && chown postgres $D
RUN "$B/initdb -D $D -U postgres -A trust" >/dev/null
RUN "$B/pg_ctl -D $D -o '-p 5499 -k /tmp' -l /tmp/barbpg.log -w start" >/dev/null
cat tests/stub.sql supabase/schema.sql supabase/002_agendamento_online.sql supabase/003_clientes_e_sem_preferencia.sql | psql -q -v ON_ERROR_STOP=1 -h /tmp -p 5499 -U postgres
echo "schema aplicado"
