/**
 * Multi-vertical navigation & roadmap registry.
 *
 * Adding a new comparison vertical (e.g. Home Internet, Cars, Power Stations)
 * post-Gate 1 requires only adding an entry to LIVE_VERTICALS and creating its
 * route directory under src/pages/us/<id>/.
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

export interface RoadmapVertical {
  id: string;
  label: string;
  tagline: string;
  metrics: readonly string[];
  status: string;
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
    label: 'Phones',
    shortLabel: 'Phones',
    href: '/us/wireless/free-phone-calculator/',
    matchPrefix: '/us/wireless/free-phone-calculator/',
    tools: WIRELESS_TOOLS,
  },
];

export const ROADMAP_VERTICALS: readonly RoadmapVertical[] = [
  {
    id: 'home-internet',
    label: 'Home Internet',
    tagline: 'Promo-cliff true 24-month fiber, cable & 5G home broadband costs.',
    metrics: ['12-mo promo cliffs', 'Router & data-cap fees', 'Fiber vs. 5G FWA'],
    status: 'Planned after Wireless',
  },
  {
    id: 'cars',
    label: 'EV vs. Hybrid vs. Gas Cars',
    tagline: '5-year total running cost and exact month-by-month break-even calculator.',
    metrics: ['Local kWh vs. gas rates', 'Depreciation & insurance', 'Break-even year'],
    status: 'Planned vertical',
  },
  {
    id: 'power-stations',
    label: 'Portable Power Stations',
    tagline: 'Outage runtime simulator and true cost per watt-hour across battery cycles.',
    metrics: ['Appliance wattage loads', 'Cost per Wh & LiFePO4 cycles', 'Solar recharge speed'],
    status: 'Planned vertical',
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
