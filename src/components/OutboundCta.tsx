/**
 * The ONLY module in src/** permitted to import affiliates/**.
 * (ESLint: no-restricted-imports + no-restricted-syntax, see eslint.config.js.)
 *
 * It is a leaf: it receives an already-ranked plan and only decides which URL
 * the outbound button points to. It never influences ordering, figures, or
 * eligibility.
 */
import affiliates from '../../affiliates/us/wireless.json';
import { trackEvent } from '../lib/analytics';

interface AffiliateConfig {
  schema_version: number;
  /** Keyed by plan id, falling back to carrier slug. */
  links: Record<string, { url: string } | undefined>;
}

const config = affiliates as AffiliateConfig;

interface Props {
  planId: string;
  carrier: string;
  carrierName: string;
  sourceUrl: string;
  example?: boolean | undefined;
}

export default function OutboundCta({ planId, carrier, carrierName, sourceUrl, example }: Props) {
  if (example) {
    return <span class="text-xs text-slate-500">Example only</span>;
  }
  const affiliate = config.links[planId] ?? config.links[carrier];
  const onOutboundClick = () => {
    trackEvent('outbound_cta_click', {
      carrier,
      plan_id: planId,
      is_affiliate: Boolean(affiliate),
    });
  };
  if (affiliate) {
    return (
      <span class="inline-flex flex-col items-start">
        <a
          href={affiliate.url}
          rel="sponsored noopener noreferrer"
          target="_blank"
          onClick={onOutboundClick}
          class="rounded bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700"
        >
          View at {carrierName}
        </a>
        <a href="/editorial-independence/" class="mt-1 text-[11px] text-slate-500 underline">
          We may earn a commission. It never affects rankings.
        </a>
      </span>
    );
  }
  return (
    <a
      href={sourceUrl}
      rel="noopener noreferrer"
      target="_blank"
      onClick={onOutboundClick}
      class="rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50"
    >
      View at {carrierName}
    </a>
  );
}
