/**
 * Shown next to Flagship Study prose. The prose cites the immutable snapshot;
 * this banner recomputes the same household against today's data at client
 * runtime and discloses every difference.
 */
import { ENGINE_VERSION, rankPlans } from '../../engines/wireless-tco';
import { isoDate, usd } from '../../lib/format';
import { taxRowFor } from '../../lib/taxes';
import type { Phone } from '../../schemas/phone';
import type { StateWirelessTaxes } from '../../schemas/state-taxes';
import type { StreamingPerk } from '../../schemas/streaming-perk';
import type { StudySnapshot } from '../../schemas/study-snapshot';
import type { WirelessPlan } from '../../schemas/wireless-plan';
import { useClientNow } from '../hooks';

export interface StudyDiff {
  plan_id: string;
  snapshot_rank: number | null;
  live_rank: number | null;
  snapshot_total: number | null;
  live_total: number | null;
}

/** Pure diff between a snapshot's results and live rankings (by plan id). */
export function diffStudy(
  snapshot: StudySnapshot,
  live: { plan_id: string; total_net_of_perks: number }[],
): StudyDiff[] {
  const liveRank = new Map(live.map((r, i) => [r.plan_id, { rank: i + 1, total: r.total_net_of_perks }]));
  const ids = [...new Set([...snapshot.results.map((r) => r.plan_id), ...live.map((r) => r.plan_id)])].sort();
  const diffs: StudyDiff[] = [];
  for (const id of ids) {
    const s = snapshot.results.find((r) => r.plan_id === id);
    const l = liveRank.get(id);
    const d: StudyDiff = {
      plan_id: id,
      snapshot_rank: s?.rank ?? null,
      live_rank: l?.rank ?? null,
      snapshot_total: s?.total_net_of_perks ?? null,
      live_total: l?.total ?? null,
    };
    if (d.snapshot_rank !== d.live_rank || d.snapshot_total !== d.live_total) diffs.push(d);
  }
  return diffs;
}

interface Props {
  snapshot: StudySnapshot;
  plans: WirelessPlan[];
  phones: Phone[];
  perkCatalog: Record<string, StreamingPerk>;
  taxStates: StateWirelessTaxes['states'];
  ssrNow: number;
}

export default function StudyDiffBanner({ snapshot, plans, phones, perkCatalog, taxStates, ssrNow }: Props) {
  const now = useClientNow(ssrNow);
  const h = snapshot.household;
  const phone = phones.find((p) => p.slug === h.phone) ?? null;
  const live = rankPlans(plans, { household: h, taxes: taxRowFor(taxStates, h.state).row, perkCatalog, asOf: now, phone });
  const diffs = diffStudy(snapshot, live);
  const captured = isoDate(Date.parse(snapshot.captured_at));

  return (
    <aside class={`rounded border p-3 text-sm ${diffs.length ? 'border-amber-400 bg-amber-50' : 'border-emerald-300 bg-emerald-50'}`} data-study-diff={diffs.length}>
      <p>
        This study cites snapshot <code>{snapshot.id}</code>, captured {captured} (engine {snapshot.engine_version}).{' '}
        {diffs.length === 0
          ? `Live data as of ${isoDate(now)} matches the snapshot.`
          : `${diffs.length} result(s) differ in live data as of ${isoDate(now)} (engine ${ENGINE_VERSION}):`}
      </p>
      {diffs.length > 0 && (
        <ul class="mt-2 list-disc pl-5">
          {diffs.map((d) => (
            <li key={d.plan_id}>
              <code>{d.plan_id}</code>: rank {d.snapshot_rank ?? '—'} → {d.live_rank ?? '—'}, net{' '}
              {d.snapshot_total === null ? '—' : usd(d.snapshot_total)} → {d.live_total === null ? '—' : usd(d.live_total)}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
