/** 短信日志、统一索引、独立收据及审计加入原Native；数据版本准入由根处理，不伪造企业或旧域结果。 */
import { MultimodalError, type Enterprise } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { PostgresSmsRepository } from "./postgres";
import { createSmsOperations } from "./operations";
import type { StoredSmsReceipt } from "./ports";

export function createSmsDeliveryRepository(native: MultimodalSqlTransaction, tenantId: string, writable: boolean,
  original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredSmsReceipt): Promise<void> }): PostgresSmsRepository {
  const operations = createSmsOperations(native, tenantId, writable, {
    enterprise: (current, tenant, id) => {
      if (current !== native || tenant !== tenantId) throw new MultimodalError("denied", "短信企业查询必须参加原事务");
      return original.enterprise(id);
    },
    audit: (current, receipt) => {
      if (current !== native) throw new MultimodalError("denied", "短信审计必须参加原事务");
      return original.audit(receipt);
    }
  });
  return new PostgresSmsRepository(native, tenantId, writable, {
    operation: id => operations.operation(id),
    saveReceipt: receipt => {
      return operations.saveReceipt(receipt);
    }
  });
}
