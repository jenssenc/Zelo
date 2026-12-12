/** 展示原任务的本人项目快照；金额按合同币种列出，实物余额不重复求和。 */
import type { CustomerProjectExplainTaskArtifact } from "@rental-os/multimodal-core/client-transport-task";
import type { z } from "zod";
type Result = z.infer<typeof CustomerProjectExplainTaskArtifact>;
export function ProjectTaskResult({ result, revision, en, page }: { result: Result; revision: number; en: boolean; page(offset: number): void }) {
  const rows = result.page?.rows ?? [], currentPage = result.page;
  return <>
    {result.revision !== revision && <p>{en ? "This is the original result; the project has changed since the query." : "这是原查询结果，项目此后已有更新。"}</p>}
    <h3>{result.number}</h3>
    <p>{result.mode === "SINGLE_LEAD" ? en ? "Single lead carrier" : "单主承运" : en ? "Multiple direct contracts" : "多直接合同"}
      {" · "}{result.contractCount}{en ? " contracts" : " 份合同"}{" · "}{result.segmentCount}{en ? " segments" : " 个运输段"}</p>
    {result.section === "summary" && <>
      <p>{result.cargoLineCount}{en ? " cargo lines" : " 项货物"}{" · "}{result.scopeCount}{en ? " service scopes" : " 个服务范围"}</p>
      <p>{en ? "Coordinator response: " : "协调方回复："}{result.coordinator?.response
        ? ({ accept: en ? "Accepted" : "已接受", decline: en ? "Declined" : "已拒绝", withdraw: en ? "Withdrawn" : "已退出" })[result.coordinator.response.decision]
        : en ? "No original response" : "尚无原回复"}</p>
    </>}
    {currentPage && <ul className="zc-items">{rows.map((row, index) => <li key={"orderId" in row ? row.orderId : row.lineId}><div>
      <strong>{"orderId" in row ? row.number : (en ? "Cargo line " : "货物项 ") + (currentPage.offset + index + 1)}</strong>
      {"contracted" in row ? <p>{en ? "Project quantity: " : "项目数量："}{row.contracted} {row.unit}
        {en ? "; received: " : "；累计接收："}{row.received}{en ? "; in custody: " : "；保管中："}{row.inCustody}
        {en ? "; delivered: " : "；已交付："}{row.delivered}{en ? "; returned: " : "；已退回："}{row.returned}</p>
        : "quantity" in row ? <p>{en ? "Configured quantity: " : "配置数量："}{row.quantity} {row.unit}</p>
        : "totals" in row ? <p>{row.totals ? <>{row.currency} {row.totals.gross}{en ? " including tax" : "（含税）"}</>
          : en ? "No accepted quote amount" : "尚无已接受报价金额"}</p>
        : <p>{row.transportProgress ? <>{row.transportProgress.currentPlan?.segmentCount ?? 0}{en ? " confirmed plan segments; " : " 个已确认计划段；"}
          {row.transportProgress.totalWaybills}{en ? " waybills" : " 份运单"}
          {row.transportProgress.observedWaybill && <> · {row.transportProgress.observedWaybill.number}</>}</>
          : en ? "Independent service contract" : "独立服务合同"}</p>}
    </div></li>)}</ul>}
    {currentPage?.rows.length === 0 && <p>{en ? "No details on this page at query time." : "查询时本页暂无明细。"}</p>}
    <p>{en ? "Project setup, each contract and physical delivery are separate. Amounts in different currencies are not combined."
      : result.fulfillmentBoundary}</p>
    {result.section === "cargo" && <p>{en ? "These are the project's original balances, read once; quantities are not added across contracts."
      : "这里读取一次项目原货物账，不跨合同累加；累计接收不等同首接数量。"}</p>}
    {currentPage && <div className="zc-controls">
      {currentPage.offset > 0 && <button type="button" onClick={() => page(Math.max(0, currentPage.offset - currentPage.limit))}>{en ? "Previous page" : "上一页"}</button>}
      {currentPage.hasMore && <button type="button" onClick={() => page(currentPage.offset + currentPage.limit)}>{en ? "Next page" : "下一页"}</button>}
    </div>}
  </>;
}
