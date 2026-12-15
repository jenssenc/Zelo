/** Shared task labels and search terms do not depend on registered pages. */
import type { CorePageText } from '@rental-os/core-contracts';

export const RENTAL_AGENT_TASK_SOURCE_ID = 'original-agent-tasks';

export const rentalTaskSceneLabels = {
  order_explanation: { default: '订单解释', translations: { 'en-US': 'Order explanation' } },
  opening_diagnosis: { default: '开业诊断', translations: { 'en-US': 'Opening diagnosis' } },
  quote_clarification: { default: '租赁报价', translations: { 'en-US': 'Rental quote' } },
  ordinary_profile_change: { default: '资料修改', translations: { 'en-US': 'Profile change' } },
  'ai.capability.text': { default: '模型能力检测', translations: { 'en-US': 'Model capability check' } },
} satisfies Readonly<Record<string, CorePageText>>;

/** Match all translations so changing the UI language keeps the same cursor filter. */
export function rentalTaskSearchScenes(query: string): string[] {
  const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase();
  const term = normalize(query);
  return term ? Object.entries(rentalTaskSceneLabels).filter(([, label]) =>
    [label.default, ...Object.values(label.translations)].some(name => normalize(name).includes(term)))
    .map(([code]) => code).sort() : [];
}
