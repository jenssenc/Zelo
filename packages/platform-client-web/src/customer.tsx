import { ClientError } from "@rental-os/platform-client-contracts";
import { ClientShell, type ClientShellProps } from "./Shell";
export { PublicCustomerWebsite } from "./PublicCustomerWebsite";
export type { PublicCustomerWebsiteProps, PublicWebsitePage } from "./PublicCustomerWebsite";
export { ExternalCustomerAuth, ExternalCustomerAccount, CustomerPhoneVerification, ExternalClientRecoveries, VerifiedPublicAction } from "./ExternalClientForms";
export function CustomerWebsite(props: ClientShellProps) {
  if (props.view.runtime.surface !== "customer-web") throw new ClientError("unavailable");
  return <ClientShell {...props} />;
}
