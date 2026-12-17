/** Display only the amounts and versions retained in the original Core quote. */
import { Fragment } from 'react';
import type { AiCoreQuotePreviewResultDraft } from '@rental-os/shared';
import { Table } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { formatAmount, formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';

type Quote = NonNullable<AiCoreQuotePreviewResultDraft['quote']>;

/** One safe-text projection is shared by the visible summary and explicit copy. */
export function originalQuoteSummaryContent(quote: Quote, t: (text: string) => string) {
  const currency = safeDisplayText(quote.currency, 3);
  const fields: [string, string][] = [
    [t('报价单号'), safeDisplayText(quote.quoteNo, 191)],
    [t('应付金额'), `${formatAmount(quote.payableAmount, quote.currency).value} ${currency}`],
    [t('应收金额'), `${formatAmount(quote.receivableAmount, quote.currency).value} ${currency}`],
    [t('押金'), `${formatAmount(quote.depositAmount, quote.currency).value} ${currency}`],
    [t('租期'), `${formatTimestamp(quote.period.startAt).value} → ${formatTimestamp(quote.period.endAt).value}`],
    [t('报价有效期'), formatTimestamp(quote.expiresAt).value],
    [t('规则版本'), safeDisplayText(quote.ruleVersion, 191)],
    [t('价格版本'), safeDisplayText(quote.priceVersion ?? quote.pricingPlanVersion, 191)],
    [t('日历版本'), safeDisplayText(quote.calendarVersion, 4096)],
  ];
  const charges = quote.chargeLines.map((line, index) => ({ key: index, name: safeDisplayText(line.name, 500),
    amount: [String(line.amount), currency].filter(Boolean).join(' '),
    sourceVersion: typeof line.sourceVersion === 'string' ? safeDisplayText(line.sourceVersion, 191) : '' }));
  return { fields, charges,
    note: t('金额和分项来自这张原报价；报价不代表库存锁定、订单批准或付款完成。') };
}

export function OriginalQuoteSummary({ quote }: { quote: Quote }) {
  const { t, locale } = useAiManagementLocale(), content = originalQuoteSummaryContent(quote, t);
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  return <>
    <dl>{content.fields.map(([name, value]) => <Fragment key={name}><dt>{name}</dt><dd>{value}</dd></Fragment>)}</dl>
    {content.charges.length > 0 && <section aria-label={label('原报价费用分项', 'Original quote charges')}>
      <Table rowKey="key" pagination={false} sorting={false} dataSource={content.charges} columns={[
        { key: 'name', title: label('费用分项', 'Charge'), render: (_, row) => row.name },
        { key: 'amount', title: label('原金额', 'Original amount'), render: (_, row) => row.amount },
        ...(content.charges.some(row => row.sourceVersion) ? [{ key: 'sourceVersion', title: label('来源版本', 'Source version'),
          render: (_: unknown, row: typeof content.charges[number]) => row.sourceVersion || label('未记录', 'Not recorded') }] : []),
      ]} />
    </section>}
    <p className="muted">{content.note}</p>
  </>;
}
