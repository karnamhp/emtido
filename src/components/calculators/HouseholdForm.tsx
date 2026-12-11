/** Shared household inputs; writes to the page store and mirrors state into the URL. */
import { useEffect, useState } from 'preact/hooks';
import { US_STATE_CODES } from '../../schemas/common';
import type { HouseholdInput } from '../../schemas/household';
import type { Phone } from '../../schemas/phone';
import type { StreamingPerk } from '../../schemas/streaming-perk';
import { buildShareUrl, serializeHousehold } from '../../state/household';
import { useHousehold } from '../hooks';

interface Props {
  initialHousehold: HouseholdInput;
  services: StreamingPerk[];
  phones: Phone[];
}

export default function HouseholdForm({ initialHousehold, services, phones }: Props) {
  const [h, set] = useHousehold(initialHousehold);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    const params = serializeHousehold(h);
    const next = new URL(url.origin + url.pathname);
    for (const [k, v] of params) next.searchParams.set(k, v);
    if (next.toString() !== url.toString()) window.history.replaceState(window.history.state, '', next);
  }, [h]);

  const copy = async () => {
    await navigator.clipboard.writeText(buildShareUrl(window.location.href, h));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const num = (e: Event) => Number((e.currentTarget as HTMLInputElement).value);

  return (
    <form class="grid gap-3 rounded border p-4 text-sm sm:grid-cols-2" onSubmit={(e) => e.preventDefault()}>
      <label class="flex flex-col gap-1">
        Lines
        <input type="number" min={1} max={12} value={h.lines} onInput={(e) => set({ lines: num(e) })} class="rounded border px-2 py-1" />
      </label>
      <label class="flex flex-col gap-1">
        State
        <select value={h.state} onChange={(e) => set({ state: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['state'] })} class="rounded border px-2 py-1">
          {US_STATE_CODES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </label>
      <label class="flex flex-col gap-1">
        Autopay
        <select value={h.autopay} onChange={(e) => set({ autopay: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['autopay'] })} class="rounded border px-2 py-1">
          <option value="none">No autopay</option>
          <option value="ach">Bank account (ACH)</option>
          <option value="debit">Debit card</option>
          <option value="credit">Credit card</option>
        </select>
      </label>
      <label class="flex flex-col gap-1">
        Months to compare
        <input type="number" min={1} max={60} value={h.horizon_months} onInput={(e) => set({ horizon_months: num(e) })} class="rounded border px-2 py-1" />
      </label>
      <label class="flex flex-col gap-1">
        Phone
        <select value={h.phone ?? ''} onChange={(e) => set({ phone: (e.currentTarget as HTMLSelectElement).value || null })} class="rounded border px-2 py-1">
          <option value="">Bring my own phone</option>
          {phones.map((p) => (
            <option key={p.slug} value={p.slug}>{p.maker_name} {p.model_name}</option>
          ))}
        </select>
      </label>
      <fieldset class="flex flex-col gap-1">
        <legend>Streaming you'd pay for anyway</legend>
        {services.map((s) => (
          <label key={s.id} class="flex items-center gap-2">
            <input
              type="checkbox"
              checked={h.wanted_services.includes(s.id)}
              onChange={(e) => {
                const on = (e.currentTarget as HTMLInputElement).checked;
                set({ wanted_services: on ? [...h.wanted_services, s.id] : h.wanted_services.filter((x) => x !== s.id) });
              }}
            />
            {s.name} ({s.tier})
          </label>
        ))}
      </fieldset>
      <div class="sm:col-span-2">
        <button type="button" onClick={copy} class="rounded bg-slate-900 px-3 py-1.5 text-white">
          {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
    </form>
  );
}
