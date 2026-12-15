/** 运营独立只读HTTP贡献；中心负责原Guard/ALS及显式路由注册。POST仅承载闭合查询，不执行业务写入。 */
import { z } from "zod";
import { OperationsQuery, OperationsResult, OperationsStatisticsQuery, OperationsStatisticsResult } from "./contracts";
export const OPERATIONS_REPORTING_HTTP = {
  operationsAnalyze: { purpose: "business", startsNewBusiness: false, method: "POST", path: "reporting/operations/query", permission: "platform-operations:read",
    summary: "按独立运营读权分页读取登记数据集及原来源", params: z.object({}).strict(), body: OperationsQuery, response: OperationsResult },
  operationsStatistics: { purpose: "business", startsNewBusiness: false, method: "POST", path: "reporting/operations/statistics", permission: "platform-operations:read",
    summary: "按独立运营读权查询原期间指标、分组和来源", params: z.object({}).strict(), body: OperationsStatisticsQuery, response: OperationsStatisticsResult }
} as const;
