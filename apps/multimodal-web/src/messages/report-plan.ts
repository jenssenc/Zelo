/** 原报告订阅路由的展示补充；保留原动作/字段/收据和ClientLifetime，不创建调度、身份或另一套订阅。 */
import type { ClientRoute } from "@rental-os/platform-client-contracts";
import { PUBLISHING_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-publishing";

const explanation = "计划按 Asia/Shanghai：日报每日 08:00，周报每周一 08:00，月报每月 1 日 08:00。确认后由原周期作业生成上一完整期间报告，数据截止为原计划时间；168 小时内只补最近一次，不自动补齐所有漏期。草稿不生成或投递；确认及运行须有原周期作业和当前本人及企业报告授权，客户可用范围与拒绝原因以服务端返回为准。";
export function withReportPlanDescription(routes: readonly ClientRoute[]): ClientRoute[] {
  const reports = new Set<string>([PUBLISHING_CLIENT_ROUTES.reports, PUBLISHING_CLIENT_ROUTES.report, PUBLISHING_CLIENT_ROUTES.createReport]);
  return routes.map(route => !reports.has(route.id) ? route : { ...route, async load(request, scope, lifetime) {
    const page = await route.load(request, scope, lifetime); lifetime.assertCurrent();
    return { ...page, description: [page.description, explanation].filter(Boolean).join(" ") };
  } });
}
