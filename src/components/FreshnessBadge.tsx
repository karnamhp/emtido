import { freshnessLevel, verifiedAgeDays } from '../lib/freshness';

interface Props {
  verifiedAt: string;
  now: number;
  example?: boolean | undefined;
}

export default function FreshnessBadge({ verifiedAt, now, example }: Props) {
  if (example) {
    return <span class="rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-700">Example data</span>;
  }
  const level = freshnessLevel(verifiedAt, now);
  const age = verifiedAgeDays(verifiedAt, now);
  const cls =
    level === 'fresh'
      ? 'bg-emerald-100 text-emerald-800'
      : level === 'amber'
        ? 'bg-amber-100 text-amber-900'
        : 'bg-red-100 text-red-800';
  const label = level === 'fresh' ? `Verified ${age}d ago` : level === 'amber' ? `Re-verifying (${age}d)` : `Stale (${age}d)`;
  return (
    <span class={`rounded px-1.5 py-0.5 text-xs ${cls}`} title={`verified_at ${verifiedAt}`}>
      {label}
    </span>
  );
}
