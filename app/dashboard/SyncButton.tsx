"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface SyncResponse {
  synced: number;
  topPerformers: number;
  errors: { post_id: string; message: string }[];
}

interface SyncErrorResponse {
  error: string;
}

export default function SyncButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  async function handleSync() {
    setLoading(true);
    setMessage(null);
    setIsError(false);

    try {
      const response = await fetch("/api/sync-account", { method: "POST" });
      const json = (await response.json()) as SyncResponse | SyncErrorResponse;

      if (!response.ok || "error" in json) {
        setIsError(true);
        setMessage("error" in json ? json.error : "Error desconocido al sincronizar.");
        return;
      }

      const errorSuffix = json.errors.length > 0 ? ` (${json.errors.length} con errores)` : "";
      setMessage(
        `Listo: ${json.synced} posts sincronizados, ${json.topPerformers} top performers${errorSuffix}.`
      );
      router.refresh();
    } catch {
      setIsError(true);
      setMessage("No se pudo conectar con el endpoint de sincronización.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <button
        onClick={handleSync}
        disabled={loading}
        className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {loading ? "Sincronizando..." : "Sincronizar ahora"}
      </button>
      {message && (
        <p className={`text-sm ${isError ? "text-red-600" : "text-neutral-600"}`}>{message}</p>
      )}
    </div>
  );
}
