# LionX Intelligence — Analizador de Cuenta Propia

> **EN —** Instagram analytics automation: pulls the latest posts/reels performance from the **Meta Graph API**, stores it in **Supabase** and shows a dashboard with key metrics and top-performing content. Built with **Next.js (App Router) + TypeScript**, server-side API route for syncing, deployable on Vercel.
>
> **ES —** Automatización de analítica de Instagram: trae el rendimiento de los últimos posts y reels con la API de Meta, lo guarda en Supabase y lo muestra en un panel.
>
> Autor / Author: Santiago León Alba


Primer módulo de LionX Intelligence: se conecta a un Instagram Business,
trae el rendimiento de los últimos posts/reels vía Meta Graph API, los
guarda en Supabase (`posts_propios`) y muestra un dashboard con las
métricas y los posts que mejor están funcionando.

Stack: Next.js 14+ (App Router, TypeScript) · Supabase · Meta Graph API.

## Estructura

- [`lib/meta-graph.ts`](lib/meta-graph.ts) — cliente server-side de la Meta Graph API.
- [`lib/supabase-admin.ts`](lib/supabase-admin.ts) — cliente de Supabase (service role, solo server-side).
- [`lib/dashboard-metrics.ts`](lib/dashboard-metrics.ts) — cálculo de las tarjetas de resumen.
- [`app/api/sync-account/route.ts`](app/api/sync-account/route.ts) — endpoint que sincroniza Meta → Supabase.
- [`app/dashboard/page.tsx`](app/dashboard/page.tsx) — dashboard con tabla, tarjetas y botón de sync.
- [`types/database.ts`](types/database.ts) — tipos de la tabla `posts_propios`.

## 1. Conseguir el `META_ACCESS_TOKEN` (token de larga duración)

1. Andá a [Graph API Explorer](https://developers.facebook.com/tools/explorer/) y seleccioná tu app de Meta for Developers (o creá una en developers.facebook.com si no tenés).
2. En "User or Page", generá un **token de usuario** con estos permisos:
   - `instagram_basic`
   - `instagram_manage_insights`
   - `pages_show_list`
   - `pages_read_engagement`
3. Ese token corto dura ~1 hora. Para volverlo de larga duración (~60 días),
   hacé un `GET` a:
   ```
   https://graph.facebook.com/v21.0/oauth/access_token
     ?grant_type=fb_exchange_token
     &client_id=<APP_ID>
     &client_secret=<APP_SECRET>
     &fb_exchange_token=<TOKEN_CORTO>
   ```
   La respuesta trae un `access_token` nuevo, válido por ~60 días. Ese es el
   que va en `META_ACCESS_TOKEN`.
4. Conseguí tu `IG_BUSINESS_ACCOUNT_ID`: hacé `GET /me/accounts` para listar
   tus páginas de Facebook, y para cada `page_id` hacé
   `GET /{page_id}?fields=instagram_business_account` para obtener el ID de
   la cuenta de Instagram Business conectada.
5. El token de 60 días no se renueva solo — hay que repetir el intercambio
   `fb_exchange_token` antes de que expire (o automatizarlo). Si expira, el
   endpoint `/api/sync-account` va a devolver un error explícito indicando
   que el token venció (HTTP 401), no un stack trace.

> Nota: la versión de la Graph API usada por defecto es `v21.0`
> (configurable con `META_GRAPH_API_VERSION`). Si tu app está atada a una
> versión más nueva donde Meta deprecó `impressions` para fotos/carruseles,
> vas a ver ese error reflejado por post individual en la respuesta del
> endpoint, sin que tumbe el resto de la sincronización.

## 2. Correr el proyecto en local

```bash
npm install
cp .env.example .env.local
```

Completá `.env.local` con:

```
META_ACCESS_TOKEN=...
IG_BUSINESS_ACCOUNT_ID=...
NEXT_PUBLIC_SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...
```

`SUPABASE_SERVICE_ROLE_KEY` y `NEXT_PUBLIC_SUPABASE_URL` están en tu
proyecto de Supabase, en Project Settings → API. La tabla `posts_propios`
ya debe existir (ver el schema SQL que se usó como referencia para
`types/database.ts`).

Levantar el servidor:

```bash
npm run dev
```

Abrí [http://localhost:3000/dashboard](http://localhost:3000/dashboard) y
tocá "Sincronizar ahora" para traer los datos por primera vez.

## 3. Sincronización semanal automática

El endpoint `/api/sync-account` acepta tanto `GET` como `POST` — hace
exactamente lo mismo con cualquiera de los dos métodos.

**Opción A — Vercel Cron Jobs (incluido en este repo):**

[`vercel.json`](vercel.json) ya define un cron que llama
`GET /api/sync-account` todos los lunes a las 09:00 UTC:

```json
{
  "crons": [{ "path": "/api/sync-account", "schedule": "0 9 * * 1" }]
}
```

Se activa solo al desplegar en Vercel — no requiere configuración extra.
(Los planes gratuitos de Vercel tienen límites en cantidad/frecuencia de
cron jobs; revisá el plan de tu cuenta si el cron no corre como esperás.)

**Opción B — n8n (o cualquier scheduler externo):**

El endpoint ya está listo para que lo llame un workflow externo: un nodo
de n8n con trigger "Schedule" (cron semanal, lunes) y un nodo HTTP Request
en `POST https://tu-dominio.vercel.app/api/sync-account` sin body ni auth
adicional. La respuesta es JSON:

```json
{ "synced": 47, "topPerformers": 3, "errors": [] }
```

## Notas de implementación

- El endpoint hace upsert por `post_id`, así que correrlo más de una vez no
  duplica posts.
- `top_performer` se recalcula en cada sync: primero se resetea a `false`
  en los posts de los últimos 30 días y después se marca `true` en los que
  superan 2x el `engagement_rate` promedio de esa misma ventana. Esto evita
  que un post se quede marcado como top performer aunque haya dejado de
  serlo en syncs posteriores.
- `hora_publicacion` y `dia_semana` los calcula Postgres a partir de
  `fecha_publicacion` en el timezone de la conexión de Supabase (UTC por
  defecto). La tarjeta "Mejor día/horario" del dashboard hereda esa misma
  zona horaria — si tu audiencia está en otro huso horario, el horario
  mostrado no es directamente la hora local percibida por tus seguidores.
