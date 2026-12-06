/** 仅由受信宿主源码配置；客户关系/权限/行业内容必须来自所属Core正式参加者。 */
import type { ClientAccessPort, ClientContribution } from "@rental-os/platform-client-contracts";
import type { ClientShellProps } from "@rental-os/platform-client-web";
import type { PublicWebsitePage } from "@rental-os/platform-client-web/customer";
export interface PublicCustomerHostConfiguration {
  readonly tenantCode: string;
  readonly namespace: string;
  readonly brand: ClientShellProps["brand"];
  readonly publicPages: readonly PublicWebsitePage[];
  /** 零Core账号入口省略此项。业务Core显式供应当前权威，不能用allowed替身。 */
  readonly customer?: { readonly access: ClientAccessPort; readonly contributions: readonly ClientContribution[];
    readonly pageViews?: ClientShellProps["pageViews"] };
}
