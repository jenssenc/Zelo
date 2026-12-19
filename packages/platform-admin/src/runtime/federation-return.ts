/** Carry one internal task locator across an IdP redirect. The server matches the flow,
 * the adopted login matches the member, and the destination must authorize its own read. */
import type { FederationLoginCorrelation } from "@rental-os/platform-contracts/federation";
import type { PlatformLoginResponse } from "@rental-os/platform-contracts";
import { AGENT_TASK_ATTENTION_PARAM, parseAgentTaskAttentionLocator } from "../features/workbench/agent-task-attention-source";

const key = "zelo:operator:federation-return:v1";
const lifetime = 360_000; // Five-minute challenge plus the one-minute exchange window.
const locator = /^[a-zA-Z0-9][a-zA-Z0-9_.:@-]{0,190}$(?![\s\S])/u;
const flow = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$(?![\s\S])/u.test(value);
type Owner = { tenantId: string; subjectId: string };
type Intent = { path: string; owner?: Owner };
const fields = new Set(["view", "capability", "conversation", "admission", "task", "taskId", "demo",
  "modelRunId", "modelStepId", "modelResultId", "receiptRunId", "receiptStepId", "receiptRevision"]);

// Never persist arbitrary search strings, credentials, form values or provider URLs.
function taskPath(value: unknown, tenantId?: string): value is string {
  if (typeof value !== "string" || value.length > 4096 || /[\\\u0000-\u001f\u007f]/u.test(value)) return false;
  const url = new URL(value, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname + url.search + url.hash !== value
    || !/^\/(?:agent|work|settings\/automation|cores(?:\/[a-zA-Z0-9_-]+)+)\/?$/u.test(url.pathname)
    || url.hash && !locator.test(url.hash.slice(1))) return false;
  if (url.searchParams.has(AGENT_TASK_ATTENTION_PARAM)) {
    const item = parseAgentTaskAttentionLocator(url.searchParams);
    return !!item && url.pathname.startsWith(`/cores/${item.scope.coreId}/`)
      && (tenantId === undefined || tenantId === item.scope.tenantId);
  }
  for (const [name, entry] of url.searchParams) {
    if (!fields.has(name) || url.searchParams.getAll(name).length !== 1 || !locator.test(entry)) return false;
  }
  return true;
}

export function clearFederationReturn() {
  try { sessionStorage.removeItem(key); } catch { /* Optional tab storage. */ }
}

export function stageFederationReturn(start: FederationLoginCorrelation, tenantCode: string, intent?: Intent) {
  try {
    sessionStorage.removeItem(key);
    if (!flow(start.loginFlowRef) || !intent || !taskPath(intent.path, intent.owner?.tenantId)) return;
    sessionStorage.setItem(key, JSON.stringify({ ref: start.loginFlowRef, tenant: tenantCode.toLowerCase(),
      started: Date.now(), path: intent.path, owner: intent.owner }));
  } catch { /* A blocked store must not block login. */ }
}

export function takeFederationReturn(receipt: PlatformLoginResponse & FederationLoginCorrelation): Intent | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (!raw || raw.length > 8192 || !flow(receipt.loginFlowRef)) return;
    const saved = JSON.parse(raw);
    if (saved?.ref !== receipt.loginFlowRef || saved.tenant !== receipt.tenant.tenantCode.toLowerCase()
      || !Number.isSafeInteger(saved.started) || saved.started > Date.now() || Date.now() - saved.started > lifetime
      || !taskPath(saved.path, receipt.tenant.tenantId)) return;
    if (saved.owner !== undefined && (saved.owner?.tenantId !== receipt.tenant.tenantId || saved.owner?.subjectId !== receipt.user.id)) return;
    return { path: saved.path, owner: saved.owner };
  } catch { return; }
}
