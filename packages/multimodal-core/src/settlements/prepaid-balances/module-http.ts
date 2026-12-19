/** HTTP目录只补静态说明；请求、响应和权限继续使用原预收同源声明。 */
import { PREPAID_BALANCE_HTTP as HTTP } from "./http";
export { bindPrepaidHttpHandlers } from "./http";
export const MULTIMODAL_PREPAID_BALANCE_HTTP = {
  prepaidSurplus: { ...HTTP.prepaidSurplus, summary: "读取原合同预收余款及完整依据" },
  prepaidCarryovers: { ...HTTP.prepaidCarryovers, summary: "读取本合同余款结转方案" },
  prepaidCarryoverOperation: { ...HTTP.prepaidCarryoverOperation, summary: "回读原余款办理收据" },
  prepaidCarryover: { ...HTTP.prepaidCarryover, summary: "读取原结转方案及当前用途余额" },
  prepaidCarryoverHistory: { ...HTTP.prepaidCarryoverHistory, summary: "读取原结转不可变历史" },
  preparePrepaidCarryover: { ...HTTP.preparePrepaidCarryover, summary: "准备原余款双签方案" },
  confirmPrepaidCarryover: { ...HTTP.confirmPrepaidCarryover, summary: "销售财务确认原余款方案" },
  cancelPrepaidCarryover: { ...HTTP.cancelPrepaidCarryover, summary: "撤回尚未执行的原结转方案" },
  carryPrepaidBalance: { ...HTTP.carryPrepaidBalance, summary: "执行双方已确认的原余款结转" },
  usePrepaidBalance: { ...HTTP.usePrepaidBalance, summary: "同主体预收核销后续订单费用" },
  preparePrepaidRefund: { ...HTTP.preparePrepaidRefund, summary: "沿原收款准备退余款草稿" },
  customerPrepaidSurplus: { ...HTTP.customerPrepaidSurplus, summary: "客户读取本方原合同余款" },
  customerPrepaidCarryovers: { ...HTTP.customerPrepaidCarryovers, summary: "客户读取本方结转方案" },
  customerPrepaidCarryoverOperation: { ...HTTP.customerPrepaidCarryoverOperation, summary: "客户回读本方余款原收据" },
  customerPrepaidCarryover: { ...HTTP.customerPrepaidCarryover, summary: "客户读取本方原方案及用途余额" },
  customerPrepaidCarryoverHistory: { ...HTTP.customerPrepaidCarryoverHistory, summary: "客户读取本方结转历史" },
  prepareCustomerPrepaidCarryover: { ...HTTP.prepareCustomerPrepaidCarryover, summary: "客户准备本方余款双签方案" },
  confirmCustomerPrepaidCarryover: { ...HTTP.confirmCustomerPrepaidCarryover, summary: "客户确认本方原余款方案" },
  cancelCustomerPrepaidCarryover: { ...HTTP.cancelCustomerPrepaidCarryover, summary: "客户撤回尚未执行的本方方案" },
  prepareCustomerPrepaidRefund: { ...HTTP.prepareCustomerPrepaidRefund, summary: "客户沿原收款准备本方退余款草稿" }
} as const;
