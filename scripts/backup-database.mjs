#!/usr/bin/env node
// Copia de seguridad semanal de la base de Supabase (la usa el workflow
// "Backup database"). Exporta con pg_dump el esquema y los datos de public
// (los negocios) y auth (los usuarios, con sus contraseñas cifradas), cifra
// el resultado (ver backup-crypto.mjs) y lo deja en un archivo .rbk.
// El contenido nunca se imprime: tiene datos personales de los clientes.
//
// Uso: SUPABASE_DB_URL=... BACKUP_PASSPHRASE=... node scripts/backup-database.mjs <salida.rbk>
// pg_dump tiene que ser de la misma versión mayor que la base, o más nueva.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { MIN_PASSPHRASE_LENGTH, encryptBackup } from "./backup-crypto.mjs";

const dbUrl = process.env.SUPABASE_DB_URL ?? "";
const passphrase = process.env.BACKUP_PASSPHRASE ?? "";
const output = process.argv[2];

if (!dbUrl) {
  console.error("Falta SUPABASE_DB_URL.");
  process.exit(1);
}
if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
  console.error(
    `Falta el secreto BACKUP_PASSPHRASE (mínimo ${MIN_PASSPHRASE_LENGTH} caracteres). ` +
      "Sin él la copia no se guarda: el repositorio es público y no puede quedar sin cifrar."
  );
  process.exit(1);
}
if (!output) {
  console.error("Uso: node scripts/backup-database.mjs <salida.rbk>");
  process.exit(1);
}

let sql;
try {
  sql = execFileSync("pg_dump", ["--dbname", dbUrl, "--schema=public", "--schema=auth", "--no-owner", "--no-privileges"], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    // stderr a la consola (errores de conexión o de versión), stdout se queda acá.
    stdio: ["ignore", "pipe", "inherit"]
  });
} catch (err) {
  console.error(`pg_dump falló (código ${err.status ?? "?"}); no se guarda ninguna copia.`);
  process.exit(1);
}

// Una exportación vacía o sin tablas no es una copia: mejor fallar y que se note.
if (!/create table/i.test(sql)) {
  console.error("La exportación no trae ninguna tabla; no se guarda una copia vacía.");
  process.exit(1);
}

const file = encryptBackup(sql, passphrase);
writeFileSync(output, file);
const tableCount = (sql.match(/^CREATE TABLE /gm) ?? []).length;
console.log(`Copia lista: ${output} (${tableCount} tablas, ${(sql.length / 1024).toFixed(0)} KB de SQL, ${(file.length / 1024).toFixed(0)} KB cifrada).`);
