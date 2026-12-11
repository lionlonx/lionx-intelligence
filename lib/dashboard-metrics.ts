import type { PostPropioRow } from "@/types/database";

export interface DashboardSummary {
  engagementPromedioMes: number | null;
  formatoTopPerformers: string | null;
  mejorHorario: string | null;
}

/**
 * Promedio de engagement_rate de los posts publicados en el mes calendario
 * actual (no confundir con la ventana rolling de 30 días que usa
 * /api/sync-account para marcar top_performer).
 */
function engagementPromedioMesActual(posts: PostPropioRow[]): number | null {
  const now = new Date();
  const delMes = posts.filter((post) => {
    const fecha = new Date(post.fecha_publicacion);
    return fecha.getFullYear() === now.getFullYear() && fecha.getMonth() === now.getMonth();
  });

  if (delMes.length === 0) return null;

  const suma = delMes.reduce((acc, post) => acc + Number(post.engagement_rate ?? 0), 0);
  return suma / delMes.length;
}

/** Formato (tipo) más frecuente entre los posts marcados como top_performer. */
function formatoMasFrecuenteEntreTopPerformers(posts: PostPropioRow[]): string | null {
  const tops = posts.filter((post) => post.top_performer);
  if (tops.length === 0) return null;

  const conteo = new Map<string, number>();
  for (const post of tops) {
    conteo.set(post.tipo, (conteo.get(post.tipo) ?? 0) + 1);
  }

  let mejorTipo: string | null = null;
  let mejorConteo = 0;
  for (const [tipo, cantidad] of conteo) {
    if (cantidad > mejorConteo) {
      mejorTipo = tipo;
      mejorConteo = cantidad;
    }
  }
  return mejorTipo;
}

/**
 * Combinación día de semana + hora (agrupada por hora entera) con mejor
 * engagement_rate promedio, considerando todos los posts con datos.
 *
 * Nota: `dia_semana` viene de `to_char(fecha_publicacion, 'Day')` y
 * `hora_publicacion` de `fecha_publicacion::time`, ambas calculadas por
 * Postgres en el timezone de la conexión de Supabase (UTC por defecto si no
 * se configuró otra cosa). Si tu audiencia está en otra zona horaria, este
 * horario puede no coincidir con la hora local real de publicación.
 */
function mejorHorarioDePublicacion(posts: PostPropioRow[]): string | null {
  const conDatos = posts.filter(
    (post) => post.dia_semana && post.hora_publicacion && post.engagement_rate != null
  );
  if (conDatos.length === 0) return null;

  const grupos = new Map<string, { suma: number; cantidad: number }>();
  for (const post of conDatos) {
    const dia = post.dia_semana.trim();
    const hora = post.hora_publicacion.slice(0, 2);
    const key = `${dia} ${hora}:00`;
    const actual = grupos.get(key) ?? { suma: 0, cantidad: 0 };
    actual.suma += Number(post.engagement_rate ?? 0);
    actual.cantidad += 1;
    grupos.set(key, actual);
  }

  let mejorKey: string | null = null;
  let mejorPromedio = -Infinity;
  for (const [key, { suma, cantidad }] of grupos) {
    const promedio = suma / cantidad;
    if (promedio > mejorPromedio) {
      mejorPromedio = promedio;
      mejorKey = key;
    }
  }

  return mejorKey;
}

export function computeDashboardSummary(posts: PostPropioRow[]): DashboardSummary {
  return {
    engagementPromedioMes: engagementPromedioMesActual(posts),
    formatoTopPerformers: formatoMasFrecuenteEntreTopPerformers(posts),
    mejorHorario: mejorHorarioDePublicacion(posts),
  };
}
