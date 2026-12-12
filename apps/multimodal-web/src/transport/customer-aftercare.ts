/** 货主签收及售后入口共用原客户端；只组合获权读取和原结果槽，业务写入仍由原领域办理。 */
import { createExceptionsClientPort } from "@rental-os/multimodal-core/client-exceptions";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import type { ClientShellProps } from "@rental-os/platform-client-web/customer";
import { createCustomerExceptionsClientPort } from "./customer-exceptions";
import { withCustomerReceiptAuthorityContinuation } from "./authority-continuation";
import { withCustomerEmergencyContinuation } from "./emergency-continuation";
import { withCustomerInsuranceContinuation } from "./insurance-continuation";
import { withCustomerInsuranceCoverage } from "./insurance-coverage";
import { withCustomerClaimInsurance } from "./claim-insurance";
import { withCustomerReceiptAuthorityResult } from "./authority-result";
import { withCustomerIncidentMaterialResult } from "./incident-material-result";
import { withCustomerIncidentReportResult } from "./incident-report-result";
import { withCustomerClaimResult } from "./claim-result";
import { withCustomerChangeResult } from "./change-result";
import { withCustomerInsuranceResult } from "./insurance-result";

const authorities = withCustomerReceiptAuthorityContinuation(createCustomerExceptionsClientPort);
const insurance = withCustomerInsuranceContinuation(authorities);
const coverage = withCustomerInsuranceCoverage(insurance);
const claims = withCustomerClaimInsurance(coverage);
export const createCustomerAftercareClientPort: typeof createExceptionsClientPort = (http, navigation) =>
  withCustomerEmergencyContinuation(claims(http, navigation));

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerAftercareResults(http: OrdersClientRequest, previous: Supplement): Supplement {
  // 原号定位只需原收据及当前对象；可选来源回链不能成为结果恢复的额外前置。
  const authority = withCustomerReceiptAuthorityResult(http, createExceptionsClientPort, previous);
  const material = withCustomerIncidentMaterialResult(http, createExceptionsClientPort, authority);
  const report = withCustomerIncidentReportResult(http, createExceptionsClientPort, material);
  const claim = withCustomerClaimResult(http, createExceptionsClientPort, report);
  const change = withCustomerChangeResult(http, createExceptionsClientPort, claim);
  return withCustomerInsuranceResult(http, createExceptionsClientPort, change);
}
