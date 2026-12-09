# Reservas AI — SaaS multi-tenant de agentes de reservas

Plataforma SaaS multi-tenant para negocios que trabajan con reservas o turnos (restaurantes, barberías,
peluquerías/salones de belleza, spas, consultorios odontológicos y médicos, fisioterapia, veterinarias, talleres
mecánicos, lavaderos de vehículos, academias, gimnasios, estudios, etc.). Cada negocio configura su
propio agente de IA, que atiende a sus clientes por **Telegram** (canal recomendado, gratuito) o **WhatsApp**,
consulta disponibilidad real contra la agenda del negocio y crea, cancela o reprograma reservas — sincronizando
automáticamente con **Google Calendar**, tanto el del negocio como una invitación al propio calendario del cliente.

Es una PWA (Progressive Web App): se puede instalar como app en el celular (Android/iOS) o en escritorio, y toda la
interfaz es responsiva.

---

## Tabla de contenidos

- [Funcionalidades](#funcionalidades)
- [Arquitectura](#arquitectura)
- [Estructura del repositorio](#estructura-del-repositorio)
- [Requisitos](#requisitos)
- [Instalación](#instalación)
- [Configurar Supabase (base de datos + auth)](#configurar-supabase-base-de-datos--auth)
- [Configurar OpenAI (agente de IA)](#configurar-openai-agente-de-ia)
- [Configurar Telegram (canal recomendado, gratis)](#configurar-telegram-canal-recomendado-gratis)
- [Configurar WhatsApp Business (YCloud)](#configurar-whatsapp-business-ycloud)
- [Configurar Google Calendar](#configurar-google-calendar)
- [Pagos en línea con Wompi](#pagos-en-línea-con-wompi)
- [Configurar el envío de correos (Brevo)](#configurar-el-envío-de-correos-brevo)
- [Moneda y localización](#moneda-y-localización)
- [PWA — instalación en celular/escritorio](#pwa--instalación-en-celularescritorio)
- [Notificaciones push](#notificaciones-push)
- [Desarrollo local](#desarrollo-local)
- [Tests](#tests)
- [Build y producción](#build-y-producción)
- [Checklist de arquitectura](#checklist-de-arquitectura)
- [Monitoreo y alertas](#monitoreo-y-alertas)
- [Copias de seguridad](#copias-de-seguridad)
- [Simplificaciones conocidas / próximos pasos](#simplificaciones-conocidas--próximos-pasos)

---

## Funcionalidades

### Onboarding
Wizard de 10 pasos: nombre y tipo de negocio, zona horaria, datos de contacto, horarios de atención, catálogo de
servicios (con precio, moneda y duración), recursos (mesas/personal/consultorios), configuración del agente de IA, y
conexión de canales — todo antes de llegar al dashboard.

**Registro autónomo** (sin pasar por soporte), al crear el negocio (`create_organization_with_owner`):
- **14 días de prueba gratis** (`organizations.trial_ends_at` = `subscription_expires_at`). Un aviso arriba del
  panel muestra los días que quedan y lleva a reportar el pago; al vencer, el negocio se suspende solo y la pantalla
  de bloqueo deja reportar el pago ahí mismo. Pagar extiende desde el fin de la prueba. Una prueba por persona.
- **Recordatorios automáticos por correo** (`server/src/services/subscription/subscriptionReminders.ts`, en la
  misma tarea horaria que suspende): 5 días antes del vencimiento, 1 día antes y al quedar suspendido (hasta 3 días
  después). Cada aviso sale una vez por vencimiento (`claim_subscription_reminder`, tabla `subscription_reminders`);
  al pagar cambia el vencimiento y el ciclo empieza de nuevo. Distingue la prueba gratis de la suscripción paga.
- **Módulos del rubro encendidos**: página pública y reportes para todos; atención en sitio en restaurante,
  barbería, salón de belleza, lavadero y taller (`signup_disabled_modules`). Planes, caja, opiniones y recuperar
  clientes los sigue encendiendo soporte.
- **Slug único** aunque dos negocios se llamen igual ("antojitos", "antojitos-2"...).

### Agente de IA (por negocio, 100% configurable)
- Responde en el idioma y tono configurados (formal / casual / amable), con instrucciones y reglas propias por
  negocio.
- Nunca inventa horarios, precios ni servicios: todo lo que dice sale de datos reales (`consultar_disponibilidad`,
  `consultar_servicios`, `obtener_info_negocio`).
- Revisión automática de cada respuesta antes de enviarla (`responseVerifier.ts`): días que ofrece como abiertos,
  "hoy"/"mañana" y fechas contra su día de la semana, horas dentro del horario (del negocio o del recurso, o devueltas
  por una herramienta) y precios de los servicios. Si algo no cuadra, el modelo corrige una vez; si sigue mal, se
  envía una respuesta segura ("ese detalle te lo confirma el negocio") y llega la alerta `agent_unverified_reply`.
  La vista previa del panel aplica la misma revisión. "Creatividad" del modelo baja (`AGENT_TEMPERATURE` = 0.1).
- Pide confirmación explícita del cliente antes de reservar, cancelar o reprogramar.
- Resuelve `service_id`/`resource_id` reales (nunca los inventa) cuando el negocio tiene catálogo configurado.
- Si el negocio conectó Google Calendar, ofrece pedirle el email al cliente (opcional) para invitarlo al turno en su
  propio calendario, y le recuerda que acepte la invitación por correo.
- Vista previa de conversación desde el dashboard, sin crear reservas reales, para probar tono/instrucciones.

### Canales de mensajería
- **Telegram** (recomendado): cada negocio conecta su propio bot (gratis, vía [@BotFather](https://t.me/BotFather)).
  El compute service lo atiende con *long-polling*, sin necesitar dominio ni URL pública.
- **WhatsApp Business vía YCloud** (socio oficial de Meta, en coexistencia): el agente atiende en el mismo número
  del negocio, que sigue usando la app de WhatsApp Business; si alguien del equipo responde, el agente se pausa
  30 minutos en ese chat. Webhook entrante validado por firma.

### Reservas
- Vista de lista con filtro por estado, creación manual desde el dashboard (con selección de servicio/recurso,
  email opcional del cliente) o automática vía el agente.
- Prevención de doble reserva a nivel de base de datos (no solo en la app).
- Acciones por estado: completar, marcar no-show, cancelar, y eliminar (una vez cancelada/completada) para mantener
  la lista limpia.

### Servicios y recursos
- Alta manual, edición inline (nombre, duración, precio, moneda) y baja.
- **Carga masiva por Excel (.xlsx)**: botón "Carga masiva" en Servicios, con plantilla descargable, vista previa de
  filas válidas/erróneas antes de confirmar, y detección de encabezados sin importar tildes/mayúsculas.
- Sin flechitas de incremento/decremento en los campos numéricos — el usuario tipea el valor directamente.

### Clientes
- Búsqueda por nombre/teléfono, historial de reservas por cliente.
- Nombre, email y notas editables directamente desde el dashboard (el email es el que se usa para invitarlo a
  Google Calendar).
- Eliminar cliente (rol admin/owner).

### Inbox
- Conversaciones por canal con historial de mensajes e info del cliente (reservas recientes), respuesta manual
  desde el dashboard cuando hace falta intervención humana.
- En mobile, la vista de 3 columnas se adapta a navegación por paneles (lista → hilo, con info del cliente en un
  diálogo).

### Integraciones
- Telegram, WhatsApp Business (YCloud) y Google Calendar, cada una conectada/desconectada por organización desde
  `/dashboard/integrations`, con credenciales aisladas por tenant.

### Equipo
- Invitar usuarios por email con rol `admin` o `staff`, cambiar roles, revocar acceso. La organización siempre
  conserva al menos un `owner`.

### Notificaciones push
- El negocio recibe una notificación con sonido en el celular apenas el agente confirma una reserva por
  Telegram/WhatsApp, sin necesidad de tener la app abierta. Se activan desde **Configuración**, por dispositivo.

### Configuración del negocio
- Datos de contacto, moneda (COP por defecto, cualquier otra editable), duración/intervalo de turnos, capacidad,
  anticipación mínima/máxima, política de cancelación, horarios por día.

### Apariencia por rubro
Estilo minimalista: superficies neutras y un solo color de acento por rubro, más su tipografía de títulos, ícono,
encabezado de inicio y nombres de secciones ("Mesas" y "Comensales" en un restaurante, "Pacientes" en un consultorio,
"Bahías de lavado" en un lavadero). Cada rubro del onboarding tiene su tema, en claro y oscuro, con contraste de texto
verificado por tests (`app/src/lib/businessThemes.ts`). "Otro" usa la apariencia base.

### Módulos por negocio (desde soporte)
Desde `/soporte/negocios/:id`, soporte activa o desactiva los módulos opcionales de cada negocio: Inbox, Clientes,
Servicios, Recursos, Agente IA, Integraciones, Equipo, Fichas, Etapas de atención, y Atención en sitio, Reportes,
Página pública de reservas, Planes, Caja, Opiniones y Recuperar clientes (estos siete arrancan apagados). Inicio, Reservas y Configuración son la base y no se pueden apagar. Un módulo apagado desaparece del menú del negocio y su ruta muestra "Módulo no disponible". Se guarda en
`organizations.disabled_modules`; un trigger impide que el propio negocio lo cambie. Apagar "Agente IA" solo oculta
la página de configuración: para pausar el agente está el switch de Agente en el mismo panel.

### Atención en sitio (módulo, apagado por defecto)
Fila de clientes que llegan sin cita (lavaderos, talleres, barberías): se registra la llegada (nombre, teléfono
opcional, servicio y notas como la placa), se pasa a atención eligiendo el recurso, y se finaliza. Al pasar a
atención, `serve_walk_in` crea una reserva real con `book_reservation` (origen `walk_in`), así respeta la
disponibilidad del recurso y queda en el historial, los reportes y la ficha del cliente. Muestra espera promedio y
se refresca sola para que varias personas del equipo atiendan la misma fila.

**Reservas del día y dictado por voz.** La misma pantalla lista las reservas de hoy (de cualquier canal) con "Llegó" y
"No vino": `check_in_reservation` pone a quien llegó en la fila sin crear otra reserva, y al atenderlo/finalizarlo se
usa su reserva original. En restaurantes se registra el número de personas. El botón "Dictar" usa el reconocimiento
de voz del navegador y la Edge Function `voice-intake` (Gemini) para llenar nombre, teléfono, servicio, personas y
notas; si entendió el nombre, registra la llegada sola a los 3 segundos (se puede cancelar o corregir). Requiere el
secreto `GEMINI_API_KEY` de las Edge Functions de Supabase (opcional `GEMINI_MODEL`, por defecto `gemini-2.5-flash`); sin él, el botón avisa
que el dictado no está activado.

**Tablero de tarjetas y modo pantalla.** La fila se ve como un tablero: indicadores grandes (en atención, en espera,
listos, espera promedio), reloj en vivo y tres secciones de tarjetas. "Listos para entregar" reúne lo marcado con la
campana (el cliente recibe el aviso por Telegram o WhatsApp). "En atención" muestra cada atención con la placa (o la
ficha de la reserva) o el ticket en grande, el recurso, el servicio o los productos del pedido, y una barra de tiempo
contra la duración del servicio que se pone roja al pasarse. "En espera" lleva el orden de llegada. "Modo pantalla"
abre el tablero a pantalla completa, sin formularios pero con las acciones de cada tarjeta (atender, campana de
"listo", finalizar, editar), para una pantalla del local desde la que también se opera, y pide que la pantalla no se
apague. Lo atendido hoy queda listado abajo, también en modo pantalla. Con muchas atenciones activas las tarjetas se
achican solas (`boardDensity`: hasta 6 cómodas, hasta 12 compactas, más de 12 densas) para que quepan más por fila.

**Número de ticket.** Cada atención (llegada sin cita, reserva que llegó o pedido por QR) recibe un ticket consecutivo
por negocio que vuelve a #001 cada día en la zona horaria del negocio. Lo asigna el trigger `assign_walk_in_ticket` al
insertar, con un lock por negocio y día; nadie lo puede elegir ni cambiar. Se ve en las tarjetas, en la confirmación
del pedido por QR y en los mensajes de vinculación y de "listo".

### Reportes (módulo, apagado por defecto)
Atenciones completadas, ingresos, ticket promedio, cancelaciones y no-show por período (7/30/90 días), reservas por
día, y desglose por servicio, recurso y canal, con exportación a CSV.

### Página pública de reservas (módulo, apagado por defecto)
Cada negocio tiene una página en `/r/<slug>` para que sus clientes reserven sin chat ni cuenta: eligen servicio, día
y hora libre, y dejan nombre y celular. El inicio del dashboard muestra el enlace, un botón para copiarlo y el código QR
para descargar e imprimir. La API vive en el compute service (`/api/public/...`, `server/src/routes/public.ts`): solo
responde por negocios activos con el módulo encendido (mismo 404 en cualquier otro caso), vuelve a verificar la
disponibilidad al reservar, limita 5 reservas cada 10 minutos por IP y tiene un campo trampa contra bots. Requiere
`VITE_API_URL` en el frontend (URL del compute service) y que `APP_URL` del server sea la URL del frontend (CORS).

**Menú del día (restaurantes).** En Carta y servicios cada producto marca en qué días de la semana se ofrece
(`services.available_days`, 0 = domingo; vacío = todos los días) y hay un filtro "Menú de hoy". La página de pedidos
por QR muestra y acepta solo los productos de hoy en la zona horaria del negocio (`services/publicBooking/menuDays.ts`),
y el registro de pedidos en Atención en sitio ofrece solo el menú de hoy. No cambia la disponibilidad de reservas de
otros rubros.

**Confirmación y recordatorio por chat (todos los rubros).** Si el negocio tiene Telegram o WhatsApp conectado, la
confirmación de la reserva ofrece "Avisame por Telegram / WhatsApp". La reserva recibe un `notify_code`; el botón abre
el chat del negocio con `/start <código>` (Telegram) o `Reserva #<código>` (WhatsApp), y ese mensaje vincula el chat
con la reserva (`reservations.notify_channel` / `notify_identity`, `server/src/services/chatLink/`). El cliente recibe
al instante la confirmación con fecha y hora, y el recordatorio de antes de la cita sale por ese chat en vez de por el
teléfono del formulario. Es el mismo mecanismo de los pedidos por QR. Las pantallas de confirmación (reserva y pedido)
tienen un botón para volver al inicio o a la carta sin recargar, conservando nombre y celular.

**Pedidos por QR (restaurantes con Atención en sitio).** En ese caso la misma página es una carta: el cliente arma un
pedido con uno o varios productos y la cantidad de cada uno (hasta 20 productos distintos y 20 unidades de cada uno),
ve el total y deja su nombre. `POST /api/public/businesses/<slug>/orders` recibe `items: [{ serviceId, quantity }]`
(también acepta el `serviceId` suelto del formato anterior), valida que todos los productos sean del negocio y estén
activos, y guarda en `walk_ins.order_items` una foto de cada producto (nombre, cantidad, precio y moneda) para que un
cambio posterior en la carta no altere el pedido. El pedido entra a la fila de Atención en sitio con su detalle, el aviso
de "listo" por Telegram o WhatsApp lista todos los productos, y "Registrar venta" registra una venta por producto con
un solo medio de pago. `order_items` lo escribe solo el server: el equipo lo ve pero no puede modificarlo.

### Fichas por rubro (módulo `assets`)
Desde la ficha del cliente se registran vehículos (taller, lavadero: placa única por negocio, marca, modelo,
kilometraje), mascotas (veterinaria), preferencias (salón, barbería, spa, restaurante) o estudiantes y miembros
(academia, gimnasio), y cada reserva se puede vincular a una ficha. Los rubros de salud quedan afuera a propósito:
sus notas son datos sensibles (Ley 1581). Catálogo de campos: `app/src/lib/assetTypes.ts`.

### Etapas de atención y tablero (módulo `workflow`)
Taller, lavadero, veterinaria y restaurante tienen su propio flujo (ej. recibido → diagnóstico → cotización enviada →
aprobado → en reparación → listo para entregar) además del estado de la reserva. Reservas muestra un tablero por
etapas y, al llegar a "listo", un botón para avisarle al cliente por su chat. Definición: `app/src/lib/workflows.ts`.

### Planes y paquetes (módulo `plans`, apagado por defecto)
Catálogo de bonos de sesiones ("5 lavados"), membresías con vigencia ("lavado ilimitado mensual") y tarjetas de sellos
("10 cortes = 1 gratis"), opcionalmente limitados a ciertos servicios. Se venden desde la ficha del cliente (lo vendido
es una copia: cambiar el catálogo no altera lo ya vendido). Al completar una reserva, un trigger en la base
(`apply_customer_plans_on_completion`) usa la membresía vigente o descuenta una sesión del bono que vence primero, y
suma un sello a cada tarjeta; una misma reserva nunca descuenta dos veces. Al completar la tarjeta queda "Premio listo"
para canjearlo.

### Caja (módulo `cash`, apagado por defecto)
Registro de lo que realmente entró, con medio de pago (efectivo, Nequi, tarjeta, transferencia, otro): totales del día
por medio para el cierre, cobro rápido de reservas completadas (las cubiertas por un bono o membresía no lo piden) y
cobro al vender un plan. Un cobro no se edita (solo owner/admin lo borran), y con Caja activa Reportes muestra también
"Cobrado en caja".

### Horario por recurso y bloqueos de agenda
- **Horario por recurso** (Recursos → columna Horario, owner/admin): franjas semanales propias de cada recurso (ej. el
  barbero que solo trabaja mañanas). Sin horario propio, el recurso sigue el horario del negocio. El agente y la página
  pública solo ofrecen el recurso dentro de sus franjas.
- **Bloqueos** (Reservas → Bloqueos): vacaciones, almuerzo, festivos o mantenimiento, para un recurso o todo el
  negocio, por horas o días completos. Es una regla dura: el trigger `check_reservation_not_blocked` rechaza
  (`TIME_BLOCKED`) cualquier reserva nueva o movida que pise un bloqueo, venga del canal que venga. Las reservas que ya
  existían no se tocan; al crear el bloqueo el panel avisa cuántas hay. Cualquiera del equipo puede bloquear; borrar,
  solo owner/admin o quien lo creó.

### Opiniones (módulo `surveys`, apagado por defecto)
Encuesta de 1 a 5 estrellas en `/o/<token>` (sin cuenta; token de 64 caracteres, vence a los 60 días). Se pide desde
cada reserva completada ("Pedir opinión": WhatsApp, chat o copiar enlace) y, con el compute service corriendo, se
manda sola 2 a 48 horas después de la atención a clientes de Telegram, o de WhatsApp que escribieron en las últimas 24
horas (fuera de esa ventana Meta rechaza texto libre; esas se piden a mano). Quien califica 4 o 5 recibe la invitación
a dejar la reseña en Google (`business_profiles.review_url`). El cliente responde por las RPC `get_public_survey` /
`submit_public_survey` (habilitadas para anon, una sola respuesta); el negocio no puede escribir calificaciones. La
página Opiniones muestra promedio, tasa de respuesta, distribución y comentarios.

### Recuperar clientes (módulo `reactivation`, apagado por defecto)
Lista (`get_reactivation_candidates`) de clientes cuya última atención completada fue hace más de
`business_profiles.reactivation_days` días (45 por defecto), sin reservas futuras y sin contacto reciente, ordenados
por cantidad de visitas. Cada uno se contacta con un mensaje editable por WhatsApp (enlace wa.me desde el celular del
negocio) o por el chat, y queda registrado en `reactivation_contacts`.

### Datos de salud (consultorios, clínicas, fisioterapia)
El motivo de consulta es un dato sensible (Ley 1581): solo se guarda con **autorización expresa** del paciente
(`customers.health_data_consent_at` / `health_data_consent_source`), y lo hace cumplir el código, no el modelo:
- **Chat:** el primer mensaje del agente pide la autorización; un "sí" claro posterior la registra
  (`resolveHealthDataConsent`). Sin ella, el prompt le prohíbe pedir o anotar el motivo y `crear_reserva` descarta las
  notas aunque el modelo las mande (`notas_no_guardadas`).
- **Página pública:** casilla de autorización; sin marcarla, el motivo no se guarda.
- **Panel:** la ficha del paciente muestra el estado, permite registrar la autorización o retirarla y borrar el motivo
  de todas sus reservas y llegadas; "Nueva reserva" exige marcar la autorización para guardar el motivo.
- Además: corte determinístico ante emergencias (mensaje propio para veterinaria), bloqueo de respuestas con
  medicamentos/dosis y aviso de privacidad una vez por conversación (`safetyGuardrails.ts`). La veterinaria conserva
  solo el aviso: la historia de una mascota no es un dato personal sensible.

### Multi-tenant y seguridad
- Aislamiento estricto por organización con Row Level Security de PostgreSQL, no con filtros en el código de la
  aplicación.

---

## Arquitectura

```text
User → Organization → Business Profile → Agent → Channels → Customers → Conversations → Messages → Reservations → Integrations
```

Backend: **[Supabase](https://supabase.com)** (PostgreSQL + Auth + Storage + Realtime + Edge Functions, con
`@supabase/supabase-js`). Hasta diciembre de 2026 fue InsForge; la base se importó tal cual (mismos usuarios,
contraseñas e ids).

- **Multi-tenant desde el modelo de datos**: todo dato relevante cuelga de `organization_id`, y el aislamiento se
  garantiza con **Row Level Security** de PostgreSQL.
- **Prevención de doble reserva** a nivel de base de datos con un `EXCLUDE` constraint (`btree_gist`) sobre
  `(organization_id, resource_id, tstzrange(start_at, end_at))`, más locks de asesoría (`pg_advisory_xact_lock`)
  para el caso de capacidad total sin recursos individuales.
- **Agente genérico**: el prompt se arma en runtime a partir de `business_profiles`, `services`, `resources`,
  `business_hour_periods`, `agents`, `agent_rules` y el estado de la integración de Google Calendar. El motor de
  reservas es el mismo para todos los rubros; lo único específico por rubro es una guía opcional para el agente
  (`server/src/services/agent/businessTypes.ts`: qué datos anotar y límites de seguridad, como no dar diagnósticos)
  y las plantillas de servicios del onboarding (`app/src/lib/businessTypes.ts`).

### Por qué hay tres lugares donde vive "backend"

| Dónde | Qué vive ahí | Por qué |
|---|---|---|
| **Postgres** | Tablas, RLS, triggers, RPCs (`book_reservation`, `create_organization_with_owner`, `accept_organization_invite`, etc.) | El frontend lee y llama estas RPCs directamente con `supabase.from()` / `supabase.rpc()`, con el token del usuario: RLS decide qué ve cada uno. |
| **`functions/` (Edge Functions de Supabase, Deno)** | Las 17 de `functions/`: conectar/desconectar canales (`telegram-*`, `ycloud-*`) y Google, `agent-preview`, `conversations-reply`, `voice-intake`, recibos y pagos de suscripción, correo de invitación al equipo | Lógica privilegiada que el **frontend** dispara con `supabase.functions.invoke()`: valida el token del usuario y usa la clave service_role para lo que RLS no deja (por ejemplo `integrations.credentials`, bloqueada por columna para `authenticated`). |
| **`server/` (compute service, Node/Express persistente)** | Webhooks de WhatsApp (YCloud), callback de Google OAuth, el long-polling de cada bot de Telegram conectado, el loop de tool-calling del agente | YCloud y Google llaman directo (no el frontend); Telegram no llama a nadie (long-polling saliente), pero igual necesita un proceso persistente corriendo. El agente necesita poder seguir procesando en background — algo que una función serverless de vida corta no garantiza. |

**Importante para el despliegue**: por esto mismo, `app/` (el frontend) sí se puede desplegar en una plataforma
serverless/estática como Vercel, pero `server/` (el compute service) necesita un host que mantenga un proceso Node
siempre encendido (Railway, Render, Fly.io, un VPS) — Vercel no sirve para esa parte porque el poller de Telegram
necesita estar escuchando todo el tiempo, no solo responder a requests puntuales.

### Stack

- **Frontend** (`app/`): React 18 + TypeScript + Vite + Tailwind CSS + TanStack Query + React Hook Form + Zod +
  Radix UI + `vite-plugin-pwa`.
- **Compute service** (`server/`): Node + Express + TypeScript, OpenAI SDK (tool-calling), `googleapis`; WhatsApp por la API de YCloud.
- **Edge Functions** (`functions/`): Deno, desplegadas en Supabase.
- **Base de datos**: PostgreSQL de Supabase, con RLS, triggers y RPCs (historia en `migrations/`, cambios nuevos en `supabase/migrations/`).

---

## Estructura del repositorio

```text
crm-clients-wpp/
├── app/                          # Frontend: React + Vite + TS + Tailwind
│   ├── public/icons/             # Íconos de la PWA (manifest + apple-touch-icon)
│   ├── scripts/
│   │   └── generate-icons.mjs    # Genera los PNG de los íconos sin dependencias nativas
│   ├── vite.config.ts            # Config de vite-plugin-pwa (manifest, service worker)
│   └── src/
│       ├── pages/
│       │   ├── auth/             # Login, registro, recuperar contraseña
│       │   ├── onboarding/       # Wizard de 10 pasos + steps/
│       │   └── dashboard/        # Inicio, Inbox, Reservas, Clientes, Servicios, Recursos,
│       │                         # Agente, Integraciones, Equipo, Configuración
│       ├── components/
│       │   ├── ui/               # Primitivas (button, input, select, dialog, ...)
│       │   ├── layout/            # DashboardLayout (sidebar/drawer responsivo)
│       │   └── AcceptInvites.tsx, RequireAuth.tsx, RequireOrganization.tsx
│       ├── hooks/                # useAuth, useOrganization, usePendingInvites
│       └── lib/                  # supabaseClient, functionsClient, queryClient, currency
├── server/                       # Compute service: Node + Express + TS
│   ├── src/
│   │   ├── routes/               # webhooks (YCloud, Telegram), integrations (Google callback), public, health
│   │   ├── services/
│   │   │   ├── agent/            # promptBuilder, tools, toolExecutors, agentRuntime, coreRules
│   │   │   ├── availability/     # motor de disponibilidad (horarios, recursos, capacidad)
│   │   │   ├── reservations/     # createReservation/cancel/reschedule (vía RPCs + Google sync)
│   │   │   ├── customers/        # findOrCreateCustomerByPhone, updateCustomer
│   │   │   ├── conversations/    # handleInboundMessage: lógica compartida entre canales
│   │   │   ├── google/           # OAuth callback + Google Calendar (crear/actualizar/borrar eventos)
│   │   │   ├── ycloud/           # WhatsApp Business (coexistencia)
│   │   │   ├── whatsapp/         # envío de WhatsApp (YCloud)
│   │   │   └── telegram/         # long-polling multi-tenant (telegramPollingManager)
│   │   ├── middleware/           # rateLimit, errorHandler
│   │   ├── config/env.ts         # Validación de variables de entorno
│   │   └── lib/                  # backend (cliente service_role de Supabase), openai, logger
│   └── tests/                    # vitest: servicios del server y permisos de las Edge Functions (tests/functions)
├── functions/                    # Edge Functions (Deno), invocadas por el frontend vía supabase.functions.invoke()
├── migrations/                   # Historia del esquema en la época de InsForge (ya incluida en la base de Supabase)
├── supabase/migrations/          # Cambios nuevos del esquema en Supabase (scripts/deploy-migrations.sh)
├── db-tests/                     # Test de aislamiento multi-tenant (SQL plano, correr con psql)
├── scripts/
│   ├── deploy-functions.mjs      # Publica las Edge Functions en Supabase (todas o las indicadas)
│   ├── deploy-migrations.sh      # Aplica las migraciones pendientes de supabase/migrations/
│   ├── function-bundle.mjs       # Empaqueta en un archivo las funciones que importan código del repo
│   └── changed-functions.mjs     # Qué funciones publicar según los archivos que cambiaron en un push
└── .env.example
```

---

## Requisitos

- Node.js 22 y npm ≥ 10 (la librería de Supabase necesita el WebSocket nativo de Node 22)
- Un proyecto de [Supabase](https://supabase.com)
- Una API key de [OpenAI](https://platform.openai.com) (o cualquier endpoint compatible, ej. OpenRouter, para desarrollo)
- Un bot de Telegram gratis vía [@BotFather](https://t.me/BotFather) (canal recomendado)
- Opcional: una cuenta de [YCloud](https://www.ycloud.com) con el número de WhatsApp Business del negocio
- Opcional: un proyecto de [Google Cloud](https://console.cloud.google.com) con la API de Calendar habilitada

## Instalación

```bash
npm install
cp .env.example .env
```

---

## Configurar Supabase (base de datos + auth)

La base de producción se importó desde InsForge (esquema, datos y usuarios con sus contraseñas). Los cambios nuevos
del esquema van en `supabase/migrations/` y se aplican con:

```bash
SUPABASE_DB_URL='postgresql://...' scripts/deploy-migrations.sh           # muestra las pendientes
SUPABASE_DB_URL='postgresql://...' scripts/deploy-migrations.sh --apply   # las aplica
```

o sin terminal con el workflow **Deploy database migrations** (secreto `SUPABASE_DB_URL`: la cadena *Session pooler*
de **Connect** en el dashboard; la conexión directa es solo IPv6 y los runners de GitHub no la alcanzan). El historial
queda en `supabase_migrations.schema_migrations`, la misma tabla que usa `supabase db push`.

Completá en `.env` (Project Settings → API):
- `VITE_SUPABASE_URL` / `SUPABASE_URL`: la URL del proyecto.
- `VITE_SUPABASE_ANON_KEY`: la clave `anon` (pública).
- `SUPABASE_SERVICE_ROLE_KEY`: la clave `service_role` (solo en el servidor, nunca en el frontend).

En **Authentication** del dashboard:
- **URL Configuration**: *Site URL* = la URL del panel, y en *Redirect URLs* `https://<tu-dominio>/**`.
- **Email Templates**: las plantillas *Confirm signup*, *Magic Link* y *Reset Password* tienen que incluir el código
  `{{ .Token }}`: el panel pide escribir el código (registro, ingreso sin contraseña y recuperación).
- **Providers → Google**, si se ofrece "Continuar con Google" (el botón aparece solo si está habilitado).
- Para más de unos pocos correos por hora, configurá un SMTP propio (por ejemplo el de Brevo) en **SMTP Settings**:
  el envío incluido de Supabase es solo para pruebas.

### Ubicación del negocio

En **Configuración → Ubicación** el negocio carga su dirección, indicaciones para llegar (piso, local, punto de
referencia) y, opcionalmente, el enlace de Google Maps que copia desde **Compartir** (solo `https://`). Sin enlace se
usa una búsqueda de Google Maps con la dirección (`server/src/utils/location.ts`). El agente comparte la dirección y
el enlace cuando el cliente pregunta cómo llegar y al confirmar una reserva; la página de reservas muestra "Cómo
llegar" y el correo de confirmación, "Ver ubicación en el mapa". Las indicaciones y el enlace necesitan la migración
`20261029090000_business-location.sql`; antes de aplicarla, Configuración solo muestra la dirección.

### Recuperar contraseña

En `/forgot-password` la persona recibe un código por correo y lo escribe en la misma pantalla junto con la
contraseña nueva. Si la plantilla también trae el enlace, este lleva a `/reset-password`, donde elige la contraseña
con la sesión de recuperación que deja Supabase. El correo lo manda Supabase Auth: si no llega, revisá **Authentication
→ Logs** y el SMTP configurado. Se puede reenviar cada 60 segundos.

### Datos demo

`migrations/20260830121700_seed-demo-data.sql` crea 3 organizaciones demo completas (restaurante, barbería, salón
de belleza) — horarios, servicios, recursos, en pesos colombianos — sin owner asignado. Para explorarlas: registrate
normalmente (`/register`) y llamá la RPC `claim_demo_organization('<id-de-la-org>')` (los 3 IDs están en el propio
archivo de seed) para convertirte en owner de una de ellas.

### Desplegar las Edge Functions

```bash
SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... node scripts/deploy-functions.mjs [slug ...]
```

Sin slugs publica todas. Cada función se empaqueta en un solo archivo con esbuild (`scripts/function-bundle.mjs`,
incluye `functions/_shared/` y, en `agent-preview`, las instrucciones del agente de `server/src`) y se publica con la
CLI de Supabase (`--no-verify-jwt`: cada función valida el token del usuario por su cuenta). `functions/_shared/` es
código compartido, no una función. `SUPABASE_ACCESS_TOKEN` es un token personal (Account → Access Tokens) y
`SUPABASE_PROJECT_REF` el id del proyecto (el de su URL).

Sin terminal: el workflow de GitHub Actions **Deploy Edge Functions** publica en cada push a `main` solo las
funciones afectadas por lo que cambió en todo el push (aunque traiga varios commits): `scripts/changed-functions.mjs`
mira de qué archivos depende cada función (su propio `.ts`, `functions/_shared/` o código del server que importa).
También se puede correr a mano (Actions → Deploy Edge Functions → Run workflow, con los nombres separados
por espacio o vacío para todas). Usa los secretos del repositorio `SUPABASE_ACCESS_TOKEN` y `SUPABASE_PROJECT_REF`.

Supabase les da solas `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`. El resto va en **Edge
Functions → Secrets**: `OPENAI_API_KEY`, `OPENAI_MODEL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`GOOGLE_REDIRECT_URI`, `OAUTH_STATE_SECRET` e `INTEGRATIONS_ENCRYPTION_KEY` (estos dos últimos con el mismo valor que
en el compute service), `APP_URL`, `SERVER_PUBLIC_URL`, `BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME`,
`GEMINI_API_KEY` y los de Wompi.

---

## Configurar OpenAI (agente de IA)

1. Generá una API key en [platform.openai.com](https://platform.openai.com/api-keys).
2. Completá `OPENAI_API_KEY` en `.env` **y** como secreto de las Edge Functions (lo usan tanto `server/` como `agent-preview`).
3. `OPENAI_MODEL` controla el modelo usado por el agente desde un único lugar.
4. `OPENAI_BASE_URL` es opcional: permite apuntar a un endpoint compatible (ej. OpenRouter) para desarrollo sin
   costo de OpenAI directo.

---

## Configurar Telegram (canal recomendado, gratis)

A diferencia de WhatsApp, Telegram no cobra por mensaje ni requiere aprobación de negocio. El compute service lo
atiende de dos formas (`TELEGRAM_MODE`):

- **`polling`** (por defecto): long-polling (`telegramPollingManager.ts`). No necesita URL pública, pero **solo
  puede correr una instancia** del server (dos instancias leyendo el mismo bot = 409 y mensajes duplicados).
- **`webhook`** (para escalar): Telegram le envía cada mensaje a `POST /api/webhooks/telegram/:organizationId`
  (`telegramWebhookManager.ts`), con un secreto por negocio derivado de `TELEGRAM_WEBHOOK_SECRET`. Permite varias
  instancias. Requiere `TELEGRAM_WEBHOOK_BASE_URL` (URL pública HTTPS del server, ej.
  `https://reservas-server.up.railway.app`) y `TELEGRAM_WEBHOOK_SECRET` (16+ caracteres al azar). Una tarea
  programada registra el webhook de cada bot conectado (máx. 1 minuto después de conectarlo). Volver a `polling`
  es seguro: cada poller quita el webhook del bot sin perder mensajes pendientes.

1. Hablá con [@BotFather](https://t.me/BotFather), mandale `/newbot`, seguí las instrucciones y copiá el token
   (formato `123456789:AA...`).
2. Desde `/dashboard/integrations`, pegá ese token en la tarjeta "Telegram" y conectá — esto valida el token contra
   la API de Telegram y lo guarda en `integrations.credentials`.
3. Con el compute service corriendo, el bot conectado se empieza a atender solo: en `polling`, en el próximo
   refresh (máx. 30s); en `webhook`, cuando la tarea de sincronización le registra el webhook (máx. 1 minuto).
4. "Desconectar" deja de atender ese bot (en `webhook`, los mensajes que sigan llegando se ignoran).

---

## Configurar WhatsApp Business (YCloud)

Cada negocio conecta su propio número de WhatsApp Business en **coexistencia**: sigue usando la app en el
celular y el agente atiende por la API oficial de Meta, a través de YCloud. El paso a paso para el negocio está en
la sección 23 del manual de usuario (`docs/manual/Manual-de-usuario-ReservasIA-v5.pdf`).

1. El negocio crea su cuenta en [ycloud.com](https://www.ycloud.com), conecta ahí su número eligiendo la opción de
   seguir usando la app (coexistencia) y copia su API key (Desarrolladores → API Keys).
2. En `/dashboard/integrations` → **WhatsApp Business (YCloud)** pega la API key. La Edge Function
   `ycloud-connect` valida la clave, toma el número y registra en YCloud el webhook
   `https://<compute-service>/api/webhooks/ycloud/<organization_id>` con su propio secreto.
3. El compute service verifica la firma `YCloud-Signature` de cada evento (HMAC-SHA256, 5 minutos de tolerancia),
   responde al cliente con el agente y pausa al agente 30 minutos cuando el negocio escribe desde la app.
4. La dirección pública del compute service sale de `SERVER_PUBLIC_URL` (secreto de las Edge Functions en Supabase)
   o, si no está, de `VITE_API_URL` del frontend.
5. **Recordatorios**: Meta solo deja escribirle primero al cliente con una plantilla aprobada. La primera vez que
   hay un recordatorio por mandar, el compute service crea en la cuenta de YCloud del negocio la plantilla de
   utilidad `reservasia_recordatorio_reserva` (español) y espera a que Meta la apruebe (suele tardar de minutos a
   unas horas); mientras tanto el recordatorio se salta y se reintenta cada 10 minutos. El estado queda en
   `integrations.metadata.reminder_template` y en los logs (`ycloud_reminder_template_*`). Meta cobra cada
   plantilla enviada según su tarifa para el país. Por Telegram el recordatorio sale como mensaje normal, gratis.

---

## Configurar Google Calendar

Sólo el **negocio** pasa por el consentimiento de Google (una vez). El **cliente** que reserva nunca necesita su
propia cuenta de Google: si da su email al agente, se lo agrega como invitado al evento y Google le manda la
invitación por correo — si acepta, le queda guardado en su propio calendario.

1. Creá un proyecto en [Google Cloud Console](https://console.cloud.google.com) y habilitá la **Google Calendar API**.
2. Configurá la pantalla de consentimiento OAuth (tipo **Externo**), agregando los scopes
   `.../auth/calendar.events` y `.../auth/userinfo.email`, y tu email como usuario de prueba (modo "Testing").
3. Creá credenciales **OAuth 2.0 Client ID** de tipo "Aplicación web".
4. Agregá como **URI de redirección autorizado** la dirección del callback:
   ```text
   http://localhost:3011/api/integrations/google/callback                    # desarrollo (directo al compute service)
   https://reservas-ia-app.vercel.app/api/integrations/google/callback       # producción
   ```
   En producción Google vuelve por el **dominio del frontend**, no por el de Railway: `app/vercel.json` reenvía
   esa ruta al compute service. Así, para la verificación de la app en Google, hay un solo dominio que demostrar
   como propio (`reservas-ia-app.vercel.app`, verificado en Search Console con la misma cuenta dueña del proyecto
   de Google Cloud) y en **Branding → Authorized domains** alcanza con ese. Si cambia el dominio del compute
   service, hay que actualizar el destino del reenvío en `app/vercel.json`.
5. Completá `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `GOOGLE_REDIRECT_URI` en `.env` **y** como secretos de
   las Edge Functions de Supabase.
6. Desde `/dashboard/integrations`, cada organización conecta su **propia** cuenta de Google (tokens guardados por
   `organization_id`, nunca en una fila global).

---

## Pagos en línea con Wompi

La suscripción se puede pagar en línea con **Wompi** (Bancolombia): Nequi, PSE, tarjetas y Botón Bancolombia. El pago
manual por Nequi con comprobante sigue disponible como respaldo.

```
Panel (Suscripción)                Edge Function wompi-checkout           Wompi
  "Pagar en línea" ── option_id ──▶  precio vigente (pricing.ts) + IVA
                                     fila 'pending' + referencia única
                                     firma de integridad (SHA-256)  ──▶  checkout.wompi.co
                                                                          el negocio paga
Compute service (Railway)  ◀── POST /api/webhooks/wompi (evento firmado) ──┘
  valida la firma con WOMPI_EVENTS_SECRET
  apply_online_subscription_payment(): confirma una sola vez, valida el monto,
  reactiva el negocio y suma 1 o 12 meses → comprobante al negocio y aviso a BILLING_EMAIL
```

- **El navegador nunca decide el monto:** solo manda la opción (`monthly`, `annual`, `management_monthly`…). La función
  la busca en `app/src/lib/pricing.ts` (empaquetada con ella) y suma el IVA. Cambiar un precio ahí vuelve a publicar la
  función (`deploy-functions.yml` observa ese archivo).
- **Idempotente:** Wompi reintenta los avisos; la función de la base bloquea la fila y aplica cada referencia una vez.
  Si el monto cobrado no coincide con el firmado, no se activa nada y llega una alerta (`wompi_payment`).
- **Permisos:** las filas de Wompi solo las crea la Edge Function con la clave admin; el negocio solo puede reportar pagos
  manuales pendientes, y soporte no puede confirmar a mano un pago en línea (`db-tests/wompi-payments.sql`).
- **Abandonos:** si el negocio cierra el checkout sin pagar, la fila queda `pending` sin efecto. A las 24 h deja de
  mostrarse en el historial del negocio y soporte la ve como "Sin completar" (`app/src/lib/onlinePayments.ts`); si
  Wompi avisa tarde, el webhook igual la aplica.
- **Pagos de pruebas:** en Sandbox Wompi aprueba cualquier tarjeta de prueba. Un aviso con `environment: "test"` no
  activa la suscripción (log `wompi_test_event_ignored`) salvo con `WOMPI_ACCEPT_TEST_EVENTS=true` en Railway, que
  se prende solo mientras se prueba y se apaga después.

### Configuración (una vez)

1. Crear la cuenta de comercio en [comercios.wompi.co](https://comercios.wompi.co) con los datos de la S.A.S. Empezar en
   **modo de pruebas** (llaves `pub_test_…`).
2. En Wompi → **Desarrolladores**:
   - **Llave pública** y **secreto de integridad** → secretos de las **Edge Functions de Supabase**: `WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET`
     y `APP_URL` (`https://reservas-ia-app.vercel.app`, para volver al panel después de pagar).
   - **Secreto de eventos** → variable de **Railway**: `WOMPI_EVENTS_SECRET`.
   - **Correo de facturación** → variable de **Railway**: `BILLING_EMAIL` (si falta se usa `ALERT_EMAIL`).
   - **URL de eventos**: `https://<server de Railway>/api/webhooks/wompi`.
3. En **Vercel**: `VITE_WOMPI_ENABLED=true` y volver a desplegar.
4. Probar con las tarjetas y el Nequi de prueba de Wompi, con `WOMPI_ACCEPT_TEST_EVENTS=true` en Railway mientras
   dure la prueba; revisar en Railway `wompi_event_applied` con `outcome: "confirmed"`. Después cambiar a las llaves
   de producción (`pub_prod_…`) en los mismos lugares, configurar la URL de eventos de producción y quitar
   `WOMPI_ACCEPT_TEST_EVENTS`.

**Correos al confirmarse un pago** (`server/src/services/payments/paymentReceipt.ts`, por Brevo):

- Formato tipo factura (como Siigo o Alegra): logo (`APP_URL/icons/icon-192.png`), emisor (`BILLING_ISSUER_NAME`,
  `_NIT`, `_ADDRESS`, `_PHONE` en Railway), **número consecutivo** `RIA-01`, `RIA-02`… (lo asigna
  `apply_online_subscription_payment` al confirmar: `receipt_number`, migración `20261202090000`), datos del cliente,
  ítem con IVA, totales, valor en letras e información del pago. Dice "Comprobante de pago": no tiene CUFE ni
  validación de la DIAN.
- Al negocio (correo del perfil del negocio, o el que usó en Wompi): **comprobante de pago** con concepto, fecha,
  medio de pago, referencia, transacción, subtotal, IVA (19 %), total y nuevo vencimiento. Si responde, la respuesta
  llega a `BILLING_EMAIL`.
- A `BILLING_EMAIL`: aviso de **pago recibido** con los mismos datos y el correo del negocio, para registrar el
  ingreso y emitir la factura electrónica.
- No es la factura electrónica de la DIAN: esa la emite el software de facturación de Synflow.

Fase siguiente (no incluida): cobro automático mensual guardando la tarjeta o el Nequi del negocio (fuentes de pago
de Wompi) y reintentos si el cobro falla.

## Configurar el envío de correos (Brevo)

Las confirmaciones de reserva (crear, reprogramar, cancelar), las alertas a `ALERT_EMAIL` y los avisos de pago de
suscripción y las invitaciones al equipo salen por **Brevo** (`server/src/lib/mailer.ts` y
`functions/_shared/mailer.ts`). Sin Brevo no se envía ningún correo de la app (Supabase solo manda los de Auth:
códigos de registro, ingreso y recuperación). Se usa la API web (HTTPS) y no SMTP porque Railway bloquea SMTP en sus planes básicos.

1. Crear la cuenta gratis en [brevo.com](https://www.brevo.com) (300 correos por día).
2. **Senders, Domains & Dedicated IPs → Senders → Add a sender**: el correo que verá el cliente como remitente
   (por ejemplo, un Gmail del proyecto). Brevo manda un código a ese correo para verificarlo.
3. **SMTP & API → API Keys → Generate a new API key**.
4. En **Railway** (server): `BREVO_API_KEY`, `MAIL_FROM_EMAIL` (el remitente verificado) y, opcional,
   `MAIL_FROM_NAME`.
5. En **Supabase → Edge Functions → Secrets**, las mismas tres, para las funciones de pagos e invitaciones.

Cada envío deja en el log `reservation_email_sent` o `reservation_email_failed` con el proveedor y el motivo
(sin el correo del cliente). Con un Gmail como remitente, algunos correos pueden caer en spam; con dominio propio
(SPF y DKIM configurados en Brevo) llegan mejor.

## Moneda y localización

La plataforma nació pensada para Colombia: el default de moneda de negocios y servicios nuevos es **COP** (peso
colombiano). No está hardcodeado — cada negocio puede cambiar su moneda desde **Configuración**, y cada servicio
tiene su propio selector de moneda al crearlo o editarlo (`app/src/lib/currency.ts`), así que la plataforma sigue
sirviendo para otros países sin cambios de esquema.

---

## PWA — instalación en celular/escritorio

La app es instalable como Progressive Web App:

- **Manifest** (`vite-plugin-pwa`, configurado en `app/vite.config.ts`): nombre, ícono, `theme_color` de marca,
  `display: "standalone"` (se abre sin barra de navegador).
- **Íconos**: generados con `app/scripts/generate-icons.mjs` (sin dependencias nativas de imágenes) — 192px, 512px,
  512px "maskable" (Android) y `apple-touch-icon` (iOS). Para regenerarlos tras cambiar el color de marca:
  ```bash
  node app/scripts/generate-icons.mjs
  ```
- **Service worker propio** (`app/src/sw.ts`, modo `injectManifest` de `vite-plugin-pwa`): precachea el shell de la
  app (HTML/JS/CSS/íconos) para que abra instantáneo, y además escucha los eventos `push`/`notificationclick` (ver
  [Notificaciones push](#notificaciones-push)). Los datos del negocio (reservas, conversaciones) siempre se piden
  en vivo a Supabase, nunca se sirven desde caché.
- **Actualizaciones**: cuando se publica una versión nueva, el usuario ve un aviso ("Hay una nueva versión
  disponible") con un botón para actualizar al toque.
- **Botón "Instalar app"** propio (visible en la pantalla de login, `app/src/components/InstallAppButton.tsx`): en
  Android/Chrome dispara la instalación de un clic usando el evento `beforeinstallprompt`, capturado globalmente en
  `app/src/hooks/useInstallPrompt.tsx` (un React Context montado una única vez en `App.tsx`, para que el evento —
  que el navegador dispara sólo una vez por sesión — no se pierda si llega mientras el usuario está en otra
  pantalla). Si el navegador no ofrece ese evento (o en iOS, que no lo tiene), el botón muestra instrucciones
  manuales según la plataforma detectada.
- El service worker **no se activa en modo desarrollo** (`npm run dev`), es el comportamiento esperado. Para
  probar la instalación real:
  ```bash
  cd app
  npm run build
  npm run preview
  ```
  y abrí la URL que imprime desde el navegador del celular (misma red) o desde Chrome/Edge en desktop.

Todo el dashboard es responsivo: el menú lateral se convierte en un drawer con botón de hamburguesa en mobile (con
altura fija al viewport para que esa barra nunca se desplace al scrollear el contenido), y el Inbox (que en desktop
muestra 3 columnas) pasa a navegación por paneles (lista → conversación, con la info del cliente en un diálogo).

---

## Notificaciones push

Cuando el agente de IA confirma una reserva nueva (por Telegram/WhatsApp), el negocio recibe una notificación push
con sonido en el celular — sin necesidad de tener la app abierta.

- **Web Push + VAPID** (estándar, sin depender de Firebase/OneSignal ni de ningún servicio de terceros de pago).
- El service worker (`app/src/sw.ts`) escucha el evento `push` y muestra la notificación; al tocarla, enfoca la
  pestaña de la app ya abierta o abre una nueva en `/dashboard/reservations`.
- Cada dispositivo/navegador donde un miembro del negocio activa las notificaciones (desde **Configuración** →
  "Notificaciones push") guarda su suscripción en `push_subscriptions`, aislada por organización con RLS.
- El compute service (`server/src/services/notifications/pushService.ts`) manda el push, en paralelo a todas las
  suscripciones de esa organización, cuando se crea una reserva vía el agente
  (`server/src/services/reservations/reservationsService.ts`). Es best-effort — igual que la sincronización con
  Google Calendar: si falla el envío, la reserva ya quedó creada de todas formas. Las reservas creadas manualmente
  desde el dashboard no disparan push (quien las crea ya está mirando el dashboard).

### Configurar VAPID

```bash
npx web-push generate-vapid-keys
```

Completá con el par que te devuelva:
- `.env`: `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY` (compute service) + `VITE_VAPID_PUBLIC_KEY` (frontend, **mismo
  valor** que `VAPID_PUBLIC_KEY`).
- Como secretos de las Edge Functions sólo hace falta si algún día una Edge Function necesita mandar push directamente; hoy
  sólo los usa el compute service, así que alcanza con el `.env` de `server/` en el host donde lo despliegues.

Sin estas variables, la funcionalidad queda deshabilitada automáticamente (el botón de Configuración explica que el
navegador/dispositivo no la soporta) — el resto de la app sigue funcionando igual.

---

## Desarrollo local

```bash
npm run dev
```

Levanta en paralelo:
- Compute service en `http://localhost:3011` (webhooks de WhatsApp, callback de Google, poller de Telegram)
- Frontend en `http://localhost:5173`

Las Edge Functions no tienen modo "dev local": se prueban desplegándolas en un proyecto de Supabase (o con `supabase functions serve`) e invocándolas desde la app.

## Tests

```bash
npm test
```

- **`server`** (vitest, con Supabase simulado, sin proyecto real): motor de disponibilidad, agente y sus
  herramientas, canales (Telegram, YCloud), reservas y avisos, página pública, y en `server/tests/functions` los
  **permisos de las Edge Functions** (sin sesión, de otro negocio, staff donde solo puede dueño/admin).
- **`app`** (vitest): lógica del frontend y cabeceras de seguridad de `vercel.json`.

### Prueba de punta a punta (navegador real)

```bash
VITE_API_URL=https://api.e2e.test VITE_SUPABASE_URL=https://supabase.e2e.test VITE_SUPABASE_ANON_KEY=e2e \
  npm run build -w app && npm run e2e -w app
```

Playwright corre la app compilada en Chromium con el servidor y Supabase simulados (`app/e2e/fixtures.ts`):
reserva en la página pública (con la casilla de autorización), pedido por QR, inicio de sesión y recuperación de
contraseña. La primera vez:
`npx playwright install chromium` dentro de `app/`.

### Tests de base de datos (migraciones + RLS)

```bash
PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres PGDATABASE=postgres scripts/test-db.sh
```

Sobre un Postgres **vacío** (nunca un proyecto real: crea roles, esquemas y datos), aplica
`db-tests/insforge-stub.sql` (roles, `auth.uid()`, `auth.users`, storage), todas las migraciones históricas de
`migrations/` en orden, y corre (las de `supabase/migrations/` se prueban contra una copia de la base de Supabase):

- `db-tests/tenant-isolation.sql`: un owner/staff de una organización no puede leer, insertar, actualizar ni
  borrar datos de otra; staff no ve integraciones ni puede eliminar la organización; el `EXCLUDE` constraint
  bloquea reservas solapadas.
- `db-tests/modules-billing-walkins.sql`: solo soporte cambia módulos, estado y vencimiento de la suscripción;
  Atención en sitio y Reportes arrancan apagados; la fila de atención queda aislada por negocio; atender crea
  una reserva real, una bahía ocupada se rechaza y finalizar la completa.
- `db-tests/assets-stages.sql`: fichas aisladas por negocio, placa única, no se vincula una ficha ni un cliente de
  otro negocio, y el cambio de etapa queda registrado.

### CI

`.github/workflows/ci.yml` corre en cada push a `main` y en cada pull request: lint, typecheck, tests, build,
`npm audit` (falla con vulnerabilidades altas, salvo las aceptadas en `scripts/audit-check.mjs`), la prueba de punta
a punta y los tests de base de datos de arriba contra un Postgres 16. Además corren CodeQL (`codeql.yml`) y la
búsqueda de claves (`secret-scan.yml`, gitleaks).

### Pruebas del agente con el modelo real

Los tests de arriba usan un modelo simulado. Antes de cambiar las instrucciones, las reglas o el modelo del agente,
corré la batería contra el modelo real: Actions → **Pruebas del agente con el modelo real** → Run workflow (necesita
el secreto `OPENROUTER_API_KEY`). Manda ~22 preguntas de clientes a tres negocios de ejemplo (barbería, restaurante
de fin de semana, odontología con festivo; `server/scripts/agentEvalScenarios.ts`), con las mismas instrucciones,
herramientas y temperatura que producción, y revisa cada respuesta **original** (antes de la corrección automática)
con `responseVerifier.ts` y con lo que cada escenario exige o prohíbe. El informe queda en el resumen de la corrida.
Localmente: `OPENAI_API_KEY=... OPENAI_BASE_URL=https://openrouter.ai/api/v1 npm run evals -w server`
(`EVAL_RUNS` repite cada escenario; `EVAL_ONLY` filtra por id). Cuesta centavos por corrida.

## Build y producción

```bash
npm run build
```

- **Frontend** (`app/`): build estático — se puede desplegar en Vercel, Netlify o cualquier CDN. Sólo necesita las
  variables `VITE_*`.
- **Compute service** (`server/`): necesita un host que mantenga un proceso Node siempre encendido — **no sirve
  Vercel** para esta parte (tareas programadas y, en modo `polling`, el poller de Telegram). Alternativas con nivel
  gratuito: Railway, Render, Fly.io; o un VPS con PM2.
- **Docker / VPS con Dokploy**: `deploy/server.Dockerfile` y `deploy/app.Dockerfile` (los dos se construyen desde la raíz del
  repo; el panel se sirve con nginx con las mismas reglas y cabeceras de `app/vercel.json`). Paso a paso, variables
  y el día del cambio en [`docs/deploy-dokploy.md`](docs/deploy-dokploy.md).
- **Escalar a varias instancias**: las tareas programadas (recordatorios, encuestas, avisos de "listo",
  vencimientos, limpieza, registro de webhooks, avisos de lo hecho en el panel) toman un turno en la base (`acquire_scheduler_lease`) y cada vuelta
  corre en una sola instancia. Con `TELEGRAM_MODE=webhook` el server se puede replicar sin duplicar nada.
- **Edge Functions**: `node scripts/deploy-functions.mjs [slug ...]` (ver
  [Desplegar las Edge Functions](#desplegar-las-edge-functions)).
- **Base de datos**: aplicar migraciones nuevas con `scripts/deploy-migrations.sh --apply`, o sin terminal desde
  GitHub: Actions → **Deploy database migrations** → Run workflow (sin marcar "aplicar" solo muestra las pendientes).
- Activar HTTPS en el dominio del compute service (requerido por los webhooks de YCloud y por el redirect URI de Google OAuth).
- Configurar todas las variables de `.env.example` como variables de entorno del proveedor elegido.

---

## Checklist de arquitectura

- [x] PostgreSQL (Supabase) como única fuente de verdad.
- [x] Multi-tenant con `organizations` + `organization_members` + roles `owner/admin/staff`.
- [x] RLS activo en todas las tablas tenant-aware, con funciones helper `SECURITY DEFINER`
      (`SET search_path = pg_catalog, public, pg_temp`) para evitar recursión.
- [x] GRANT explícito + REVOKE de columna (`integrations.credentials`), cifrada además a nivel de aplicación
      (AES-256-GCM) antes de guardarse.
- [x] Prevención de doble reserva con `EXCLUDE` constraint + locks de asesoría.
- [x] `book_reservation` valida que el servicio/recurso pertenezcan a la organización que reserva (aislamiento
      multi-tenant también a nivel de datos referenciados, no sólo de filas propias).
- [x] Agente con tool-calling multi-ronda, confirmación explícita antes de reservar, IDs de servicio/recurso
      siempre resueltos contra el catálogo real (nunca inventados).
- [x] Telegram por organización vía long-polling (sin URL pública) — canal recomendado por costo cero.
- [x] WhatsApp Business por YCloud (coexistencia) con webhook por organización, firma verificada y pausa del
      agente cuando responde el equipo.
- [x] Datos personales (Ley 1581): autorización en la página pública, borrado completo de clientes y retención de
      chats de un año.
- [x] Google Calendar por organización (OAuth propio del negocio) + invitación al cliente como asistente del
      evento cuando da su email.
- [x] Onboarding de 10 pasos, aceptación de invitaciones de equipo.
- [x] Dashboard completo: inicio, inbox, reservas, clientes, servicios (con carga masiva por Excel), recursos,
      agente (con preview), integraciones, equipo, configuración.
- [x] Moneda configurable por negocio (COP por defecto).
- [x] PWA instalable, responsiva en mobile y desktop.
- [x] Notificaciones push (Web Push + VAPID) al negocio cuando el agente confirma una reserva nueva.
- [x] Logging estructurado sin secretos, rate limiting en la API pública, validaciones con Zod. Costos de IA acotados
      por respuesta (rondas de herramientas, historial y largo del mensaje limitados, con timeout).

## Monitoreo y alertas

- **Disponibilidad**: `GET /api/health` del compute service responde 200 mientras el server está vivo. Conviene un
  monitor externo gratuito (por ejemplo UptimeRobot, cada 5 minutos) que avise si deja de responder.
- **Fallas repetidas** (`server/src/lib/alerts.ts`): si el mismo tipo de falla pasa 5 veces en 10 minutos, se
  manda un correo a `ALERT_EMAIL` (variable de Railway; varios correos separados por coma), como mucho uno por
  hora por tipo. Tipos: el agente no pudo consultar a la IA (`agent_ai`), mensajes de WhatsApp/Telegram que no se
  pudieron procesar (`channel_message`), una tarea programada que falla (`scheduled_job:<nombre>`), errores 500
  del server (`server_error`), correos de reserva que no se pudieron enviar (`reservation_email`) y eventos de Google
  Calendar que fallan (`google_calendar`). Si Google responde que la conexión de un negocio venció
  (`invalid_grant`), la integración queda en estado `error`, Integraciones le pide reconectar y la alerta
  `google_connection_expired` sale a la primera. El correo nunca lleva datos de clientes, solo el tipo de falla y el mensaje técnico.
  Sin `ALERT_EMAIL` la alerta queda en el log como `alert_triggered`. Usa la misma cuota de correos de Brevo.

## Copias de seguridad

El plan gratis de Supabase no deja descargar copias. Para no depender de eso, el workflow **Backup database**
(`.github/workflows/backup-database.yml`) corre todos los domingos a las 3:17 a. m. (hora de Colombia):

1. Exporta con `pg_dump` (cliente 17) el esquema y los datos de `public` (los negocios) y de `auth` (las cuentas de
   inicio de sesión, con sus contraseñas cifradas) (`scripts/backup-database.mjs`).
2. Cifra el resultado con AES-256-GCM y una frase que solo conocés vos (`scripts/backup-crypto.mjs`). El
   repositorio es público y cualquier cuenta de GitHub puede bajar los artefactos, así que **sin el secreto
   `BACKUP_PASSPHRASE` el workflow falla en vez de guardar una copia legible**.
3. Guarda el archivo `reservasia-AAAA-MM-DD.rbk` como artefacto de la corrida durante 90 días (unas 12 copias).

**Configurar (una vez):** en GitHub → Settings → Secrets and variables → Actions, crear `BACKUP_PASSPHRASE` con una
frase larga (16+ caracteres) que guardes también en tu gestor de contraseñas: **sin esa frase las copias no se
pueden abrir**. Usa el mismo `SUPABASE_DB_URL` (cadena *Session pooler*) que el workflow de migraciones. Para
probarlo: Actions → Backup database → Run workflow.

**Restaurar:**

1. Actions → Backup database → la corrida de la fecha → *Artifacts* → descargar y descomprimir el `.zip`.
2. En tu computador: `node scripts/decrypt-backup.mjs reservasia-AAAA-MM-DD.rbk copia.sql` (te pide la frase).
3. Antes de tocar nada, sacar otra copia del estado actual. Después cargar `copia.sql` con
   `psql "$SUPABASE_DB_URL" -f copia.sql`. El SQL tiene datos de clientes: borralo cuando termines.

Qué **no** incluye: los archivos de Storage (fotos de comprobantes, logos), que Supabase guarda aparte de la base.

## Simplificaciones conocidas / próximos pasos

- **Sin límite de mensajes por conversación (decisión del negocio)**: el agente responde todo lo que el cliente
  escriba, sin tope por conversación. Es deliberado: no agregar un límite sin acordarlo con el negocio.
  Lo que sí hay es un **límite de velocidad** contra ráfagas anormales (`server/src/services/agent/agentRateLimit.ts`):
  hasta 10 turnos del agente por minuto por cliente y 120 por minuto por negocio. Un mensaje frenado igual queda
  guardado (se ve en la Bandeja y el agente lo lee en el siguiente turno), y el cliente recibe una sola vez el aviso
  de que le responden en un minuto. Vive en memoria del server (alcanza con una sola instancia, como hoy).

Con esto se cierran los últimos pendientes técnicos que quedaban documentados en esta sección; lo único que sigue
en esta lista es la decisión deliberada de arriba (no un pendiente real). Resuelto más recientemente: las
credenciales de integraciones (`integrations.credentials`: tokens de Google, API keys de YCloud, bot tokens de
Telegram) ahora se cifran a nivel de aplicación (AES-256-GCM, clave derivada de `INTEGRATIONS_ENCRYPTION_KEY`) antes
de guardarse, además del permiso de columna que ya tenían — tanto el compute service (Node) como las Edge Functions
que conectan/desconectan cada canal (Deno) cifran y descifran con la misma clave, así que cualquiera de los dos
lados puede leer lo que escribió el otro; las filas que ya estaban conectadas antes de este cambio se migraron con
`server/scripts/backfillEncryptIntegrationCredentials.ts` (idempotente: tolera texto plano y cifrado ya existente,
así que es seguro volver a correrlo).

Resuelto desde la última revisión de esta lista: se retiró por completo la integración anterior con Twilio (código,
Edge Functions `twilio-connect`/`twilio-disconnect`, variables de entorno, UI y textos legales) — WhatsApp funciona
exclusivamente por YCloud. De paso se corrigieron dos lugares que, desde que existe YCloud, habían quedado
reconociendo solo "twilio" como canal de WhatsApp conectado y por eso nunca mostraban el estado real: el panel de
soporte (lista y detalle de negocio) y los enlaces "Avisame por WhatsApp" de pedidos/reservas (`notifyLinks.ts`); se eliminó la Edge Function `check-availability` (quedó huérfana
cuando la página pública de reservas pasó a pedirle disponibilidad al compute service — `/businesses/:slug/availability`
— y ya había quedado desactualizada: no conocía ni el horario por recurso ni los bloqueos de agenda, los dos
agregados más recientes al motor de disponibilidad real en `server/src/services/availability/availabilityService.ts`);
política de seguridad de contenido pasada a modo bloqueo
(`Content-Security-Policy` en `app/vercel.json`, tras auditar que no hay scripts/estilos/iframes que la violen);
invitaciones de equipo ahora avisan por email (Edge Function `team-invite-email` por Brevo, mejor esfuerzo — si el
correo no está configurado, la invitación igual se crea); login con Google/GitHub y con código por email (sin
contraseña) agregados en `/login` y `/register`; bundle del frontend ya dividido por rutas y por vendor
(`React.lazy` + `manualChunks` en `vite.config.ts`), ningún chunk pasa los 500kB.
