/** 浏览器与Guard共用的纯项目检验来源声明；检验写入继续使用原交接Quality动作。 */
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { ProjectQualityQuery, ProjectQualitySourcesPage } from "./contracts";
export const ProjectQualityParams = z.object({ enterpriseId: Id, id: Id }).strict();
export const MULTIMODAL_PROJECT_QUALITY_HTTP: Readonly<Record<"projectQualitySources", SubdomainHttpRoute>> = {
  projectQualitySources: { method: "GET", path: "enterprises/:enterpriseId/project-quality-options/:id", params: ProjectQualityParams,
    query: ProjectQualityQuery, response: ProjectQualitySourcesPage, permission: "handovers:read", purpose: "business", startsNewBusiness: false,
    summary: "按原合同及当前保管企业读取项目检验位置、可用量与原隔离，不移动货物" }
};
