/**
 * Visual brand colors and crisp monograms for carrier badges.
 * Pure presentation helper — MUST NOT affect ranking or math, MUST NOT import affiliates/**.
 */

export interface CarrierBrand {
  badge: string;
  bg: string;
  text: string;
  ring?: string;
}

const CARRIER_BRANDS: Record<string, CarrierBrand> = {
  verizon: { badge: 'V', bg: '#111111', text: '#FF3B30' },
  att: { badge: 'AT&T', bg: '#009FDB', text: '#FFFFFF' },
  tmobile: { badge: 'T', bg: '#E20074', text: '#FFFFFF' },
  visible: { badge: 'V+', bg: '#1C3BFF', text: '#FFFFFF' },
  'us-mobile': { badge: 'US', bg: '#0F766E', text: '#FFFFFF' },
  'mint-mobile': { badge: 'M', bg: '#16A34A', text: '#FFFFFF' },
  cricket: { badge: 'C', bg: '#65A30D', text: '#FFFFFF' },
  metro: { badge: 'M', bg: '#6B21A8', text: '#FFFFFF' },
  'google-fi': { badge: 'Fi', bg: '#2563EB', text: '#FFFFFF' },
  tello: { badge: 'Te', bg: '#0D9488', text: '#FFFFFF' },
};

export function carrierBrand(carrier: string, carrierName: string): CarrierBrand {
  const found = CARRIER_BRANDS[carrier];
  if (found) return found;
  const initials = carrierName
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return { badge: initials || 'US', bg: '#0F3D3E', text: '#FAF7EE' };
}
