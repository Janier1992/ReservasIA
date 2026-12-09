#!/usr/bin/env bash
# Aplica en Supabase las migraciones de supabase/migrations/ que todavía no
# están aplicadas (lo usa el workflow "Deploy database migrations").
#
# El historial queda en supabase_migrations.schema_migrations, la misma tabla
# que usa la CLI de Supabase (`supabase db push`), así que ambas formas se
# entienden. Cada migración se aplica en una transacción junto con su registro:
# si falla, no queda a medias ni registrada, y no se sigue con las demás.
#
# Uso: SUPABASE_DB_URL=postgresql://... scripts/deploy-migrations.sh [--apply]
#   sin --apply  solo muestra cuáles faltan
#
# Las migraciones de migrations/ son las de la época de InsForge: ya vienen
# incluidas en la base importada a Supabase y no se vuelven a aplicar.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true

if [ -z "${SUPABASE_DB_URL:-}" ]; then
  echo "Falta SUPABASE_DB_URL." >&2
  exit 1
fi

PSQL=(psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -X -q)

"${PSQL[@]}" -c "set client_min_messages = warning; create schema if not exists supabase_migrations;
  create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);"

applied="$("${PSQL[@]}" -At -c "select version from supabase_migrations.schema_migrations")"

pending=()
for file in "$ROOT"/supabase/migrations/*.sql; do
  [ -e "$file" ] || continue
  base="$(basename "$file")"
  if [[ ! "$base" =~ ^([0-9]+)_([a-z0-9-]+)\.sql$ ]]; then
    echo "Nombre de migración inválido: $base (tiene que ser <número>_<nombre-en-minúsculas>.sql)" >&2
    exit 1
  fi
  version="${BASH_REMATCH[1]}"
  if ! grep -qx "$version" <<<"$applied"; then pending+=("$file"); fi
done

if [ "${#pending[@]}" -eq 0 ]; then
  echo "No hay migraciones pendientes."
  exit 0
fi

if [ "$APPLY" != true ]; then
  echo "Pendientes (no se aplica nada sin 'aplicar'):"
  for file in "${pending[@]}"; do echo "  $(basename "$file")"; done
  exit 0
fi

echo "Aplicando:"
for file in "${pending[@]}"; do
  base="$(basename "$file")"
  [[ "$base" =~ ^([0-9]+)_([a-z0-9-]+)\.sql$ ]]
  # versión y nombre ya validados arriba (solo dígitos, minúsculas y guiones).
  if "${PSQL[@]}" --single-transaction -f "$file" \
    -c "insert into supabase_migrations.schema_migrations (version, name) values ('${BASH_REMATCH[1]}', '${BASH_REMATCH[2]}')"; then
    echo "  ✓ $base"
  else
    echo "  ✗ $base — se detuvo acá: las siguientes no se aplicaron." >&2
    exit 1
  fi
done
