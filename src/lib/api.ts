export type { Settings } from "../../worker/settings.ts";

export interface Article {
  id: number;
  source_id: string;
  url: string;
  title: string;
  summary: string;
  /** 1: başlık ve özet İngilizceden çevrildi. */
  translated: number;
  image: string | null;
  published_at: number;
  source_count: number;
  state: string | null;
}

export interface Story {
  id: number;
  title: string;
  translated: number;
  url: string;
  source_id: string;
  state: "observed" | "quiet" | "limit" | "pending" | "sent" | "failed";
  reason: string;
  critical: number;
  decided_at: number;
}

export interface SourceInfo {
  id: string;
  name: string;
  section: "turkiye" | "dunya";
  lastSuccessAt: number | null;
  error: string | null;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Bağlantı yok", 0);
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (response.status === 401 && path !== "/login") window.dispatchEvent(new Event("oturum-bitti"));
  if (!response.ok || data === null) throw new ApiError(data?.error ?? "Sunucuya ulaşılamadı", response.status);
  return data;
}
