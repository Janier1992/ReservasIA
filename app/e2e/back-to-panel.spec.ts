import { expect, test, type Page } from "@playwright/test";
import { BARBERSHOP, mockBackend, RESTAURANT, SUPABASE } from "./fixtures";

/**
 * "Volver al panel" en la página pública: lo ve el equipo del negocio con la
 * sesión abierta, nunca un cliente ni alguien de otro negocio.
 */

const USER = { id: "00000000-0000-4000-8000-0000000000bb", aud: "authenticated", role: "authenticated", email: "duena@test.local" };

/** Deja una sesión de Supabase guardada y simula sus negocios (membresías). */
async function signInAsMemberOf(page: Page, slug: string) {
  await page.addInitScript((user) => {
    const session = {
      access_token: "acceso-e2e",
      refresh_token: "renovar-e2e",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user
    };
    window.localStorage.setItem("sb-supabase-auth-token", JSON.stringify(session));
  }, USER);
  await page.route(`${SUPABASE}/auth/v1/user**`, (route) => route.fulfill({ json: USER }));
  await page.route(`${SUPABASE}/rest/v1/organization_members**`, (route) =>
    route.fulfill({
      json: [{ organization_id: "org-e2e", role: "owner", organizations: { id: "org-e2e", name: "Mi negocio", slug } }]
    })
  );
}

test("el equipo del negocio ve 'Volver al panel' en su página pública", async ({ page }) => {
  await mockBackend(page);
  await signInAsMemberOf(page, BARBERSHOP.slug);
  await page.goto(`/r/${BARBERSHOP.slug}`);

  await expect(page.getByRole("heading", { name: BARBERSHOP.name })).toBeVisible();
  await expect(page.getByRole("link", { name: "Volver al panel" })).toHaveAttribute("href", "/dashboard");
});

test("en la página de pedidos de otro negocio no aparece", async ({ page }) => {
  await mockBackend(page);
  await signInAsMemberOf(page, BARBERSHOP.slug);
  await page.goto(`/r/${RESTAURANT.slug}`);

  await expect(page.getByRole("heading", { name: RESTAURANT.name })).toBeVisible();
  await expect(page.getByRole("link", { name: "Volver al panel" })).toHaveCount(0);
});

test("un cliente sin sesión no lo ve", async ({ page }) => {
  await mockBackend(page);
  await page.goto(`/r/${BARBERSHOP.slug}`);

  await expect(page.getByRole("heading", { name: BARBERSHOP.name })).toBeVisible();
  await expect(page.getByRole("link", { name: "Volver al panel" })).toHaveCount(0);
});
