export interface PlatformAgentLandingReaders {
  readonly history: (signal: AbortSignal) => Promise<boolean>;
  readonly preparation: (signal: AbortSignal) => Promise<boolean>;
}

// An installed reader can fail temporarily. Only definitive denial or an
// absent original route can fall through to ordinary business management.
export function isPermanentHistoryDenial(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { code?: unknown } } } | null)?.response;
  const status = response?.status;
  if (typeof status === "number" && (status >= 500 || status === 429)) return false;
  if (status === 401 || status === 403 || status === 404 || status === 410) return true;
  const code = typeof response?.data?.code === "string"
    ? response.data.code
    : error instanceof Error ? error.message : "";
  return ["AI_ACCESS_DENIED", "core_unavailable"].includes(code);
}
