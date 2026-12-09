import { expect, test, type Page } from "@playwright/test";
import { SUPABASE, mockBackend } from "./fixtures";

/**
 * Recuperar la contraseña con Supabase Auth simulado: el código del correo, su
 * reenvío y la página a la que lleva el enlace del correo (/reset-password).
 */

const USER = { id: "00000000-0000-4000-8000-0000000000aa", aud: "authenticated", role: "authenticated", email: "laura@test.local" };
const SESSION = { access_token: "acceso-e2e", refresh_token: "renovar-e2e", token_type: "bearer", expires_in: 3600, user: USER };

/** Simula los endpoints de recuperación de Supabase Auth y devuelve lo que la app les mandó. */
async function mockPasswordReset(page: Page) {
  await mockBackend(page);
  const sent = { resetEmails: [] as unknown[], verified: [] as unknown[], newPasswords: [] as unknown[] };
  await page.route(`${SUPABASE}/auth/v1/recover**`, (route) => {
    sent.resetEmails.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.route(`${SUPABASE}/auth/v1/verify**`, (route) => {
    sent.verified.push(route.request().postDataJSON());
    return route.fulfill({ json: SESSION });
  });
  await page.route(`${SUPABASE}/auth/v1/user**`, (route) => {
    if (route.request().method() === "PUT") sent.newPasswords.push(route.request().postDataJSON());
    return route.fulfill({ json: USER });
  });
  await page.route(`${SUPABASE}/auth/v1/logout**`, (route) => route.fulfill({ status: 204, body: "" }));
  return sent;
}

test("después de pedir el código se puede reenviar, pero no enseguida", async ({ page }) => {
  await page.clock.install();
  const sent = await mockPasswordReset(page);
  await page.goto("/forgot-password");

  await page.getByLabel("Email").fill("laura@test.local");
  await page.getByRole("button", { name: "Enviar código" }).click();
  await expect(page.getByLabel("Código")).toBeVisible();
  await expect(page.getByText(/Revisá también las carpetas de spam/)).toBeVisible();

  const resend = page.getByRole("button", { name: /Reenviar código/ });
  await expect(resend).toBeDisabled();
  await page.clock.runFor(61_000);
  await expect(resend).toBeEnabled();
  await resend.click();

  await expect.poll(() => sent.resetEmails.length).toBe(2);
  expect(sent.resetEmails[1]).toMatchObject({ email: "laura@test.local" });
  await expect(resend).toBeDisabled();
});

test("con el código del correo se guarda la contraseña nueva", async ({ page }) => {
  const sent = await mockPasswordReset(page);
  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill("laura@test.local");
  await page.getByRole("button", { name: "Enviar código" }).click();

  await page.getByLabel("Código").fill("12345678");
  await page.getByLabel("Nueva contraseña").fill("clave-nueva");
  await page.getByRole("button", { name: "Restablecer contraseña" }).click();

  await expect(page).toHaveURL(/\/login$/);
  expect(sent.verified).toEqual([expect.objectContaining({ email: "laura@test.local", token: "12345678", type: "recovery" })]);
  expect(sent.newPasswords).toEqual([expect.objectContaining({ password: "clave-nueva" })]);
});

test("el enlace del correo lleva a elegir la contraseña nueva", async ({ page }) => {
  const sent = await mockPasswordReset(page);
  // Así redirige Supabase después de abrir el enlace: la sesión de recuperación va en el hash.
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  await page.goto(
    `/reset-password#access_token=${SESSION.access_token}&refresh_token=${SESSION.refresh_token}&token_type=bearer&expires_in=3600&expires_at=${expiresAt}&type=recovery`
  );

  await page.getByLabel("Nueva contraseña").fill("clave-nueva");
  await page.getByLabel("Repetí la contraseña").fill("otra-clave");
  await page.getByRole("button", { name: "Guardar contraseña" }).click();
  await expect(page.getByText("Las contraseñas no coinciden.")).toBeVisible();
  expect(sent.newPasswords).toHaveLength(0);

  await page.getByLabel("Repetí la contraseña").fill("clave-nueva");
  await page.getByRole("button", { name: "Guardar contraseña" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(sent.newPasswords).toEqual([expect.objectContaining({ password: "clave-nueva" })]);
});

test("un enlace vencido ofrece pedir otro correo", async ({ page }) => {
  await mockPasswordReset(page);
  await page.goto("/reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
  await expect(page.getByRole("heading", { name: "El enlace no funciona" })).toBeVisible();
  await page.getByRole("link", { name: "Pedir otro correo" }).first().click();
  await expect(page).toHaveURL(/\/forgot-password$/);
});
