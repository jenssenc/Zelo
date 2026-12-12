/** 原文件预检可核回跨办理人的同源结果；只有当前获权响应确认原号已保存时才允许解除待核，不把无记录当作未执行。 */
import type { useCoreRequest } from "@rental-os/platform-admin/core";
import { Id } from "@rental-os/multimodal-core/contracts";
import { MovementImportPreview, MovementImportRow } from "../../src/settlements/movement-import/contracts";

export async function readMovementImportPreview(request: ReturnType<typeof useCoreRequest>["request"], enterpriseId: string,
  rows: unknown[], assertCurrent: () => void, pendingOperationId?: string, signal?: AbortSignal) {
  Id.parse(enterpriseId); if (pendingOperationId) Id.parse(pendingOperationId);
  assertCurrent(); signal?.throwIfAborted();
  const result = MovementImportPreview.parse(await request(`/enterprises/${encodeURIComponent(enterpriseId)}/settlements/movement-import/preview`,
    { method: "post", data: { rows }, signal }));
  assertCurrent(); signal?.throwIfAborted();
  if (result.enterpriseId !== enterpriseId || result.rows.length !== rows.length || result.rows.some((row, index) => row.row !== index + 1))
    throw new Error("预检结果与原企业明细不一致");
  const matched = pendingOperationId ? result.rows.filter(row => row.operationId === pendingOperationId) : [];
  const original = matched.length === 1 && matched[0].state === "existing" && matched[0].recordId ? matched[0] : undefined;
  if (original && MovementImportRow.parse(rows[original.row - 1]).sourceReference !== original.sourceReference)
    throw new Error("原导入来源与当前预检结果不一致");
  return { result, recoveredOperationId: original ? pendingOperationId : undefined };
}
