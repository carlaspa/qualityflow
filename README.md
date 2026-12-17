# QUALITYFLOW — MVP (tramo 1)

Plataforma SaaS multiempresa para gestionar sistemas de calidad ISO 9001:2015.
Este tramo contiene la **base de datos completa del MVP** y la **aplicación web con el módulo de hallazgos** (no conformidades, observaciones y oportunidades de mejora) de punta a punta.

## Qué está construido y verificado

| Parte | Estado | Cómo se verificó |
| --- | --- | --- |
| Base multiempresa (cuentas, organizaciones, membresías, roles, permisos, planes) | Lista | 44 pruebas sobre Postgres real (PGlite) |
| Aislamiento entre clientes (RLS en todas las tablas) | Listo | Pruebas: otro cliente no lee, no escribe, no vincula procesos ajenos |
| Hallazgos con código automático y máquina de estados | Lista | Pruebas del ciclo completo, incluida la reapertura |
| Cierre solo con verificación de eficacia, por una persona con permiso | Listo | Prueba: ni el worker ni un superusuario sin sesión pueden cerrar |
| Acciones (corrección / correctiva / mejora), causa raíz (5 porqués, Ishikawa) | Listo | Pruebas + pantallas |
| Gestión documental: versiones, aprobación, obsoletos, segregación opcional | Lista en base | Pruebas (las pantallas van en el tramo 2) |
| Registro de auditoría inmutable | Listo | Pruebas: nadie puede modificarlo ni borrarlo |
| Cola de trabajos con reintentos (1, 5, 30, 120 min, 12 h) y aviso al administrador | Lista | Pruebas |
| Notificaciones por asignación y alertas diarias de vencimientos | Listas | Pruebas: las alertas no cambian ningún estado |
| Panel de control con filtros por proceso | Listo | Prueba de la función + compilación |
| App web: ingreso, alta, selector de organización, panel, hallazgos, mis acciones | Lista | `tsc` sin errores, `next build` exitoso, prueba de humo |
| Cifrado de tokens de Google (AES-256-GCM) y validación de archivos por firma binaria | Listos | 12 pruebas unitarias |
| Integración con Google Drive | **Pendiente (etapa 5)** | Los trabajos de Drive quedan en pausa, sin perderse |

**Lo que no se pudo verificar aquí:** el funcionamiento contra un proyecto real de Supabase (Auth, Storage, pg_cron, Vault) ni el envío real de correos. La primera puesta en marcha con tu cuenta es la prueba que falta; los pasos están abajo.

## Estructura

```
qualityflow/
├── supabase/migrations/          ← SQL, se aplica en este orden
│   ├── 20261217000001_core.sql            cuentas, organizaciones, permisos, códigos, auditoría
│   ├── 20261217000002_findings.sql        hallazgos, acciones, causa raíz, eficacia
│   ├── 20261217000003_documents.sql       documentos, versiones, adjuntos
│   ├── 20261217000004_integrations.sql    cola, notificaciones, alertas, panel
│   ├── 20261217000005_supabase_platform.sql  Storage y alertas diarias (solo Supabase)
│   └── 20261217000006_worker_schedule.sql    worker de correos y Drive (cuando la app está publicada)
├── src/
│   ├── proxy.ts                  ← renueva la sesión y protege rutas
│   ├── lib/                      ← supabase, i18n (es/en/pt), dominio, cifrado, archivos
│   ├── components/ui.tsx         ← componentes de interfaz
│   └── app/                      ← pantallas (App Router de Next.js 16)
│       ├── login, signup, onboarding, orgs
│       ├── o/[org]/              ← todo lo de una organización (panel, hallazgos, acciones)
│       └── api/jobs/run/         ← worker de la cola (lo llama pg_cron)
├── tests/                        ← pruebas de base de datos y unitarias
└── .env.example                  ← variables necesarias
```

## Cuentas que necesitás ahora

1. **GitHub** (gratis): para guardar el código.
2. **Supabase** (gratis para desarrollar): base de datos, usuarios y archivos.
3. **Vercel** (Hobby para desarrollar; Pro al tener clientes pagos).
4. **Resend** (opcional al inicio): correos de aviso. Sin clave, los avisos se ven dentro de la app y el correo se omite.

Google Cloud, Mercado Pago y Paddle se necesitan en etapas posteriores.

## Puesta en marcha (paso a paso)

### 1. Instalar herramientas
- Node.js 20 o superior: https://nodejs.org
- Opcional pero recomendado: Supabase CLI (`npm i -g supabase`).

### 2. Crear el proyecto en Supabase
1. En supabase.com → New project. Región sugerida: **South America (São Paulo)**.
2. Guardá la contraseña de la base.
3. En **Project Settings → API** copiá `Project URL`, `anon public` y `service_role`.

### 3. Aplicar las migraciones
**Opción A (CLI):**
```bash
supabase link --project-ref TU_REF
supabase db push
```
**Opción B (sin CLI):** en **SQL Editor**, pegar y ejecutar cada archivo de `supabase/migrations/` en orden. Antes del `…0005`, habilitá `pg_cron` (Database → Extensions). Dejá el `…0006` para el paso 7.

### 4. Configurar Auth en Supabase
- **Authentication → URL Configuration**: Site URL `http://localhost:3000`; Redirect URLs `http://localhost:3000/auth/callback` (y luego la de producción).
- **Authentication → Providers → Email**: dejar activada la confirmación de correo.

### 5. Variables de entorno
Copiá `.env.example` como `.env.local` y completá. Para generar secretos:
```bash
openssl rand -hex 32        # CRON_SECRET
openssl rand -base64 32     # TOKEN_ENCRYPTION_KEY
```
`SUPABASE_SERVICE_ROLE_KEY` nunca va al navegador ni a GitHub.

### 6. Correr localmente
```bash
npm install
npm test            # 56 pruebas: deben pasar todas
npm run dev         # http://localhost:3000
```
Creá una cuenta, confirmá el correo, creá la organización y registrá un hallazgo.

### 7. Publicar en Vercel
1. Subí el repositorio a GitHub (el `.gitignore` ya excluye `.env.local`).
2. En Vercel → New Project → importar el repositorio.
3. Cargar las mismas variables de `.env.local`, con `NEXT_PUBLIC_APP_URL` = la URL de producción.
4. En Supabase, agregar `https://TU-DOMINIO/auth/callback` a Redirect URLs y actualizar Site URL.
5. Habilitar `pg_net`, guardar en Vault la URL del worker y el `CRON_SECRET`, y aplicar la migración `…0006`.

## Reglas de calidad que hace cumplir la base

- Transiciones de estado solo por el camino previsto; cada cambio queda en el historial con usuario, fecha y motivo.
- Para pasar a "acción definida": causa raíz registrada y al menos una acción correctiva.
- Para pasar a "pendiente de verificación": todas las acciones correctivas implementadas, con fecha y descripción.
- Para cerrar una NC: última verificación de eficacia "eficaz", motivo escrito y permiso `finding.close`.
- Una verificación "no eficaz" reabre el hallazgo.
- Sin usuario autenticado no hay cambio de estado: un proceso automático no puede cerrar nada.
- Un hallazgo cerrado no se edita: hay que reabrirlo con motivo.
- El catálogo de requisitos trae solo numerales y títulos breves de ISO 9001; los textos los carga cada organización.

## Próximo tramo

Pantallas de documentos, procesos, requisitos, miembros e invitaciones; registro de actividad; preferencias de notificación. Luego, etapa 5: Google Drive.
