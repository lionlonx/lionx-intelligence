export type PostTipo = "reel" | "foto" | "carrusel";

/** Fila completa de `posts_propios`, incluyendo columnas generadas por Postgres. */
export interface PostPropioRow {
  id: number;
  post_id: string;
  tipo: PostTipo;
  fecha_publicacion: string;
  hora_publicacion: string;
  dia_semana: string;
  impresiones: number;
  alcance: number;
  interacciones: number;
  reproducciones_video: number;
  guardados: number;
  engagement_rate: number;
  top_performer: boolean;
  caption: string | null;
  url: string | null;
  fecha_extraccion: string;
}
