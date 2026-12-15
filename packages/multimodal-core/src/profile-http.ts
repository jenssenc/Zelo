/** 地址/本人资料仅登记模块明确提供的路由，客户受众显式映射到正式Core HTTP合同。 */
import { PROFILE_HTTP, PROFILE_CLIENT_HTTP } from "./customer-profile/http";
type ClientProfileHttp = { [K in keyof typeof PROFILE_CLIENT_HTTP as `self${Capitalize<K>}`]:
  typeof PROFILE_CLIENT_HTTP[K] & { readonly audience: "client" } };
const client: ClientProfileHttp = {
  selfAddressCatalog: { ...PROFILE_CLIENT_HTTP.addressCatalog, audience: "client" },
  selfAddresses: { ...PROFILE_CLIENT_HTTP.addresses, audience: "client" },
  selfAddress: { ...PROFILE_CLIENT_HTTP.address, audience: "client" },
  selfSaveAddress: { ...PROFILE_CLIENT_HTTP.saveAddress, audience: "client" },
  selfChangeAddress: { ...PROFILE_CLIENT_HTTP.changeAddress, audience: "client" },
  selfAddressOperation: { ...PROFILE_CLIENT_HTTP.addressOperation, audience: "client" },
  selfAccount: { ...PROFILE_CLIENT_HTTP.account, audience: "client" },
  selfSaveAccount: { ...PROFILE_CLIENT_HTTP.saveAccount, audience: "client" },
  selfAccountOperation: { ...PROFILE_CLIENT_HTTP.accountOperation, audience: "client" }
};
export const MULTIMODAL_PROFILE_HTTP: typeof PROFILE_HTTP & ClientProfileHttp = { ...PROFILE_HTTP, ...client };
