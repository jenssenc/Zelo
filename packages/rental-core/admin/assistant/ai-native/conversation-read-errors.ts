/** Read failures never grant authority. Withdraw the whole current surface for
 * original access/scope refusals, including adapters without an HTTP status. */
const interruptedReads = new WeakSet<object>();

/** Keep the original error code, but distinguish a local presentation lifetime
 * ending from an authority refusal when the pane has already reopened. */
export function conversationPresentationInterrupted(): Error {
  const error = Error('AI_SCOPE_CHANGED');
  interruptedReads.add(error);
  return error;
}

export function conversationReadAccessDenied(error: unknown, scopeCurrent = true): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { code?: unknown; message?: unknown; response?: { status?: unknown; data?: { code?: unknown } } };
  return value.response?.status === 401 || value.response?.status === 403
    // Hidden/cancelled presentation work can raise the local scope marker.
    // Explicit access refusals still retract the same owner's hidden draft.
    || [value.code, value.message, value.response?.data?.code].some(code => code === 'AI_ACCESS_DENIED')
    || [value.code, value.response?.data?.code].some(code => code === 'AI_SCOPE_CHANGED')
    || scopeCurrent && value.message === 'AI_SCOPE_CHANGED' && !interruptedReads.has(value);
}

/** An ambiguous result-port refusal still requires an independent read of the
 * original Admission and Task. A session or scope refusal ends the read. */
export function conversationResultRefusalNeedsProof(error: unknown): boolean {
  if (!conversationReadAccessDenied(error, false)) return false;
  const value = error as { code?: unknown; message?: unknown; response?: { status?: unknown; data?: { code?: unknown } } };
  return value.response?.status !== 401
    && ![value.code, value.message, value.response?.data?.code].includes('AI_SCOPE_CHANGED');
}

/** A refusal or changed original receipt invalidates its observed material.
 * Network failures leave the exact previous receipt available for retry. */
export function conversationReceiptUnavailable(error: unknown): boolean {
  const value = error as { code?: unknown; message?: unknown; response?: { status?: number; data?: { code?: unknown } } } | null;
  return conversationReadAccessDenied(error, false) || [404, 409, 410].includes(value?.response?.status ?? 0)
    || [value?.code, value?.message, value?.response?.data?.code].includes('AI_REVISION_CONFLICT');
}

/** Original transports can emit the same bare marker for an aborted request.
 * Explicit HTTP/code refusals still win even after that request was cancelled. */
export function conversationReadFailure(error: unknown, signal: AbortSignal): unknown {
  return signal.aborted && error !== null && typeof error === 'object'
    && (error as { message?: unknown }).message === 'AI_SCOPE_CHANGED' && !conversationReadAccessDenied(error, false)
    ? conversationPresentationInterrupted() : error;
}
