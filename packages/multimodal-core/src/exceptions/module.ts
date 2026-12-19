/** 签收异常的静态子域贡献；根负责原仓储、Guard和真实参加者，缺源动作保持不可用。 */
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import type { z } from "zod";
import { MULTIMODAL_HTTP_SERVICE } from "../subdomains/http-runtime";
import { EXCEPTIONS_MODULE_HTTP } from "./module-http";
import { ReverseReturnController } from "./reverse-return-nest";
import { EXCEPTIONS_SERVICE, ExceptionsController } from "./nest";
import { EXCEPTION_EXECUTION_SERVICE, ExceptionExecutionController } from "./execution-nest";
import type { ExceptionExecutionServices } from "./execution-http";
import { createExceptionsServices, type ExceptionsModuleContext, type ExceptionsModuleServices } from "./services";
import { ReverseCustodyController } from "./reverse-custody-nest";
const routes: typeof EXCEPTIONS_MODULE_HTTP = EXCEPTIONS_MODULE_HTTP;
const files = ["cargo-scope","change-agreements","change-commission-contracts","change-commission-execution","change-commission-results","change-confirmation","change-contract-execution","change-contracts","change-http","changes","claim-contracts","claim-http","claims","client","client-input","context","contracts","deliveries","delivery-confirmation","delivery-proxies","disposition-supersession","emergency","emergency-contracts","emergency-http","fulfillment","http","incident-draft-http","incident-drafts","incidents","non-collection-supervision","uncollected-reverse-source","index","insurance","insurance-contracts","insurance-http","ledger","module","postgres","nest","operations","origin-return","origin-return-contracts","origin-return-receipts","origin-return-release","origin-return-source","ports","project-release-source","reverse-arrangement-contracts","reverse-arrangements","reverse-plan-sources","reverse-return","reverse-return-contracts","reverse-return-execution","reverse-return-receipts","reverse-return-http","reverse-return-nest","service","services"];
const admin = ["reverse-custody.tsx","change-agreement.tsx","change-commissions.tsx","change-contract.tsx","claims.tsx","create.tsx","detail.tsx","delivery-receipt-file.tsx","disposition-replacement.tsx","emergency.tsx","fields.tsx","incident-drafts.tsx","index.tsx","insurance.tsx","proxy-verification.tsx","reverse-arrangement.tsx","reverse-receiving.tsx","reverse-return.tsx","reverse-return-handover.tsx","uncollected-custody.tsx","reverse-station-task.tsx","reverse-transfer-operation.ts","reverse-transfer-source.ts","shared.tsx","supplier-change.tsx"];
export const exceptionsModule: SubdomainModuleContribution<ExceptionsModuleContext, ExceptionsModuleServices, typeof routes> & { readonly id: "waybills-handovers-exceptions" } = {
  id: "waybills-handovers-exceptions", createServices: createExceptionsServices,
  http: routes, serviceHttp: {},
  permissions: [
    { resource: "exceptions", action: "read", name: "读取签收与异常" },
    { resource: "exceptions", action: "manage", name: "办理签收与异常" },
    { resource: "exceptions", action: "confirm", name: "确认签收与处置" }
  ],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined, controllers: [ExceptionsController, ExceptionExecutionController, ReverseReturnController, ReverseCustodyController],
  providers: [{ provide: EXCEPTIONS_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: ExceptionsModuleServices) {
      if (!service.exceptions) throw new Error("原企业服务尚未装配签收异常子域"); return service.exceptions;
    } }, { provide: EXCEPTION_EXECUTION_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: ExceptionExecutionServices) {
      if (!service.transportPlans?.reversePlans || !service.waybills?.reverseTask || !service.handovers?.reverseReceiving
        || !service.handovers.reverseStationTaskPreparation) throw new Error("原同企业逆向执行参加者尚未装配");
      return { transportPlans: service.transportPlans, waybills: service.waybills, handovers: service.handovers };
    } }],
  adminEntry: "admin/exceptions/index.tsx",
  assets: ["src/exceptions/README.md", "admin/transport-plans/reverse-change.tsx", "admin/transport-plans/reverse-proposal.tsx", "admin/transport-plans/reverse-proposal-input.ts", "admin/transport-plans/structure-fields.tsx", ...admin.map(name => `admin/exceptions/${name}`),
    ...["reverse-custody-contracts", "reverse-custody-facts", "reverse-custody", "reverse-custody-http", "reverse-custody-nest", "reverse-plan-change-contracts", "reverse-plan-change-source", "reverse-plan-preparation-contracts", "reverse-plan-preparation", "reverse-plan-proposal-view"].flatMap(name => [`src/exceptions/${name}.ts`, `dist/exceptions/${name}.js`, `dist/exceptions/${name}.d.ts`]),
    ...["reverse-continuation-contracts", "reverse-change-contracts"].flatMap(name => [`src/transport-plans/${name}.ts`, `dist/transport-plans/${name}.js`, `dist/transport-plans/${name}.d.ts`]),
    ...[...files, "execution-http", "execution-nest", "module-http", "sealed-delivery"].flatMap(name => [`src/exceptions/${name}.ts`, `dist/exceptions/${name}.js`, `dist/exceptions/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<ExceptionsModuleContext, ExceptionsModuleServices, typeof routes>;
