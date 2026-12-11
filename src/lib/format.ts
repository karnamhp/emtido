const usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export const usd = (n: number): string => usdFmt.format(n);

/** ISO date (YYYY-MM-DD, UTC) for display; deterministic across locales. */
export const isoDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
