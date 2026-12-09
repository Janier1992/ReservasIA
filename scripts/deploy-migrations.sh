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

# Sin espacios ni saltos de línea sueltos alrededor del valor pegado.
SUPABASE_DB_URL="$(printf '%s' "${SUPABASE_DB_URL:-}" | tr -d '[:space:]')"
if [ -z "$SUPABASE_DB_URL" ]; then
  echo "Falta SUPABASE_DB_URL." >&2
  exit 1
fi

# Revisa la forma de la cadena sin mostrarla (lleva la contraseña).
if [[ ! "$SUPABASE_DB_URL" =~ ^postgres(ql)?:// ]]; then
  if [[ "$SUPABASE_DB_URL" =~ ^https?:// ]]; then
    echo "SUPABASE_DB_URL tiene la URL del proyecto (https://...), no la cadena de conexión: Connect → Direct → Session pooler (empieza con postgresql://)." >&2
  else
    echo "SUPABASE_DB_URL no empieza con postgresql://: copiala de Connect → Direct → Session pooler, sin comillas." >&2
  fi
  exit 1
fi
db_user="$(sed -E 's#^postgres(ql)?://([^:@/]*).*#\2#' <<<"$SUPABASE_DB_URL")"
db_host="$(sed -E 's#^.*@([^:/?]*).*#\1#' <<<"$SUPABASE_DB_URL")"
if [[ "$SUPABASE_DB_URL" == *"[YOUR-PASSWORD]"* ]]; then
  echo "SUPABASE_DB_URL todavía dice [YOUR-PASSWORD]: reemplazalo (con los corchetes) por la contraseña de la base." >&2
  exit 1
fi
if [[ "$db_host" == *pooler.supabase.com && "$db_user" != postgres.* ]]; then
  echo "SUPABASE_DB_URL usa el pooler ($db_host) con el usuario '$db_user': tiene que ser 'postgres.<ref del proyecto>', como en Connect → Session pooler." >&2
  exit 1
fi
echo "Conectando a $db_host como $db_user."

PSQL=(psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -X -q)

if ! "${PSQL[@]}" -c "set client_min_messages = warning; create schema if not exists supabase_migrations;
  create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);"; then
  echo "No se pudo conectar. Si dice 'password authentication failed': la contraseña no es la de la base (se cambia en" >&2
  echo "Project Settings → Database → Reset database password; mejor solo letras y números, porque símbolos como @ # / ? %" >&2
  echo "rompen la cadena si no van codificados)." >&2
  exit 1
fi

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
