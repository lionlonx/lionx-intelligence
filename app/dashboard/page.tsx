import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { computeDashboardSummary } from "@/lib/dashboard-metrics";
import type { PostPropioRow } from "@/types/database";
import SyncButton from "./SyncButton";

export const dynamic = "force-dynamic";

async function getPosts(): Promise<{ posts: PostPropioRow[]; loadError: string | null }> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("posts_propios")
      .select("*")
      .order("fecha_publicacion", { ascending: false });

    if (error) {
      return { posts: [], loadError: `Error al leer posts_propios: ${error.message}` };
    }
    return { posts: (data ?? []) as PostPropioRow[], loadError: null };
  } catch (err) {
    return {
      posts: [],
      loadError: err instanceof Error ? err.message : "Error desconocido al leer Supabase.",
    };
  }
}

function formatFecha(iso: string): string {
  return new Date(iso).toLocaleDateString("es-AR", {
    year: "numeric",
    month: "short",
    day: "2-digit",
  });
}

export default async function DashboardPage() {
  const { posts, loadError } = await getPosts();
  const summary = computeDashboardSummary(posts);

  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-neutral-900">LionX Intelligence</h1>
          <p className="text-sm text-neutral-500">Analizador de Cuenta Propia — Instagram</p>
        </div>
        <SyncButton />
      </div>

      {loadError && (
        <div className="mb-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError}
        </div>
      )}

      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard
          label="Engagement promedio (mes actual)"
          value={
            summary.engagementPromedioMes !== null
              ? `${summary.engagementPromedioMes.toFixed(2)}%`
              : "Sin datos"
          }
        />
        <SummaryCard
          label="Formato más frecuente en top performers"
          value={summary.formatoTopPerformers ?? "Sin datos"}
        />
        <SummaryCard label="Mejor día/horario" value={summary.mejorHorario ?? "Sin datos"} />
      </div>

      <div className="overflow-x-auto rounded-lg border border-neutral-200">
        <table className="min-w-full divide-y divide-neutral-200 text-sm">
          <thead className="bg-neutral-50">
            <tr>
              <th className="px-4 py-2 text-left font-medium text-neutral-600">Fecha</th>
              <th className="px-4 py-2 text-left font-medium text-neutral-600">Tipo</th>
              <th className="px-4 py-2 text-left font-medium text-neutral-600">
                Engagement rate
              </th>
              <th className="px-4 py-2 text-left font-medium text-neutral-600">Top performer</th>
              <th className="px-4 py-2 text-left font-medium text-neutral-600">Post</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {posts.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-neutral-500">
                  Todavía no hay posts sincronizados. Usá &quot;Sincronizar ahora&quot;.
                </td>
              </tr>
            )}
            {posts.map((post) => (
              <tr key={post.id}>
                <td className="px-4 py-2 text-neutral-700">{formatFecha(post.fecha_publicacion)}</td>
                <td className="px-4 py-2 capitalize text-neutral-700">{post.tipo}</td>
                <td className="px-4 py-2 text-neutral-700">
                  {Number(post.engagement_rate ?? 0).toFixed(2)}%
                </td>
                <td className="px-4 py-2">
                  {post.top_performer ? (
                    <span className="inline-flex items-center rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800">
                      Top performer
                    </span>
                  ) : (
                    <span className="text-neutral-400">—</span>
                  )}
                </td>
                <td className="px-4 py-2">
                  {post.url ? (
                    <a
                      href={post.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 hover:underline"
                    >
                      Ver post
                    </a>
                  ) : (
                    <span className="text-neutral-400">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white px-4 py-4">
      <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-neutral-900">{value}</p>
    </div>
  );
}
