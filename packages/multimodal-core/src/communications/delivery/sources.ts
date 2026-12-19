/** 原站内收件关系是候选来源，当前对象/字段、手机号和SMS许可仍逐人核验；不把站内订阅等同短信许可。 */
import type { SmsSources } from "./ports";
export function createMessageSmsSources(input: Omit<SmsSources, "recipientsIn">): SmsSources {
  return { ...input, recipientsIn: (context, event) => context.store.smsDelivery.recipients(event.id) };
}
