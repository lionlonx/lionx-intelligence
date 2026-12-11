/**
 * Cliente server-side para la Meta Graph API (Instagram Business).
 *
 * Endpoints usados (verificados contra la documentación pública de Meta):
 *  - GET /{ig-business-account-id}/media
 *  - GET /{media-id}/insights
 *
 * Nota importante sobre `insights`: el set de métricas válidas depende del
 * `media_type` del post. `video_views` solo es válido para media_type
 * "VIDEO" (para fotos y carruseles la Graph API responde con un error si se
 * pide esa métrica). Este módulo arma la lista de métricas por post para
 * evitar ese error. Además, Meta deprecó/está deprecando `impressions` para
 * ciertos tipos de media en versiones recientes de la API (v22+) en favor de
 * `views` — si tu app usa una versión de API donde `impressions` ya no es
 * válida para fotos/carruseles, esa llamada individual fallará y quedará
 * reflejada en el arreglo de errores por post (no tumba la sincronización
 * completa). Si ves ese error en producción, es la Graph API avisando que
 * hay que migrar esa métrica, no un bug de este código.
 */

const GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || "v21.0";
const GRAPH_BASE_URL = "https://graph.facebook.com";

export type IgMediaType = "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM";
export type PostTipo = "reel" | "foto" | "carrusel";

/** Post normalizado, listo para upsert en `posts_propios` (columnas no generadas). */
export interface NormalizedPost {
  post_id: string;
  tipo: PostTipo;
  fecha_publicacion: string;
  impresiones: number;
  alcance: number;
  interacciones: number;
  reproducciones_video: number;
  guardados: number;
  caption: string | null;
  url: string | null;
}

/** Error asociado a un post puntual durante la sincronización (no detiene el proceso). */
export interface PostSyncError {
  post_id: string;
  message: string;
}

export interface SyncMetaPostsResult {
  posts: NormalizedPost[];
  errors: PostSyncError[];
}

// ---- Formas de respuesta de la Graph API --------------------------------

interface IgMediaListItem {
  id: string;
  caption?: string;
  media_type: IgMediaType;
  timestamp: string;
  permalink?: string;
  like_count?: number;
  comments_count?: number;
}

interface IgMediaListResponse {
  data: IgMediaListItem[];
  paging?: {
    cursors?: { before?: string; after?: string };
    next?: string;
    previous?: string;
  };
}

interface IgInsightValue {
  value: number;
}

interface IgInsightMetric {
  name: string;
  period: string;
  values: IgInsightValue[];
  title?: string;
  description?: string;
  id?: string;
}

interface IgInsightsResponse {
  data: IgInsightMetric[];
}

interface IgApiErrorShape {
  error: {
    message: string;
    type: string;
    code: number;
    error_subcode?: number;
    fbtrace_id?: string;
  };
}

// ---- Errores tipados ------------------------------------------------------

/**
 * Error lanzado por fallas de configuración (env vars faltantes). Se distingue
 * de MetaGraphApiError porque no depende de una respuesta de Meta.
 */
export class MetaConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MetaConfigError";
  }
}

/** Error lanzado cuando la Graph API responde con un objeto `error`. */
export class MetaGraphApiError extends Error {
  code: number;
  type: string;
  errorSubcode?: number;
  fbtraceId?: string;
  /** true si el error corresponde a un token expirado o inválido (code 190). */
  isAuthError: boolean;
  /** true si el error corresponde a permisos insuficientes (code 10 / 200-299). */
  isPermissionError: boolean;

  constructor(apiError: IgApiErrorShape["error"]) {
    super(apiError.message);
    this.name = "MetaGraphApiError";
    this.code = apiError.code;
    this.type = apiError.type;
    this.errorSubcode = apiError.error_subcode;
    this.fbtraceId = apiError.fbtrace_id;
    this.isAuthError = apiError.code === 190;
    this.isPermissionError = apiError.code === 10 || (apiError.code >= 200 && apiError.code < 300);
  }
}

// ---- Config -----------------------------------------------------------

interface MetaEnvConfig {
  accessToken: string;
  igBusinessAccountId: string;
}

function getMetaEnvConfig(): MetaEnvConfig {
  const accessToken = process.env.META_ACCESS_TOKEN;
  const igBusinessAccountId = process.env.IG_BUSINESS_ACCOUNT_ID;

  if (!accessToken) {
    throw new MetaConfigError(
      "Falta la variable de entorno META_ACCESS_TOKEN. Revisá el README para generar un token de larga duración."
    );
  }
  if (!igBusinessAccountId) {
    throw new MetaConfigError(
      "Falta la variable de entorno IG_BUSINESS_ACCOUNT_ID (el ID de tu cuenta de Instagram Business)."
    );
  }

  return { accessToken, igBusinessAccountId };
}

// ---- Fetch helper -------------------------------------------------------

async function graphGet<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${GRAPH_BASE_URL}/${GRAPH_API_VERSION}/${path}`);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url.toString(), { method: "GET" });
  const json = (await response.json()) as T | IgApiErrorShape;

  if (!response.ok || (json as IgApiErrorShape).error) {
    const errorShape = (json as IgApiErrorShape).error;
    if (errorShape) {
      throw new MetaGraphApiError(errorShape);
    }
    throw new Error(`Meta Graph API respondió ${response.status} sin detalle de error.`);
  }

  return json as T;
}

// ---- Mapeo de tipos -------------------------------------------------------

function mapMediaType(mediaType: IgMediaType): PostTipo {
  switch (mediaType) {
    case "VIDEO":
      return "reel";
    case "CAROUSEL_ALBUM":
      return "carrusel";
    case "IMAGE":
      return "foto";
  }
}

function metricsForMediaType(mediaType: IgMediaType): string[] {
  const metrics = ["impressions", "reach", "saved"];
  if (mediaType === "VIDEO") {
    metrics.push("video_views");
  }
  return metrics;
}

function extractMetricValue(insights: IgInsightsResponse, metricName: string): number {
  const metric = insights.data.find((m) => m.name === metricName);
  return metric?.values?.[0]?.value ?? 0;
}

// ---- Llamadas públicas -----------------------------------------------------

/**
 * Trae los últimos `limit` posts/reels de la cuenta vía
 * GET /{ig-business-account-id}/media.
 */
export async function fetchRecentMedia(limit = 50): Promise<IgMediaListItem[]> {
  const { accessToken, igBusinessAccountId } = getMetaEnvConfig();

  const response = await graphGet<IgMediaListResponse>(`${igBusinessAccountId}/media`, {
    fields: "id,caption,media_type,timestamp,permalink,like_count,comments_count",
    limit: String(limit),
    access_token: accessToken,
  });

  return response.data;
}

/**
 * Trae las métricas de insights de un post vía GET /{media-id}/insights.
 * Las métricas pedidas varían según media_type (ver nota al inicio del archivo).
 */
export async function fetchMediaInsights(
  mediaId: string,
  mediaType: IgMediaType
): Promise<{ impresiones: number; alcance: number; guardados: number; reproducciones_video: number }> {
  const { accessToken } = getMetaEnvConfig();
  const metrics = metricsForMediaType(mediaType);

  const response = await graphGet<IgInsightsResponse>(`${mediaId}/insights`, {
    metric: metrics.join(","),
    access_token: accessToken,
  });

  return {
    impresiones: extractMetricValue(response, "impressions"),
    alcance: extractMetricValue(response, "reach"),
    guardados: extractMetricValue(response, "saved"),
    reproducciones_video: mediaType === "VIDEO" ? extractMetricValue(response, "video_views") : 0,
  };
}

/**
 * Trae los últimos posts de la cuenta junto con sus insights y los normaliza
 * al formato de `posts_propios`. Si un post individual falla (insights no
 * disponibles, permisos, etc.) se registra en `errors` y se sigue con el resto.
 */
export async function syncMetaPosts(limit = 50): Promise<SyncMetaPostsResult> {
  const media = await fetchRecentMedia(limit);

  const posts: NormalizedPost[] = [];
  const errors: PostSyncError[] = [];

  for (const item of media) {
    try {
      const insights = await fetchMediaInsights(item.id, item.media_type);
      const likeCount = item.like_count ?? 0;
      const commentsCount = item.comments_count ?? 0;

      posts.push({
        post_id: item.id,
        tipo: mapMediaType(item.media_type),
        fecha_publicacion: item.timestamp,
        impresiones: insights.impresiones,
        alcance: insights.alcance,
        interacciones: likeCount + commentsCount + insights.guardados,
        reproducciones_video: insights.reproducciones_video,
        guardados: insights.guardados,
        caption: item.caption ?? null,
        url: item.permalink ?? null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error desconocido al traer insights.";
      errors.push({ post_id: item.id, message });
    }
  }

  return { posts, errors };
}
