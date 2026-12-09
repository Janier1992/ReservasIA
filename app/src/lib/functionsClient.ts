import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";

export class FunctionError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

type ErrorPayload = { error?: { code?: string; message?: string } };

async function invoke<T>(slug: string, options?: { method?: "GET" | "POST"; body?: unknown }): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>(slug, {
    method: options?.method ?? "POST",
    body: options?.body as Record<string, unknown> | undefined
  });

  if (error) {
    // Las funciones responden {"error": {code, message}} con un estado de error:
    // supabase-js lo deja en la respuesta original (error.context).
    let payload: ErrorPayload | null = null;
    if (error instanceof FunctionsHttpError) {
      payload = (await (error.context as Response).json().catch(() => null)) as ErrorPayload | null;
    }
    throw new FunctionError(
      payload?.error?.code ?? "UNKNOWN_ERROR",
      payload?.error?.message ?? (error as { message?: string }).message ?? "Ocurrió un error inesperado."
    );
  }

  const payload = data as unknown as ErrorPayload;
  if (payload?.error) {
    throw new FunctionError(payload.error.code ?? "UNKNOWN_ERROR", payload.error.message ?? "Ocurrió un error inesperado.");
  }

  return data as T;
}

export const functionsClient = {
  get: <T>(slug: string, params?: Record<string, string | number | null | undefined>) => {
    const query = params
      ? new URLSearchParams(
          Object.entries(params)
            .filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== null)
            .map(([k, v]) => [k, String(v)])
        ).toString()
      : "";
    return invoke<T>(query ? `${slug}?${query}` : slug, { method: "GET" });
  },
  post: <T>(slug: string, body?: unknown) => invoke<T>(slug, { method: "POST", body })
};
