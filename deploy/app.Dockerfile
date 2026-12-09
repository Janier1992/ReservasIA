# Panel web (React/Vite) de ReservasIA servido con nginx. Se construye desde
# la raíz del repo: en Dokploy, Build Type "Dockerfile", Docker File
# "deploy/app.Dockerfile" y Docker Context Path ".".
#
# Las VITE_* quedan dentro del sitio al compilar: van como "Build Args" en
# Dokploy (no son secretos: la clave anónima de Supabase es pública).
# SERVER_UPSTREAM (variable de entorno, no build arg) es la URL del servidor,
# para reenviarle la vuelta de Google Calendar (/api/integrations/google/callback).
# Está en deploy/ y no se llama "Dockerfile" a propósito: así Railway y Vercel
# (que siguen siendo la producción) no lo detectan ni cambian su forma de
# construir. Ver docs/deploy-dokploy.md.

FROM node:20-slim AS build
WORKDIR /repo
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_API_URL
ARG VITE_VAPID_PUBLIC_KEY
ARG VITE_SUBSCRIPTION_NEQUI_NUMBER
ARG VITE_WOMPI_ENABLED
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY \
    VITE_API_URL=$VITE_API_URL \
    VITE_VAPID_PUBLIC_KEY=$VITE_VAPID_PUBLIC_KEY \
    VITE_SUBSCRIPTION_NEQUI_NUMBER=$VITE_SUBSCRIPTION_NEQUI_NUMBER \
    VITE_WOMPI_ENABLED=$VITE_WOMPI_ENABLED
COPY package.json package-lock.json ./
COPY app/package.json app/
COPY server/package.json server/
RUN npm ci --workspace app --include-workspace-root
COPY app/ app/
RUN npm run build --workspace app

FROM nginx:1.27-alpine
# La plantilla se completa con SERVER_UPSTREAM al arrancar (envsubst de la imagen oficial).
ENV SERVER_UPSTREAM=http://server:3001
COPY deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /repo/app/dist /usr/share/nginx/html
EXPOSE 80
