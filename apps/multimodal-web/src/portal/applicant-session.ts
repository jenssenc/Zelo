/** 申请人与原客户会话同寿命。原会话切换后不能用新账号发旧表单，也不回退匿名站点。 */
import { ClientError, clientScopeKey, type ClientLifetime, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

export type ApplicantTransport={http:OrdersClientRequest;session:ClientSessionPort};
export function applicantSession(transport:ApplicantTransport|undefined,key:string) {
  return async (suffix:string,input:Parameters<OrdersClientRequest["request"]>[1],signal?:AbortSignal)=>{
    if(!transport)throw new ClientError("disabled");
    const {session,http}=transport;
    const current=()=>{
      const state=session.getSnapshot();
      return !signal?.aborted && state.status==="authenticated" && clientScopeKey(state.scope)===key;
    };
    const life:ClientLifetime={
      current,assertCurrent(){if(!current())throw new ClientError("stale");},
      onCancel(listener){
        const cancel=()=>{if(!current())listener();};
        const unsubscribe=session.subscribe(cancel);
        signal?.addEventListener("abort",cancel,{once:true});
        cancel();
        return ()=>{unsubscribe();signal?.removeEventListener("abort",cancel);};
      }
    };
    life.assertCurrent();
    const result=await http.request("/my/profile/account-applications"+suffix,input,life);
    life.assertCurrent();
    return result;
  };
}
export type ApplicantSession=ReturnType<typeof applicantSession>;
export function lostApplicant(error:unknown) {
  return error instanceof ClientError && ["denied","anonymous","disabled","stale"].includes(error.code);
}
