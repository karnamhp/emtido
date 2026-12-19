/**
 * Multi-vertical navigation registry.
 *
 * Adding a new comparison vertical in the future requires only adding an entry
 * to LIVE_VERTICALS and creating its route directory under src/pages/us/<id>/.
 * MUST NOT import affiliates/**.
 */

export interface VerticalTool {
  label: string;
  href: string;
  matchPrefix: string;
  exact?: boolean;
}

export interface LiveVertical {
  id: string;
  label: string;
  shortLabel: string;
  href: string;
  matchPrefix: string;
  exact?: boolean;
  tools: readonly VerticalTool[];
}

const WIRELESS_TOOLS: readonly VerticalTool[] = [
  { label: 'Plans X-Ray', href: '/us/wireless/', matchPrefix: '/us/wireless/', exact: true },
  { label: 'Free Phone Trap', href: '/us/wireless/free-phone-calculator/', matchPrefix: '/us/wireless/free-phone-calculator/' },
  { label: '50-State Taxes', href: '/us/wireless/state-taxes/', matchPrefix: '/us/wireless/state-taxes/' },
  { label: 'Streaming Perks', href: '/us/wireless/streaming-perks/', matchPrefix: '/us/wireless/streaming-perks/' },
  { label: 'Compare Guides', href: '/us/wireless/compare/t-mobile-t-mix-vs-mvnos/', matchPrefix: '/us/wireless/compare/' },
];

export const LIVE_VERTICALS: readonly LiveVertical[] = [
  {
    id: 'wireless',
    label: 'Mobile Plans',
    shortLabel: 'Wireless',
    href: '/us/wireless/',
    matchPrefix: '/us/wireless/',
    tools: WIRELESS_TOOLS,
  },
  {
    id: 'phones',
    label: 'Phone Deals',
    shortLabel: 'Phones',
    href: '/us/wireless/free-phone-calculator/',
    matchPrefix: '/us/wireless/free-phone-calculator/',
    tools: WIRELESS_TOOLS,
  },
];

export function activeVerticalFor(pathname: string): LiveVertical | null {
  if (pathname.startsWith('/us/wireless/free-phone-calculator')) {
    return LIVE_VERTICALS.find((v) => v.id === 'phones') ?? null;
  }
  if (pathname.startsWith('/us/wireless')) {
    return LIVE_VERTICALS.find((v) => v.id === 'wireless') ?? null;
  }
  return null;
}

export function isToolActive(pathname: string, tool: VerticalTool): boolean {
  const norm = pathname.endsWith('/') ? pathname : `${pathname}/`;
  if (tool.exact) return norm === tool.matchPrefix;
  return norm.startsWith(tool.matchPrefix);
}
