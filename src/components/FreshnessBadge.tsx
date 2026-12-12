import { freshnessLevel, verifiedAgeDays } from '../lib/freshness';

interface Props {
  verifiedAt: string;
  now: number;
  example?: boolean | undefined;
  sourceUrl?: string | undefined;
}

export default function FreshnessBadge({ verifiedAt, now, example, sourceUrl }: Props) {
  if (example) {
    return <span class="rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-700">Example data</span>;
  }
  const level = freshnessLevel(verifiedAt, now);
  const age = verifiedAgeDays(verifiedAt, now);
  const cls =
    level === 'fresh'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : level === 'amber'
        ? 'bg-amber-50 text-amber-900 border-amber-300'
        : 'bg-red-50 text-red-800 border-red-200';
  const label =
    level === 'fresh'
      ? `Verified ${verifiedAt}`
      : level === 'amber'
        ? `Verified ${verifiedAt} — re-check carrier`
        : `Stale (${age}d · ${verifiedAt})`;

  return (
    <span class="inline-flex flex-wrap items-center gap-1.5 text-xs">
      <span class={`rounded border px-1.5 py-0.5 ${cls}`} title={`Verified ${age} day(s) ago (${verifiedAt})`}>
        {label}
      </span>
      {sourceUrl && (
        <a
          href={sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="text-slate-600 underline hover:text-slate-900"
        >
          Official Source ↗
        </a>
      )}
    </span>
  );
}
