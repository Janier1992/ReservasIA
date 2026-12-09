#!/usr/bin/env node
// Publica las Edge Functions de functions/ en Supabase con la CLI oficial (la
// usan el workflow "Deploy Edge Functions" y `npm run supabase:functions:deploy`).
//
// Cada función se empaqueta con esbuild en un solo archivo (function-bundle.mjs)
// y se arma, en un directorio temporal, la estructura que espera la CLI:
//   supabase/functions/<slug>/handler.ts  ← el paquete (export default handler)
//   supabase/functions/<slug>/index.ts    ← Deno.serve(handler)
// Se publican con --no-verify-jwt porque cada función valida el token del
// usuario por su cuenta (y los webhooks públicos no traen JWT).
//
// Uso: SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... node scripts/deploy-functions.mjs [slug ...]
// Sin slugs publica todas.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { functionCode, listFunctions } from "./function-bundle.mjs";

/** Versión fija de la CLI de Supabase (rama v2 estable). */
const SUPABASE_CLI = "supabase@2.122.1";

// Sin espacios ni saltos de línea sueltos: un secreto pegado con un espacio
// de más daba "Not Found" en todas las funciones, sin decir por qué.
const projectRef = (process.env.SUPABASE_PROJECT_REF ?? "").trim();
const accessToken = (process.env.SUPABASE_ACCESS_TOKEN ?? "").trim();
if (!projectRef || !accessToken) {
  console.error("Faltan SUPABASE_ACCESS_TOKEN o SUPABASE_PROJECT_REF.");
  process.exit(1);
}
await checkProjectAccess(projectRef, accessToken);

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const functionsDir = path.join(rootDir, "functions");
const available = listFunctions(functionsDir);
const requested = process.argv.slice(2).filter(Boolean);
const unknown = requested.filter((slug) => !available.includes(slug));
if (unknown.length > 0) {
  console.error(`No existen en functions/: ${unknown.join(", ")}`);
  process.exit(1);
}
const slugs = requested.length > 0 ? requested : available;

const workdir = mkdtempSync(path.join(tmpdir(), "reservasia-functions-"));
let failed = false;
try {
  for (const slug of slugs) {
    const dir = path.join(workdir, "supabase", "functions", slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "handler.ts"), await functionCode(functionsDir, slug));
    writeFileSync(path.join(dir, "index.ts"), 'import handler from "./handler.ts";\n\nDeno.serve(handler);\n');
  }
  for (const slug of slugs) {
    console.log(`\nPublicando ${slug}...`);
    const result = spawnSync(
      "npx",
      ["-y", SUPABASE_CLI, "functions", "deploy", slug, "--project-ref", projectRef, "--no-verify-jwt", "--use-api", "--workdir", workdir],
      { stdio: "inherit", cwd: workdir, env: { ...process.env, SUPABASE_ACCESS_TOKEN: accessToken } }
    );
    if (result.status !== 0) {
      failed = true;
      console.error(`✗ ${slug}`);
    } else {
      console.log(`✓ ${slug}`);
    }
  }
} finally {
  rmSync(workdir, { recursive: true, force: true });
}

process.exit(failed ? 1 : 0);

/**
 * Antes de publicar, confirma que el token ve el proyecto. Si no, explica qué
 * revisar sin mostrar ningún secreto. El ref y el nombre del proyecto no son
 * secretos: el ref va en la URL pública del proyecto que usa el panel.
 */
async function checkProjectAccess(ref, token) {
  const shape = [];
  if (ref.includes("://")) shape.push("incluye 'https://'");
  if (ref.includes("supabase.co")) shape.push("incluye 'supabase.co'");
  if (/[A-Z]/.test(ref)) shape.push("tiene mayúsculas");
  if (/\s/.test(ref)) shape.push("tiene espacios");
  if (!/^[a-z0-9]{20}$/.test(ref)) {
    const detail = shape.length > 0 ? `: ${shape.join(", ")}` : "";
    console.error(
      `SUPABASE_PROJECT_REF no tiene la forma de un id de proyecto (20 letras minúsculas y números; tiene ${ref.length} caracteres${detail}). ` +
        "Es solo lo que va entre 'https://' y '.supabase.co' en la URL del proyecto."
    );
    process.exit(1);
  }

  const headers = { Authorization: `Bearer ${token}` };
  const res = await fetch("https://api.supabase.com/v1/projects", { headers }).catch(() => null);
  if (!res) {
    console.warn("! No se pudo consultar la API de Supabase para revisar el proyecto; se intenta publicar igual.");
    return;
  }
  if (res.status === 401) {
    console.error("SUPABASE_ACCESS_TOKEN no es válido o se revocó: creá otro en supabase.com/dashboard/account/tokens (empieza con 'sbp_').");
    process.exit(1);
  }
  if (!res.ok) {
    console.warn(`! La API de Supabase respondió ${res.status} al listar proyectos; se intenta publicar igual.`);
    return;
  }
  const projects = (await res.json()).map((project) => ({ ref: project.ref ?? project.id, name: project.name }));
  if (projects.some((project) => project.ref === ref)) {
    console.log(`Proyecto: ${projects.find((project) => project.ref === ref).name} (${ref}).`);
    return;
  }
  const visible = projects.length > 0 ? projects.map((project) => `${project.name} (${project.ref})`).join(", ") : "ninguno";
  console.error(
    `El token no tiene acceso a un proyecto con el ref ${ref}. Proyectos que ve este token: ${visible}. ` +
      "Copiá en SUPABASE_PROJECT_REF el ref correcto de esa lista, o creá el token con la cuenta dueña del proyecto."
  );
  process.exit(1);
}
