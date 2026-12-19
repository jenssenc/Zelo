/** Display only the amounts and versions retained in the original Core quote. */
import type { AiCoreQuotePreviewResultDraft } from '@rental-os/shared';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { formatAmount, formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';

export function OriginalQuoteSummary({ quote }: { quote: NonNullable<AiCoreQuotePreviewResultDraft['quote']> }) {
  const { t } = useAiManagementLocale();
  return <>
    <dl><dt>{t('报价单号')}</dt><dd>{safeDisplayText(quote.quoteNo, 191)}</dd>
      <dt>{t('应付金额')}</dt><dd>{formatAmount(quote.payableAmount, quote.currency).value} {safeDisplayText(quote.currency, 3)}</dd>
      <dt>{t('应收金额')}</dt><dd>{formatAmount(quote.receivableAmount, quote.currency).value} {safeDisplayText(quote.currency, 3)}</dd>
      <dt>{t('押金')}</dt><dd>{formatAmount(quote.depositAmount, quote.currency).value} {safeDisplayText(quote.currency, 3)}</dd>
      <dt>{t('租期')}</dt><dd>{formatTimestamp(quote.period.startAt).value} → {formatTimestamp(quote.period.endAt).value}</dd>
      <dt>{t('报价有效期')}</dt><dd>{formatTimestamp(quote.expiresAt).value}</dd>
      <dt>{t('规则版本')}</dt><dd>{safeDisplayText(quote.ruleVersion, 191)}</dd>
      <dt>{t('价格版本')}</dt><dd>{safeDisplayText(quote.priceVersion ?? quote.pricingPlanVersion, 191)}</dd>
      <dt>{t('日历版本')}</dt><dd>{safeDisplayText(quote.calendarVersion, 4096)}</dd></dl>
    <ul>{quote.chargeLines.map((line, index) => <li key={index}>{safeDisplayText(line.name, 500)}: {String(line.amount)} {safeDisplayText(quote.currency, 3)}</li>)}</ul>
    <p className="muted">{t('金额和分项来自这张原报价；报价不代表库存锁定、订单批准或付款完成。')}</p>
  </>;
}
