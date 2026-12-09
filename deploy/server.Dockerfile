# Servidor (Express) de ReservasIA. Se construye desde la raíz del repo
# (monorepo con workspaces de npm): en Dokploy, Build Type "Dockerfile",
# Docker File "deploy/server.Dockerfile" y Docker Context Path ".".
# Está en deploy/ y no se llama "Dockerfile" a propósito: así Railway y Vercel
# (que siguen siendo la producción) no lo detectan ni cambian su forma de
# construir. Ver docs/deploy-dokploy.md.

FROM node:22-slim AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY app/package.json app/
RUN npm ci --workspace server --include-workspace-root --no-audit --no-fund
COPY server/ server/
RUN npm run build --workspace server

FROM node:22-slim
ENV NODE_ENV=production PORT=3001
WORKDIR /repo
# Solo las dependencias de producción del servidor. Se instalan acá (no se
# copian de otra etapa) porque npm deja algunas dentro de server/node_modules.
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY app/package.json app/
RUN npm ci --workspace server --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /repo/server/dist server/dist
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/dist/index.js"]
