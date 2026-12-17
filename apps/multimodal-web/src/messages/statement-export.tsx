/** 下载服务端原账单文件；页面修订、本人范围与返回文件必须相符。 */
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

const Id = z.string().uuid(), Revision = z.number().int().min(1);
const Parties = z.object({ enterpriseId: Id, customerId: Id });
const Basis = Parties.extend({ recordId: Id, revision: Revision }).strict();
const File = z.object({ fileName: z.string(), mediaType: z.literal("application/json"), content: z.string().min(1) }).strict();
const Document = z.object({ documentType: z.literal("客户费用对账单"), generatedAt: z.string().datetime(),
  statement: Parties.extend({ id: Id, revision: Revision, lines: z.array(z.unknown()) }) });
type ExportFile = z.infer<typeof File>;

function exportBasis(request: ClientPageRequest, page: ClientPageData) {
  let raw: unknown;
  try { raw = JSON.parse(page.actionBasis ?? "null"); } catch { return undefined; }
  const parsed = Basis.safeParse(raw);
  return parsed.success && parsed.data.recordId === request.params.id && parsed.data.enterpriseId === request.params.enterpriseId
    && parsed.data.customerId === request.params.customerId ? parsed.data : undefined;
}

export async function readCustomerStatementExport(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  scope: ClientScope, lifetime: ClientLifetime): Promise<{ status: "changed" } | { status: "available"; file: ExportFile }> {
  lifetime.assertCurrent();
  const basis = exportBasis(request, page);
  if (scope.principal.audience !== "client" || !basis) throw new ClientError("denied");
  const { enterpriseId, customerId, recordId } = basis;
  const raw = await http.request(`/enterprises/${enterpriseId}/customers/${customerId}/finance/statements/${recordId}/export`, { method: "get" }, lifetime);
  lifetime.assertCurrent();
  const file = File.parse(raw), { statement } = Document.parse(JSON.parse(file.content));
  if (file.fileName !== `customer-statement-${recordId}.json` || statement.id !== recordId
    || statement.enterpriseId !== enterpriseId || statement.customerId !== customerId) throw new ClientError("denied");
  if (statement.revision !== basis.revision) return { status: "changed" };
  return { status: "available", file };
}

function startStatementDownload(file: ExportFile) {
  const link = document.createElement("a");
  // 保留服务端原导出字节；不重新计算金额或打开响应提供的地址。
  const url = URL.createObjectURL(new Blob([file.content], { type: file.mediaType }));
  try {
    link.href = url; link.download = file.fileName; link.hidden = true;
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function CustomerStatementDownload({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { view, request, page, routeId, generation, disabled, locale } = context;
  const session = view.getSnapshot().session, basis = exportBasis(request, page), en = locale === "en-US";
  const scope = session.status === "authenticated" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "";
  const live = useRef({ page, disabled }); live.current = { page, disabled };
  const running = useRef<symbol | undefined>(undefined), slot = `customer-statement-download:${generation}`;
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ page: ClientPageData; owner: string; status: "changed" | "unavailable" }>();
  const current = () => {
    const now = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && now.generation === generation && now.destination?.routeId === routeId
      && now.page.status === "ready" && now.page.data === page && !now.busy && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  useEffect(() => () => { running.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function download() {
    if (!scope || !basis || !current() || running.current) return;
    const attempt = Symbol(); running.current = attempt; setPending(true); setFeedback(undefined);
    const lifetime = view.runtime.captureLifetime(slot);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    try {
      const result = await readCustomerStatementExport(http, request, page, scope, lifetime);
      if (running.current !== attempt || !current()) return;
      if (result.status === "changed") { setFeedback({ page, owner, status: "changed" }); return; }
      startStatementDownload(result.file);
    } catch {
      if (running.current === attempt && current()) setFeedback({ page, owner, status: "unavailable" });
    } finally {
      stop();
      if (running.current === attempt) { running.current = undefined; setPending(false); }
    }
  }
  if (!basis || !owner) return null;
  const status = feedback?.page === page && feedback.owner === owner && current() ? feedback.status : undefined;
  return <div>
    <button type="button" disabled={disabled || pending} onClick={() => void download()}>
      {pending ? en ? "Preparing the statement…" : "正在读取原账单…" : en ? "Download this statement (JSON)" : "下载当前版本账单（JSON）"}
    </button>
    {status && <p role="status" className="zc-status">{status === "changed"
      ? en ? "The statement has changed. Refresh before downloading." : "账单版本已变化，请刷新后下载。"
      : en ? "The statement file is unavailable." : "原账单文件暂不可下载。"}</p>}
  </div>;
}
