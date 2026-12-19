/** The composer edits only the next goal's delivery choice. Once admitted,
 * display the original server projection; local preferences cannot alter it. */
import { Select } from '@rental-os/platform-admin/ui';
import { useLocale } from '@rental-os/platform-admin/locale';
import { useOperator } from './OperatorContext';

export function QuoteDeliverableControl() {
  const operator = useOperator(), { locale } = useLocale(), en = locale === 'en-US';
  if (operator.capability.nativeScene !== 'quote_clarification') return null;
  const frame = operator.active.native;
  const editable = !operator.active.running && (!frame && !operator.active.hasOriginal || Boolean(frame?.readyForNext));
  const value = editable ? operator.quoteDeliverable : frame?.turn?.quoteDeliverable;
  return <div className="operator-quote-deliverable">
    <label>{en ? 'Deliverable' : '本次交付'}<Select aria-label={en ? 'Choose the deliverable' : '选择本次交付'}
      value={value} disabled={!editable || !operator.current()}
      placeholder={editable ? en ? 'Choose the outcome' : '明确本次交付结果' : en ? 'Check the original goal' : '按原任务核对交付目标'}
      options={[{ value: 'saved_quote', label: en ? 'Price and save a quote' : '核价并保存报价方案' },
        { value: 'approved_order', label: en ? 'Create an order after approval' : '经审批创建订单' }]}
      onChange={operator.setQuoteDeliverable} /></label>
    <p className="operator-caption">{en ? 'Saved with the goal. Order creation requires a separate review and approval.'
      : '随原目标保存。创建订单仍须审阅原材料并批准。'}</p>
  </div>;
}
