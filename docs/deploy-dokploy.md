# Desplegar ReservasIA en una VPS con Dokploy

Esta guía mueve el **servidor** (hoy en Railway) y el **panel web** (hoy en Vercel) a una VPS con
[Dokploy](https://dokploy.com). La base de datos, el login, el almacenamiento y las Edge Functions
siguen en **Supabase**: no se tocan.

El repositorio es un monorepo con workspaces de npm (`app/` y `server/`). Cada parte tiene su
Dockerfile en `deploy/` y **los dos se construyen desde la raíz del repo**. No se llaman
`Dockerfile` a secas a propósito: así Railway y Vercel, que siguen siendo la producción hasta
el día del cambio, no los detectan ni cambian cómo construyen.

| Parte | Dockerfile | Contexto | Puerto | Healthcheck |
|---|---|---|---|---|
| Servidor (Express) | `deploy/server.Dockerfile` | `.` (raíz) | 3001 | `GET /api/health` |
| Panel (Vite + nginx) | `deploy/app.Dockerfile` | `.` (raíz) | 80 | `GET /` |

> Si Dokploy falla a los 1–2 segundos de empezar el deploy, casi siempre es la configuración de
> build: falta elegir **Dockerfile**, la ruta del Dockerfile o el contexto `.`. Mirá el log del
> deploy (botón **View**): ahí dice exactamente qué no encontró.

## 1. Servidor

1. En el proyecto de Dokploy: **Create Service → Application**. Nombre: `reservasia-server`.
2. **Provider:** GitHub → repositorio `ReservasIA`, rama `main`.
3. **Build Type:** `Dockerfile`.
   - **Docker File:** `deploy/server.Dockerfile`
   - **Docker Context Path:** `.`
   - **Docker Build Stage:** vacío.
4. **Environment:** copiá **todas** las variables del servicio *server* de Railway. Las que
   importan sí o sí:

   | Variable | Nota |
   |---|---|
   | `NODE_ENV` | `production` |
   | `PORT` | `3001` (el Dockerfile ya lo trae; dejalo igual al puerto del dominio) |
   | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Igual que en Railway. |
   | `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` | Igual que en Railway. |
   | `INTEGRATIONS_ENCRYPTION_KEY` | **Exactamente el mismo valor**: si cambia, no se pueden leer las credenciales guardadas de Telegram y YCloud. |
   | `OAUTH_STATE_SECRET` | El mismo que en Railway y en los secretos de las Edge Functions de Supabase. |
   | `APP_URL` | URL del panel nuevo, por ejemplo `https://app.tudominio.com` (CORS y enlaces de los correos). |
   | `API_URL` | URL pública del servidor nuevo, por ejemplo `https://api.tudominio.com`. |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | La URI de redirección cambia con el dominio (ver paso 4). |
   | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Igual que en Railway (si cambian, se pierden las suscripciones a notificaciones). |
   | `BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | Correos. |
   | `ALERT_EMAIL`, `BILLING_EMAIL`, `BILLING_ISSUER_*` | Alertas y comprobantes. |
   | `WOMPI_EVENTS_SECRET` | El de **producción**. |
   | `TELEGRAM_MODE`, `TELEGRAM_WEBHOOK_BASE_URL`, `TELEGRAM_WEBHOOK_SECRET` | Ver la nota de abajo. |
   | `DISABLE_BACKGROUND_WORKERS` | `true` **mientras Railway siga prendido** (ver abajo). |

5. **Domains:** agregá `api.tudominio.com`, puerto **3001**, HTTPS con Let's Encrypt. El DNS (registro
   `A`) tiene que apuntar a la IP de la VPS.
6. **Deploy.** Cuando termine, `https://api.tudominio.com/api/health` tiene que responder `200`.
7. Dejá **una sola réplica**.

> **Railway y Dokploy al mismo tiempo:** con `DISABLE_BACKGROUND_WORKERS=true` el servidor nuevo
> responde pedidos (API y webhooks) pero no corre el lector de Telegram ni las tareas programadas.
> Si los dos leyeran el mismo bot de Telegram en modo *polling*, Telegram le entregaría cada mensaje
> a uno u otro al azar. Cambialo a `false` recién el día del cambio, al apagar Railway.

## 2. Panel web

1. **Create Service → Application**. Nombre: `reservasia-app`. Mismo repositorio y rama.
2. **Build Type:** `Dockerfile`.
   - **Docker File:** `deploy/app.Dockerfile`
   - **Docker Context Path:** `.`
3. **Build Args** (en *Environment*, sección de argumentos de build; quedan dentro del sitio
   compilado, no son secretos):

   | Build arg | Valor |
   |---|---|
   | `VITE_SUPABASE_URL` | Igual que en Vercel. |
   | `VITE_SUPABASE_ANON_KEY` | Igual que en Vercel (es la clave **anónima**, pública). |
   | `VITE_API_URL` | `https://api.tudominio.com` |
   | `VITE_VAPID_PUBLIC_KEY` | Igual que `VAPID_PUBLIC_KEY` del servidor. |
   | `VITE_WOMPI_ENABLED` | `true` |
   | `VITE_SUBSCRIPTION_NEQUI_NUMBER` | Opcional (solo se usa si Wompi está apagado). |

4. **Environment** (variable de entorno, no build arg): `SERVER_UPSTREAM=https://api.tudominio.com`.
   nginx le reenvía al servidor la vuelta de Google Calendar (`/api/integrations/google/callback`).
5. **Domains:** `app.tudominio.com`, puerto **80**, HTTPS con Let's Encrypt.
6. **Deploy** y abrí `https://app.tudominio.com`: tiene que cargar el login.

El nginx del panel replica `app/vercel.json`: todas las rutas van a `index.html`, las mismas
cabeceras de seguridad (CSP incluida) y `sw.js`/`index.html` sin caché para que cada deploy llegue
a todos.

## 3. Despliegue automático

En cada aplicación, **Deployments → Webhook URL**: copiala en GitHub (**Settings → Webhooks**,
evento *push*) o activá **Autodeploy** con la integración de GitHub de Dokploy. Así cada merge a
`main` despliega solo, como hoy en Railway y Vercel.

## 4. El día del cambio

Con el servidor y el panel nuevos funcionando (health en 200 y login cargando):

1. **Servidor nuevo:** `DISABLE_BACKGROUND_WORKERS=false` y redeploy.
2. **Railway:** apagá el servicio *server* (o bajalo a 0 réplicas) **en el mismo momento**.
3. **Wompi** (modo producción) → URL de eventos: `https://api.tudominio.com/api/webhooks/wompi`.
4. **Supabase → Edge Functions → Secrets:** `SERVER_PUBLIC_URL=https://api.tudominio.com` y `APP_URL=https://app.tudominio.com`.
5. **Telegram:** en modo *polling* no hay que hacer nada. En modo *webhook*, cambiá
   `TELEGRAM_WEBHOOK_BASE_URL` al dominio nuevo y reconectá los bots.
6. **YCloud (WhatsApp):** reconectá desde *Integraciones* para que registre el webhook con el
   dominio nuevo (o cambiá la URL en el panel de YCloud).
7. **Google Cloud Console → Credenciales → OAuth:** agregá la URI de redirección nueva
   (`https://app.tudominio.com/api/integrations/google/callback`) y actualizá `GOOGLE_REDIRECT_URI`.
8. Probá: una reserva por el agente, un pago en línea (o el webhook de Wompi en los logs del
   servidor nuevo) y conectar Google Calendar.
9. Recién con todo verificado, apagá el proyecto de Vercel y el de Railway.

## Probar las imágenes en tu máquina

```bash
docker build -f deploy/server.Dockerfile -t reservasia-server .
docker run --rm -p 3001:3001 --env-file server/.env reservasia-server
curl http://localhost:3001/api/health

docker build -f deploy/app.Dockerfile -t reservasia-app \
  --build-arg VITE_SUPABASE_URL=... --build-arg VITE_SUPABASE_ANON_KEY=... --build-arg VITE_API_URL=http://localhost:3001 .
docker run --rm -p 8080:80 -e SERVER_UPSTREAM=http://host.docker.internal:3001 reservasia-app
```
