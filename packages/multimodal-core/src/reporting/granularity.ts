/** 原项目、直接合同和首接来源分粒度；多个企业引用同批货不能重复增加首接量。 */
import { MultimodalError } from "../contracts";
import { createHash } from "node:crypto";
import { positiveMoney, moneyCents } from "../settlements/ledger";
import type { ReportRow } from "./contracts";
import type { ReportingBusinessFact, ReportingDataset } from "./sources";
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
// 来源编号允许冒号等分隔字符，元组编码才能保持不同原事件的身份；展示键不截断完整来源。
const sourceKey = (...parts: string[]) => JSON.stringify(parts);
const rowKey = (prefix: string, key: string) => `${prefix}:${createHash("sha256").update(key).digest("hex")}`;
export function projectContractCounts(values: ReportingBusinessFact[], complete: boolean) {
  const missing: string[] = [], projects = new Map<string, string>();
  for (const value of values) {
    if (!value.project) continue;
    if (value.project.contractOrderId !== value.business.id) conflict("项目统计关联必须来自该原合同");
    const previous = projects.get(value.project.projectId);
    if (previous && previous !== value.project.transactionMode) conflict("同一项目的交易模式来源冲突");
    projects.set(value.project.projectId, value.project.transactionMode);
  }
  const projectKnown = complete && values.every(value => value.project || value.business.kind === "service" && value.project === null);
  if (!projectKnown) missing.push("项目关联或合同范围不完整，不能用合同数推断项目数");
  const origin = (value: ReportingBusinessFact) => value.contractOrigin ?? (value.onlineAccepted ? "online" : null);
  const originKnown = complete && values.every(value => origin(value) !== null);
  if (!originKnown) missing.push("线上接受与线下补录来源尚未全部核定");
  const online = values.filter(value => origin(value) === "online"), offline = values.filter(value => origin(value) === "verified_offline");
  const amount = (rows: ReportingBusinessFact[]) => !originKnown || rows.some(value => value.transactionGross === null) ? null
    : positiveMoney(rows.reduce((total, value) => total + moneyCents(value.transactionGross!), 0n));
  return { projectCount: projectKnown ? projects.size : null, contractCount: complete ? values.length : null,
    onlineContractCount: originKnown ? online.length : null, offlineContractCount: originKnown ? offline.length : null,
    onlineContractGross: amount(online), offlineContractGross: amount(offline), missing };
}
export function uniqueFirstReceipts(facts: ReportingDataset["freight"]) {
  const rows = new Map<string, ReportRow>(), sourceContent = new Map<string, string>(), missing: string[] = [];
  for (const fact of facts.filter(value => value.kind === "first_received")) {
    const source = fact.firstReceiptSource;
    if (!source) {
      missing.push("部分首接记录缺项目货物及原首接键，不能确认去重总重");
      const key = sourceKey("unresolved", fact.reference.enterpriseId, fact.reference.kind, fact.reference.id);
      rows.set(key, { key: rowKey("unresolved", key), label: "首接来源待核", value: fact.quantityTonnes, unit: "吨", at: fact.at, region: fact.region,
        references: [fact.reference], facts: [{ label: "去重依据", value: null }] });
      continue;
    }
    const key = sourceKey("first_received", source.projectId, source.cargoSourceId, source.firstReceiptId),
      content = JSON.stringify([fact.at, fact.quantityTonnes, fact.region, source.sourceVersion, source.sourceUpdatedAt]);
    const previous = rows.get(key);
    if (previous) {
      if (sourceContent.get(key) !== content) conflict("同一原首接事件的时间、数量、区域或来源版本冲突");
      if (!previous.references.some(value => JSON.stringify(value) === JSON.stringify(fact.reference))) previous.references.push(fact.reference);
      continue;
    }
    rows.set(key, { key: rowKey("first", key), label: "项目货物唯一首接", value: fact.quantityTonnes, unit: "吨", at: fact.at, region: fact.region,
      references: [fact.reference], facts: [{ label: "项目", value: source.projectId }, { label: "货物来源", value: source.cargoSourceId },
        { label: "原首接", value: source.firstReceiptId }, { label: "来源版本", value: source.sourceVersion }, { label: "来源更新", value: source.sourceUpdatedAt }] });
    sourceContent.set(key, content);
  }
  return { rows: [...rows.values()], missing: [...new Set(missing)] };
}
export function uniqueOperationalEvents(facts: ReportingDataset["freight"], kind: "published" | "route_adopted") {
  const rows = new Map<string, ReportRow>(), missing: string[] = [];
  for (const fact of facts.filter(value => value.kind === kind)) {
    if (!fact.eventKey) {
      missing.push("原发布或采用事件去重键缺失，不能按企业分享次数计数");
      const key = sourceKey("unresolved", fact.reference.enterpriseId, fact.reference.kind, fact.reference.id);
      rows.set(key, { key: rowKey("unresolved", key), label: "原事件去重来源待核", value: "1", unit: "次", references: [fact.reference], at: fact.at, region: fact.region,
        facts: [{ label: "原事件去重键", value: null }] });
      continue;
    }
    const key = sourceKey(kind, fact.eventKey), previous = rows.get(key);
    if (previous) {
      if (previous.at !== fact.at || previous.region !== fact.region) conflict("同一原发布或采用事件来源冲突");
      if (!previous.references.some(value => JSON.stringify(value) === JSON.stringify(fact.reference))) previous.references.push(fact.reference);
      continue;
    }
    rows.set(key, { key: rowKey(kind, key), label: kind === "published" ? "真实货源发布" : "实际采用线路变更", value: "1", unit: "次", references: [fact.reference],
      at: fact.at, region: fact.region, facts: [{ label: "原事件", value: fact.eventKey },
        ...("publication" in fact ? [{ label: "原需求", value: fact.publication.demandId }, { label: "需求版本", value: fact.reference.version },
          { label: "提交范围", value: fact.publication.scope === "pool" ? "待受理池" : "指定企业" }] : [])] });
  }
  return { rows: [...rows.values()], missing: [...new Set(missing)] };
}
