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

const projectRef = process.env.SUPABASE_PROJECT_REF ?? "";
if (!projectRef || !process.env.SUPABASE_ACCESS_TOKEN) {
  console.error("Faltan SUPABASE_ACCESS_TOKEN o SUPABASE_PROJECT_REF.");
  process.exit(1);
}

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
      { stdio: "inherit", cwd: workdir }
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
