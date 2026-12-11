import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  syncMetaPosts,
  MetaConfigError,
  MetaGraphApiError,
  type PostSyncError,
} from "@/lib/meta-graph";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

interface SyncAccountSuccessResponse {
  synced: number;
  topPerformers: number;
  errors: PostSyncError[];
}

interface SyncAccountErrorResponse {
  error: string;
}

/**
 * GET y POST hacen exactamente lo mismo. GET existe porque Vercel Cron Jobs
 * invoca la ruta programada con un request GET; POST es para que el botón
 * del dashboard (o n8n, u otro llamador) lo dispare explícitamente.
 */
export async function GET(): Promise<
  NextResponse<SyncAccountSuccessResponse | SyncAccountErrorResponse>
> {
  return runSync();
}

export async function POST(): Promise<
  NextResponse<SyncAccountSuccessResponse | SyncAccountErrorResponse>
> {
  return runSync();
}

async function runSync(): Promise<
  NextResponse<SyncAccountSuccessResponse | SyncAccountErrorResponse>
> {
  let metaResult: Awaited<ReturnType<typeof syncMetaPosts>>;
  try {
    metaResult = await syncMetaPosts(50);
  } catch (err) {
    return NextResponse.json({ error: describeMetaError(err) }, { status: metaErrorStatus(err) });
  }

  const { posts, errors } = metaResult;

  let supabase: SupabaseClient;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error de configuración de Supabase." },
      { status: 500 }
    );
  }

  let upsertedCount = 0;
  if (posts.length > 0) {
    const payload = posts.map((post) => ({
      ...post,
      fecha_extraccion: new Date().toISOString(),
    }));

    const { data, error } = await supabase
      .from("posts_propios")
      .upsert(payload, { onConflict: "post_id" })
      .select("id");

    if (error) {
      return NextResponse.json(
        { error: `Error al guardar posts en Supabase: ${error.message}` },
        { status: 500 }
      );
    }
    upsertedCount = data?.length ?? 0;
  }

  let topPerformersCount = 0;
  try {
    topPerformersCount = await markTopPerformers(supabase);
  } catch (err) {
    errors.push({
      post_id: "top_performer_calculation",
      message:
        err instanceof Error ? err.message : "Error desconocido al calcular top performers.",
    });
  }

  return NextResponse.json({
    synced: upsertedCount,
    topPerformers: topPerformersCount,
    errors,
  });
}

/**
 * Resetea top_performer en los posts de los últimos 30 días y lo vuelve a
 * marcar en los que superan 2x el engagement_rate promedio de esa ventana.
 * El reset evita que un post que dejó de calificar (porque el promedio subió
 * en una sincronización posterior) se quede con el flag pegado en true.
 */
async function markTopPerformers(supabase: SupabaseClient): Promise<number> {
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const { data: recentPosts, error: selectError } = await supabase
    .from("posts_propios")
    .select("id, engagement_rate")
    .gte("fecha_publicacion", thirtyDaysAgo.toISOString());

  if (selectError) {
    throw new Error(
      `No se pudo leer engagement_rate para calcular top performers: ${selectError.message}`
    );
  }
  if (!recentPosts || recentPosts.length === 0) {
    return 0;
  }

  const rows = recentPosts as { id: number; engagement_rate: number | null }[];
  const rates = rows.map((row) => Number(row.engagement_rate ?? 0));
  const average = rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
  const threshold = average * 2;

  const recentIds = rows.map((row) => row.id);
  const topIds = rows
    .filter((row) => Number(row.engagement_rate ?? 0) > threshold)
    .map((row) => row.id);

  const { error: resetError } = await supabase
    .from("posts_propios")
    .update({ top_performer: false })
    .in("id", recentIds);

  if (resetError) {
    throw new Error(`No se pudo resetear top_performer: ${resetError.message}`);
  }

  if (topIds.length === 0) {
    return 0;
  }

  const { error: updateError } = await supabase
    .from("posts_propios")
    .update({ top_performer: true })
    .in("id", topIds);

  if (updateError) {
    throw new Error(`No se pudo marcar top_performer: ${updateError.message}`);
  }

  return topIds.length;
}

function describeMetaError(err: unknown): string {
  if (err instanceof MetaConfigError) {
    return err.message;
  }
  if (err instanceof MetaGraphApiError) {
    if (err.isAuthError) {
      return `El token de Meta expiró o es inválido (code 190). Generá un nuevo META_ACCESS_TOKEN siguiendo el README. Detalle: ${err.message}`;
    }
    if (err.isPermissionError) {
      return `Faltan permisos en el token de Meta (instagram_basic / instagram_manage_insights). Detalle: ${err.message}`;
    }
    return `Error de la Meta Graph API (code ${err.code}): ${err.message}`;
  }
  return err instanceof Error ? err.message : "Error desconocido al sincronizar con Meta.";
}

function metaErrorStatus(err: unknown): number {
  if (err instanceof MetaConfigError) return 500;
  if (err instanceof MetaGraphApiError) {
    if (err.isAuthError) return 401;
    if (err.isPermissionError) return 403;
    return 502;
  }
  return 500;
}
