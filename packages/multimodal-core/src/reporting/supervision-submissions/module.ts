/** 监管原事项确认与期限详情的静态子域贡献；沿原 reporting 权限与同事务仓储，不代企业写经营事实。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MultimodalError } from "../../contracts";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { SUPERVISION_SUBMISSION_HTTP as routes } from "./http";
import type { SupervisionSubmissionService } from "./service";

export interface SupervisionSubmissionModuleServices {
  readonly supervisionSubmissions: SupervisionSubmissionService;
}

@Controller("cores/multimodal")
export class SupervisionSubmissionController {
  constructor(
    @Inject(MULTIMODAL_HTTP_SERVICE) private readonly root: SupervisionSubmissionModuleServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource
  ) {}

  @Post(routes.prepareSupervisionSubmission.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => {
      const { enterpriseId } = routes.prepareSupervisionSubmission.params.parse(params);
      const input = routes.prepareSupervisionSubmission.body.parse(body);
      if (input.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "路径企业与监管预览正文企业不一致");
      return this.root.supervisionSubmissions.prepare(who, input);
    });
  }

  @Post(routes.submitSupervisionSubmission.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  submit(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => {
      const { enterpriseId } = routes.submitSupervisionSubmission.params.parse(params);
      const input = routes.submitSupervisionSubmission.body.parse(body);
      if (input.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "路径企业与监管提交正文企业不一致");
      return this.root.supervisionSubmissions.submit(who, input);
    });
  }

  @Get(routes.supervisionSubmissionDetail.path) @Header("Cache-Control", "no-store")
  detail(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => {
      const { enterpriseId, caseId } = routes.supervisionSubmissionDetail.params.parse(params);
      return this.root.supervisionSubmissions.detail(who, enterpriseId, caseId);
    });
  }
}

const files = ["contracts", "http", "index", "module", "ports", "postgres", "service"];
export const supervisionSubmissionModule = {
  id: "reporting-supervision-submissions",
  createServices: (context: SupervisionSubmissionModuleServices) => context,
  http: routes,
  serviceHttp: {},
  permissions: [],
  openApiSchema: () => undefined,
  controllers: [SupervisionSubmissionController],
  providers: [],
  adminEntry: "admin/reporting/supervision-submissions.tsx",
  assets: [
    "admin/reporting/supervision-submissions.tsx",
    ...files.flatMap(name => [
      `src/reporting/supervision-submissions/${name}.ts`,
      `dist/reporting/supervision-submissions/${name}.js`,
      `dist/reporting/supervision-submissions/${name}.d.ts`
    ])
  ]
} as const satisfies SubdomainModuleContribution<SupervisionSubmissionModuleServices, SupervisionSubmissionModuleServices, typeof routes>;
