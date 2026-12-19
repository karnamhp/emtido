/**
 * Auto true-cost engine for the US Auto Buying & 5-Year True Cost X-Ray
 * vertical (/us/auto/). Three X-Rays:
 *
 *   1. computeOutTheDoor          Out-the-door price, sales tax, trade-in credit and dealer-fee X-Ray
 *   2. compareAcquisitionPaths    Cash vs finance + rebate vs promo APR vs lease (or lease-then-buyout)
 *   3. compareVehiclesFiveYearTco EV vs hybrid vs gas true cost of ownership, year by year
 *
 * PURE and DETERMINISTIC: no I/O, no Date.now(), no randomness, no network, no
 * AI, no globals. The same inputs always produce identical outputs. Money
 * flows are integer cents and are converted to dollars only at the boundary;
 * growth factors (opportunity cost) are floats, rounded to whole cents once.
 *
 * Every state rule, energy price and vehicle figure arrives as a typed
 * argument. Nothing here hardcodes a state tax rate or a vehicle price.
 *
 * This module MUST NOT import anything from affiliates/** (enforced by ESLint
 * and tests/ranking-invariance.test.ts).
 */
import type { UsStateCode } from '../schemas/common';
import type {
  AcquisitionHorizonMonths,
  AutoPowertrain,
  AutoVehicle,
  LeaseTaxMethod,
  StateAutoRuleRow,
  StateEnergyRateRow,
  TradeInCreditRule,
} from '../schemas/auto';
import { RESIDUAL_YEAR_KEYS } from '../schemas/auto';

export const AUTO_ENGINE_VERSION = '0.1.0';

// ---------------------------------------------------------------------------
// Money helpers (integer cents)
// ---------------------------------------------------------------------------

/** Round half away from zero (Math.round rounds -0.5 toward +∞). */
const roundHalfAway = (x: number): number => (x < 0 ? -Math.round(-x) : Math.round(x));
const toCents = (usd: number): number => roundHalfAway(usd * 100);
const toUsd = (cents: number): number => cents / 100 + 0; // `+ 0` normalizes -0 to 0
/** Percentage of an amount in cents, rounded half away from zero. */
const pctOf = (cents: number, pct: number): number => roundHalfAway((cents * pct) / 100);
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
/** Round a percentage to 4 decimals so 7.25 + 2.5 never prints as 9.750000000000002. */
const roundPct = (pct: number): number => Math.round(pct * 1e4) / 1e4;

/** Split `total` cents into `n` near-equal parts; earlier parts absorb the remainder. Parts sum to `total`. */
export function splitCents(total: number, n: number): number[] {
  if (!Number.isInteger(n) || n <= 0) return [];
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const base = Math.floor(abs / n);
  const rem = abs - base * n;
  return Array.from({ length: n }, (_, i) => sign * (base + (i < rem ? 1 : 0)) + 0);
}

function assertMoney(name: string, v: number): void {
  if (!Number.isFinite(v) || v < 0) throw new RangeError(`${name} must be a finite number >= 0 (got ${v})`);
}
function assertRange(name: string, v: number, min: number, max: number): void {
  if (!Number.isFinite(v) || v < min || v > max) throw new RangeError(`${name} must be between ${min} and ${max} (got ${v})`);
}
function assertInt(name: string, v: number, min: number, max: number): void {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`${name} must be an integer between ${min} and ${max} (got ${v})`);
}

// ---------------------------------------------------------------------------
// Loans and the time value of money
// ---------------------------------------------------------------------------

export interface AmortizationRow {
  /** 1-based payment number (paid at the end of month `month`). */
  month: number;
  payment_usd: number;
  interest_usd: number;
  principal_usd: number;
  balance_after_usd: number;
}

interface LoanRowCents {
  payment: number;
  interest: number;
  principal: number;
  balance: number;
}

interface LoanCents {
  principal: number;
  /** Level monthly payment (the final payment absorbs rounding). */
  payment: number;
  rows: LoanRowCents[];
}

/**
 * Standard amortization. Level payment P·i / (1 − (1 + i)^−n) with i = APR/1200
 * (P / n at 0% APR), rounded to cents; monthly interest is rounded to cents and
 * the final payment clears the remaining balance exactly.
 */
function amortizeCents(principal: number, aprPct: number, termMonths: number): LoanCents {
  if (principal <= 0) return { principal: 0, payment: 0, rows: [] };
  const i = aprPct / 1200;
  const payment = i === 0 ? Math.round(principal / termMonths) : Math.round((principal * i) / (1 - (1 + i) ** -termMonths));
  const rows: LoanRowCents[] = [];
  let balance = principal;
  for (let k = 1; k <= termMonths; k++) {
    const interest = Math.round(balance * i);
    const principalPart = k === termMonths ? balance : Math.min(balance, payment - interest);
    balance -= principalPart;
    rows.push({ payment: principalPart + interest, interest, principal: principalPart, balance });
  }
  return { principal, payment, rows };
}

/** Public amortization schedule (dollars). */
export function amortizationSchedule(principalUsd: number, aprPct: number, termMonths: number): AmortizationRow[] {
  assertMoney('principalUsd', principalUsd);
  assertRange('aprPct', aprPct, 0, 100);
  assertInt('termMonths', termMonths, 1, 120);
  return amortizeCents(toCents(principalUsd), aprPct, termMonths).rows.map((r, idx) => ({
    month: idx + 1,
    payment_usd: toUsd(r.payment),
    interest_usd: toUsd(r.interest),
    principal_usd: toUsd(r.principal),
    balance_after_usd: toUsd(r.balance),
  }));
}

/** Level monthly loan payment in dollars (standard amortization formula, rounded to cents). */
export function monthlyLoanPaymentUsd(principalUsd: number, aprPct: number, termMonths: number): number {
  assertMoney('principalUsd', principalUsd);
  assertRange('aprPct', aprPct, 0, 100);
  assertInt('termMonths', termMonths, 1, 120);
  return toUsd(amortizeCents(toCents(principalUsd), aprPct, termMonths).payment);
}

/** Lease money factor → equivalent APR (money factor × 2400), rounded to 4 decimals. */
export function equivalentLeaseAprPct(moneyFactor: number): number {
  assertRange('moneyFactor', moneyFactor, 0, 1);
  return roundPct(moneyFactor * 2400);
}

/**
 * Foregone growth on cash flows, valued at `horizon` months.
 * cashflows[t] is cents paid at the end of month t (t = 0 is signing day);
 * each dollar paid at t would otherwise have compounded monthly at
 * opportunityAprPct / 12 until the horizon. Inflows (negative) earn growth.
 */
function opportunityCostCents(cashflows: readonly number[], horizon: number, opportunityAprPct: number): number {
  const r = opportunityAprPct / 1200;
  if (r === 0) return 0;
  let total = 0;
  cashflows.forEach((c, t) => {
    if (c !== 0 && t <= horizon) total += c * ((1 + r) ** (horizon - t) - 1);
  });
  return roundHalfAway(total);
}

// ---------------------------------------------------------------------------
// X-Ray 1: Out-the-door price and dealer-fee X-Ray
// ---------------------------------------------------------------------------

export interface OtdInput {
  /** Negotiated selling price before destination, fees, tax, rebates and trade-in. */
  vehicle_price_usd: number;
  destination_fee_usd: number;
  /** Default 0. */
  trade_in_value_usd?: number;
  /** Loan balance still owed on the trade-in. Default 0. */
  trade_in_payoff_usd?: number;
  /** Default 0. */
  manufacturer_rebate_usd?: number;
  /**
   * True when the state taxes the price AFTER the rebate. Many states tax the
   * pre-rebate price, so the default is false (conservative: more tax).
   */
  rebate_reduces_taxable_base?: boolean;
  dealer_doc_fee_usd: number;
  /** Paint protection, nitrogen, VIN etching and similar. Default 0. Treated as taxable. */
  dealer_addons_usd?: number;
  /** Title, registration and plates (not taxed). */
  title_reg_usd: number;
  state: UsStateCode;
  /** Exact local vehicle tax rate (%), replacing the state's average local rate. */
  local_tax_override_pct?: number | null;
  /** Default 0. */
  down_payment_usd?: number;
}

export type OtdWarning =
  | 'doc_fee_exceeds_state_cap'
  | 'doc_fee_uncapped_state'
  | 'doc_fee_above_state_typical'
  | 'dealer_addons_included'
  | 'trade_in_no_tax_credit'
  | 'trade_in_credit_capped'
  | 'negative_trade_in_equity'
  | 'vehicle_tax_cap_applied'
  | 'rebate_does_not_reduce_tax'
  | 'down_payment_exceeds_amount_due';

export interface OtdResult {
  state: UsStateCode;
  /** state_vehicle_tax_pct + (local_tax_override_pct ?? avg_local_vehicle_tax_pct). */
  effective_tax_pct: number;
  trade_in_credit_rule: TradeInCreditRule;
  /** Dollars of trade-in value subtracted from the taxable base. */
  trade_in_tax_deduction_usd: number;
  taxable_base_usd: number;
  sales_tax_uncapped_usd: number;
  sales_tax_usd: number;
  vehicle_tax_cap_applied: boolean;
  /** Tax dollars the trade-in saved versus buying with no trade-in. */
  trade_in_tax_savings_usd: number;
  /** Extra tax paid versus a full trade-in credit state (0 where the credit is full). */
  trade_in_tax_penalty_vs_full_usd: number;
  doc_fee_usd: number;
  doc_fee_cap_usd: number | null;
  /** Dollars of doc fee above the statutory cap (0 when within the cap or uncapped). */
  doc_fee_over_cap_usd: number;
  /** Dollars of doc fee above the state's typical doc fee. */
  doc_fee_over_typical_usd: number;
  dealer_addons_usd: number;
  /** Doc fee + dealer add-ons. */
  dealer_fees_usd: number;
  title_reg_usd: number;
  /** Price + destination + doc fee + add-ons + sales tax + title/registration, before rebate, trade-in and down payment. */
  otd_total_usd: number;
  manufacturer_rebate_usd: number;
  /** trade_in_value − trade_in_payoff (negative when upside down). */
  trade_in_equity_usd: number;
  /** otd_total − rebate − trade-in equity (what is owed before any down payment). */
  amount_due_before_down_payment_usd: number;
  down_payment_applied_usd: number;
  /** What is left to finance or pay after rebate, trade-in equity and down payment. Never negative. */
  net_amount_to_finance_or_pay_usd: number;
  /** Positive when rebate + trade-in equity exceed the out-the-door total. */
  cash_back_to_buyer_usd: number;
  warnings: OtdWarning[];
}

interface OtdCents {
  effectivePct: number;
  tradeDeduction: number;
  taxableBase: number;
  taxUncapped: number;
  tax: number;
  capApplied: boolean;
  tradeSavings: number;
  tradePenalty: number;
  doc: number;
  docOverCap: number;
  docOverTypical: number;
  addons: number;
  titleReg: number;
  otdTotal: number;
  rebate: number;
  equity: number;
  amountDue: number;
  downApplied: number;
  net: number;
  cashBack: number;
  warnings: OtdWarning[];
}

function validateRule(rule: StateAutoRuleRow): void {
  assertRange('state_vehicle_tax_pct', rule.state_vehicle_tax_pct, 0, 100);
  assertRange('avg_local_vehicle_tax_pct', rule.avg_local_vehicle_tax_pct, 0, 100);
}

function effectiveTaxPct(rule: StateAutoRuleRow, localOverride: number | null | undefined): number {
  return roundPct(rule.state_vehicle_tax_pct + (localOverride ?? rule.avg_local_vehicle_tax_pct));
}

/** Vehicle sales tax in cents for a taxable base, honoring the state's dollar cap. */
function vehicleTaxCents(baseCents: number, pct: number, rule: StateAutoRuleRow): { tax: number; uncapped: number; capped: boolean } {
  const uncapped = pctOf(Math.max(0, baseCents), pct);
  if (rule.vehicle_tax_cap_usd === null) return { tax: uncapped, uncapped, capped: false };
  const cap = toCents(rule.vehicle_tax_cap_usd);
  return uncapped > cap ? { tax: cap, uncapped, capped: true } : { tax: uncapped, uncapped, capped: false };
}

function tradeInDeductionCents(tradeValue: number, rule: StateAutoRuleRow): number {
  switch (rule.trade_in_credit) {
    case 'full':
      return tradeValue;
    case 'none':
      return 0;
    case 'capped':
      return Math.min(tradeValue, toCents(rule.trade_in_credit_cap_usd ?? 0));
  }
}

function computeOtdCents(input: OtdInput, rule: StateAutoRuleRow): OtdCents {
  validateRule(rule);
  assertMoney('vehicle_price_usd', input.vehicle_price_usd);
  assertMoney('destination_fee_usd', input.destination_fee_usd);
  assertMoney('dealer_doc_fee_usd', input.dealer_doc_fee_usd);
  assertMoney('title_reg_usd', input.title_reg_usd);
  const tradeValueUsd = input.trade_in_value_usd ?? 0;
  const tradePayoffUsd = input.trade_in_payoff_usd ?? 0;
  const rebateUsd = input.manufacturer_rebate_usd ?? 0;
  const addonsUsd = input.dealer_addons_usd ?? 0;
  const downUsd = input.down_payment_usd ?? 0;
  assertMoney('trade_in_value_usd', tradeValueUsd);
  assertMoney('trade_in_payoff_usd', tradePayoffUsd);
  assertMoney('manufacturer_rebate_usd', rebateUsd);
  assertMoney('dealer_addons_usd', addonsUsd);
  assertMoney('down_payment_usd', downUsd);
  if (input.local_tax_override_pct !== undefined && input.local_tax_override_pct !== null) {
    assertRange('local_tax_override_pct', input.local_tax_override_pct, 0, 100);
  }

  const price = toCents(input.vehicle_price_usd);
  const dest = toCents(input.destination_fee_usd);
  const doc = toCents(input.dealer_doc_fee_usd);
  const addons = toCents(addonsUsd);
  const titleReg = toCents(input.title_reg_usd);
  const tradeValue = toCents(tradeValueUsd);
  const tradePayoff = toCents(tradePayoffUsd);
  const rebate = toCents(rebateUsd);
  const down = toCents(downUsd);
  const rebateDeduction = input.rebate_reduces_taxable_base === true ? rebate : 0;

  const pct = effectiveTaxPct(rule, input.local_tax_override_pct);
  const tradeDeduction = tradeInDeductionCents(tradeValue, rule);
  const gross = price + dest + doc + addons;
  const taxableBase = Math.max(0, gross - tradeDeduction - rebateDeduction);
  const { tax, uncapped, capped } = vehicleTaxCents(taxableBase, pct, rule);

  const taxNoTrade = vehicleTaxCents(Math.max(0, gross - rebateDeduction), pct, rule).tax;
  const taxFullCredit = vehicleTaxCents(Math.max(0, gross - tradeValue - rebateDeduction), pct, rule).tax;

  const docCap = rule.doc_fee_cap_usd === null ? null : toCents(rule.doc_fee_cap_usd);
  const docOverCap = docCap === null ? 0 : Math.max(0, doc - docCap);
  const docOverTypical = Math.max(0, doc - toCents(rule.typical_doc_fee_usd));

  const otdTotal = gross + tax + titleReg;
  const equity = tradeValue - tradePayoff;
  const amountDue = otdTotal - rebate - equity;
  const downApplied = amountDue > 0 ? Math.min(down, amountDue) : 0;
  const net = Math.max(0, amountDue - downApplied);
  const cashBack = amountDue < 0 ? -amountDue : 0;

  const warnings: OtdWarning[] = [];
  if (docOverCap > 0) warnings.push('doc_fee_exceeds_state_cap');
  if (docCap === null && doc > 0) warnings.push('doc_fee_uncapped_state');
  if (docOverTypical > 0) warnings.push('doc_fee_above_state_typical');
  if (addons > 0) warnings.push('dealer_addons_included');
  if (tradeValue > 0 && rule.trade_in_credit === 'none') warnings.push('trade_in_no_tax_credit');
  if (rule.trade_in_credit === 'capped' && tradeValue > tradeDeduction) warnings.push('trade_in_credit_capped');
  if (equity < 0) warnings.push('negative_trade_in_equity');
  if (capped) warnings.push('vehicle_tax_cap_applied');
  if (rebate > 0 && rebateDeduction === 0) warnings.push('rebate_does_not_reduce_tax');
  if (down > downApplied) warnings.push('down_payment_exceeds_amount_due');

  return {
    effectivePct: pct,
    tradeDeduction,
    taxableBase,
    taxUncapped: uncapped,
    tax,
    capApplied: capped,
    tradeSavings: taxNoTrade - tax,
    tradePenalty: tax - taxFullCredit,
    doc,
    docOverCap,
    docOverTypical,
    addons,
    titleReg,
    otdTotal,
    rebate,
    equity,
    amountDue,
    downApplied,
    net,
    cashBack,
    warnings,
  };
}

function otdToResult(input: OtdInput, rule: StateAutoRuleRow, c: OtdCents): OtdResult {
  return {
    state: input.state,
    effective_tax_pct: c.effectivePct,
    trade_in_credit_rule: rule.trade_in_credit,
    trade_in_tax_deduction_usd: toUsd(c.tradeDeduction),
    taxable_base_usd: toUsd(c.taxableBase),
    sales_tax_uncapped_usd: toUsd(c.taxUncapped),
    sales_tax_usd: toUsd(c.tax),
    vehicle_tax_cap_applied: c.capApplied,
    trade_in_tax_savings_usd: toUsd(c.tradeSavings),
    trade_in_tax_penalty_vs_full_usd: toUsd(c.tradePenalty),
    doc_fee_usd: toUsd(c.doc),
    doc_fee_cap_usd: rule.doc_fee_cap_usd,
    doc_fee_over_cap_usd: toUsd(c.docOverCap),
    doc_fee_over_typical_usd: toUsd(c.docOverTypical),
    dealer_addons_usd: toUsd(c.addons),
    dealer_fees_usd: toUsd(c.doc + c.addons),
    title_reg_usd: toUsd(c.titleReg),
    otd_total_usd: toUsd(c.otdTotal),
    manufacturer_rebate_usd: toUsd(c.rebate),
    trade_in_equity_usd: toUsd(c.equity),
    amount_due_before_down_payment_usd: toUsd(c.amountDue),
    down_payment_applied_usd: toUsd(c.downApplied),
    net_amount_to_finance_or_pay_usd: toUsd(c.net),
    cash_back_to_buyer_usd: toUsd(c.cashBack),
    warnings: c.warnings,
  };
}

/**
 * Out-the-door (OTD) and dealer-fee X-Ray.
 *
 *   effective_tax_pct = state_vehicle_tax_pct + (local_tax_override_pct ?? avg_local_vehicle_tax_pct)
 *   trade-in deduction = full → trade value; none → 0; capped → min(trade value, cap)
 *   taxable_base = max(0, price + destination + doc fee + add-ons − trade-in deduction − (rebate if it reduces the base))
 *   sales_tax = min(taxable_base × effective_tax_pct / 100, vehicle_tax_cap_usd) (uncapped when the cap is null)
 */
export function computeOutTheDoor(input: OtdInput, stateRule: StateAutoRuleRow): OtdResult {
  return otdToResult(input, stateRule, computeOtdCents(input, stateRule));
}

// ---------------------------------------------------------------------------
// X-Ray 2: Cash vs finance vs promo APR vs lease
// ---------------------------------------------------------------------------

export interface AcquisitionInput {
  /** OTD inputs shared by every path. Its down_payment_usd is ignored; the top-level down_payment_usd is used. */
  otd_inputs: OtdInput;
  horizon_months: AcquisitionHorizonMonths;
  /** Down payment for the finance paths (the cash path pays everything up front). */
  down_payment_usd: number;
  /** What cash would earn elsewhere (HYSA or investment), APR %, compounded monthly. */
  opportunity_cost_apr_pct: number;
  standard_loan_apr_pct: number;
  loan_term_months: number;
  promo_apr_pct: number;
  /** Promo APRs are often limited to shorter terms. Default loan_term_months. */
  promo_loan_term_months?: number;
  /** Extra rebate available to cash and standard-finance buyers but forfeited with the promo APR. */
  cash_rebate_if_skipping_promo_usd: number;
  /** MSRP the lease residual is a percentage of. */
  msrp_usd: number;
  /** Default 36. */
  lease_term_months?: number;
  lease_money_factor: number;
  lease_residual_pct_of_msrp: number;
  /** Capitalized into the lease. */
  lease_acquisition_fee_usd: number;
  /** Charged when the car is returned (waived on buyout). */
  lease_disposition_fee_usd: number;
  lease_annual_mileage_limit: number;
  planned_annual_miles: number;
  lease_excess_mileage_fee_per_mile: number;
  /** Cash paid at signing to lower the capitalized cost. Default 0. */
  lease_cap_cost_reduction_usd?: number;
  /** Lease-specific manufacturer cash (lowers the capitalized cost). Default 0. Purchase rebates are NOT applied to the lease. */
  lease_cash_incentive_usd?: number;
  /** Purchase-option fee charged at a lease buyout. Default 0. */
  lease_purchase_option_fee_usd?: number;
  /** Market value of the car at the horizon (the asset you keep on the purchase and buyout paths). */
  expected_resale_value_at_horizon_usd: number;
}

export type AcquisitionPathId = 'cash' | 'finance_rebate' | 'promo_apr' | 'lease';
export const ACQUISITION_PATH_ORDER: readonly AcquisitionPathId[] = ['cash', 'finance_rebate', 'promo_apr', 'lease'];

export type LeaseEndAction = 'return' | 'buyout' | 'early_termination';

export interface LeaseDetails {
  term_months: number;
  money_factor: number;
  equivalent_apr_pct: number;
  tax_method: LeaseTaxMethod;
  gross_cap_cost_usd: number;
  cap_cost_reduction_usd: number;
  adjusted_cap_cost_usd: number;
  residual_value_usd: number;
  /** (adjusted cap cost − residual) / term. */
  depreciation_fee_usd: number;
  /** (adjusted cap cost + residual) × money factor. */
  rent_charge_usd: number;
  base_monthly_payment_usd: number;
  monthly_tax_usd: number;
  monthly_payment_with_tax_usd: number;
  /** Lease tax collected at signing (upfront tax methods, tax on cash cap-cost reduction, or capped states). */
  upfront_tax_usd: number;
  due_at_signing_usd: number;
  excess_miles: number;
  excess_mileage_penalty_usd: number;
  disposition_fee_usd: number;
  end_action: LeaseEndAction;
  /** Residual + purchase-option fee + any tax on the buyout, financed at the standard APR. */
  buyout_price_usd: number | null;
  buyout_monthly_payment_usd: number | null;
  /** Lease payments still owed when the horizon ends before the lease does. */
  remaining_obligation_usd: number;
}

export interface AcquisitionPath {
  id: AcquisitionPathId;
  label: string;
  /** Cash at signing (month 0). */
  upfront_cash_usd: number;
  /** Regular monthly payment (0 for cash; lease payment including any monthly tax). */
  monthly_payment_usd: number;
  amount_financed_usd: number;
  /** Loan APR, or the lease's equivalent APR. */
  apr_pct: number;
  /** Loan interest (or lease rent charges plus buyout-loan interest) through the horizon. */
  interest_or_rent_charges_usd: number;
  taxes_usd: number;
  /** Doc fee, add-ons, title/registration and lease fees/penalties. */
  fees_usd: number;
  rebate_applied_usd: number;
  /** Loan balance paid off at the horizon (0 when the loan ends first). */
  payoff_at_horizon_usd: number;
  /** Sum of all cash paid from signing to the horizon. */
  out_of_pocket_total_usd: number;
  /** Growth the cash would have earned at opportunity_cost_apr_pct until the horizon. */
  opportunity_cost_usd: number;
  /** Market value of what you own at the horizon (0 for a returned lease). */
  ending_value_usd: number;
  /** out_of_pocket_total + opportunity_cost − ending_value. Ranking key. */
  true_net_cost_usd: number;
  /** Cash paid at the end of each month, index 0 (signing) .. horizon. */
  cashflows_usd: number[];
  lease: LeaseDetails | null;
}

export type RebateVsPromoWinner = 'rebate' | 'promo_apr' | 'tie';

export interface AcquisitionComparison {
  horizon_months: AcquisitionHorizonMonths;
  /** OTD for the cash and standard-finance paths (includes the skip-promo rebate). */
  otd_with_rebate: OtdResult;
  /** OTD for the promo-APR path (skip-promo rebate forfeited). */
  otd_with_promo: OtdResult;
  /** All four paths, cheapest true net cost first. */
  paths: AcquisitionPath[];
  winner_id: AcquisitionPathId;
  savings_vs_worst_usd: number;
  /** Answers "0% APR or cash back?" over this horizon. */
  rebate_vs_promo_apr_winner: RebateVsPromoWinner;
  /** finance_rebate true cost − promo_apr true cost (positive = the promo APR saves this much). */
  promo_apr_delta_usd: number;
  /** Smallest skip-promo rebate at which taking the rebate costs no more than the promo APR (null if none within the amount financed). */
  rebate_breakeven_usd: number | null;
  equivalent_lease_apr_pct: number;
  warnings: string[];
}

interface PathCents {
  id: AcquisitionPathId;
  label: string;
  cashflows: number[];
  monthlyPayment: number;
  financed: number;
  aprPct: number;
  interest: number;
  taxes: number;
  fees: number;
  rebate: number;
  payoff: number;
  endingValue: number;
  lease: LeaseDetails | null;
}

function finishPath(p: PathCents, horizon: number, oppAprPct: number): AcquisitionPath & { trueCents: number } {
  const outOfPocket = sum(p.cashflows);
  const opp = opportunityCostCents(p.cashflows, horizon, oppAprPct);
  const trueCents = outOfPocket + opp - p.endingValue;
  return {
    id: p.id,
    label: p.label,
    upfront_cash_usd: toUsd(p.cashflows[0] ?? 0),
    monthly_payment_usd: toUsd(p.monthlyPayment),
    amount_financed_usd: toUsd(p.financed),
    apr_pct: p.aprPct,
    interest_or_rent_charges_usd: toUsd(p.interest),
    taxes_usd: toUsd(p.taxes),
    fees_usd: toUsd(p.fees),
    rebate_applied_usd: toUsd(p.rebate),
    payoff_at_horizon_usd: toUsd(p.payoff),
    out_of_pocket_total_usd: toUsd(outOfPocket),
    opportunity_cost_usd: toUsd(opp),
    ending_value_usd: toUsd(p.endingValue),
    true_net_cost_usd: toUsd(trueCents),
    cashflows_usd: p.cashflows.map(toUsd),
    lease: p.lease,
    trueCents,
  };
}

/** Adds loan payments (end of month, starting after `startMonth`) and a payoff at the horizon to `cashflows`. */
function applyLoan(cashflows: number[], loan: LoanCents, startMonth: number, horizon: number): { interest: number; payoff: number } {
  let interest = 0;
  let payoff = 0;
  loan.rows.forEach((row, idx) => {
    const month = startMonth + idx + 1;
    if (month <= horizon) {
      cashflows[month] = (cashflows[month] ?? 0) + row.payment;
      interest += row.interest;
      if (month === horizon) payoff = row.balance;
    }
  });
  if (payoff > 0) cashflows[horizon] = (cashflows[horizon] ?? 0) + payoff;
  return { interest, payoff };
}

function purchasePathCents(
  id: 'cash' | 'finance_rebate' | 'promo_apr',
  label: string,
  otd: OtdCents,
  downCents: number,
  aprPct: number,
  termMonths: number,
  horizon: number,
  resaleCents: number,
): PathCents {
  const cashflows = new Array<number>(horizon + 1).fill(0);
  const fees = otd.doc + otd.addons + otd.titleReg;
  if (id === 'cash' || otd.amountDue <= 0) {
    cashflows[0] = otd.amountDue;
    return {
      id, label, cashflows, monthlyPayment: 0, financed: 0, aprPct: id === 'cash' ? 0 : aprPct, interest: 0,
      taxes: otd.tax, fees, rebate: otd.rebate, payoff: 0, endingValue: resaleCents, lease: null,
    };
  }
  const down = Math.min(downCents, otd.amountDue);
  const principal = otd.amountDue - down;
  cashflows[0] = down;
  const loan = amortizeCents(principal, aprPct, termMonths);
  const { interest, payoff } = applyLoan(cashflows, loan, 0, horizon);
  return {
    id, label, cashflows, monthlyPayment: loan.payment, financed: principal, aprPct, interest,
    taxes: otd.tax, fees, rebate: otd.rebate, payoff, endingValue: resaleCents, lease: null,
  };
}

function leasePathCents(input: AcquisitionInput, rule: StateAutoRuleRow, horizon: number): { path: PathCents; warnings: string[] } {
  const o = input.otd_inputs;
  const warnings: string[] = [];
  const term = input.lease_term_months ?? 36;
  const mf = input.lease_money_factor;
  const method: LeaseTaxMethod = rule.lease_tax_method ?? 'monthly_payment';
  const pct = effectiveTaxPct(rule, o.local_tax_override_pct);

  const price = toCents(o.vehicle_price_usd);
  const dest = toCents(o.destination_fee_usd);
  const addons = toCents(o.dealer_addons_usd ?? 0);
  const doc = toCents(o.dealer_doc_fee_usd);
  const titleReg = toCents(o.title_reg_usd);
  const equity = toCents(o.trade_in_value_usd ?? 0) - toCents(o.trade_in_payoff_usd ?? 0);
  const acqFee = toCents(input.lease_acquisition_fee_usd);
  const capReductionCash = toCents(input.lease_cap_cost_reduction_usd ?? 0);
  const incentive = toCents(input.lease_cash_incentive_usd ?? 0);
  const residual = pctOf(toCents(input.msrp_usd), input.lease_residual_pct_of_msrp);

  const grossCap = price + dest + addons + acqFee + Math.max(0, -equity);
  const reduction = capReductionCash + incentive + Math.max(0, equity);
  if (reduction > grossCap) warnings.push('lease_cap_reduction_exceeds_cap_cost');
  const adjCap = Math.max(0, grossCap - reduction);
  if (residual > adjCap) warnings.push('lease_residual_exceeds_cap_cost');

  const depFee = Math.max(0, roundHalfAway((adjCap - residual) / term));
  const rent = roundHalfAway((adjCap + residual) * mf);
  const base = depFee + rent;

  let monthlyTax = method === 'monthly_payment' ? pctOf(base, pct) : 0;
  let upfrontTax =
    method === 'monthly_payment'
      ? pctOf(capReductionCash, pct)
      : method === 'upfront_total_payments'
        ? pctOf(base * term + capReductionCash, pct)
        : computeOtdCents({ ...o, manufacturer_rebate_usd: 0, down_payment_usd: 0 }, rule).tax;
  if (rule.vehicle_tax_cap_usd !== null) {
    // Capped states: the (capped) lease tax is collected once, at signing.
    const total = upfrontTax + monthlyTax * term;
    upfrontTax = Math.min(total, toCents(rule.vehicle_tax_cap_usd));
    monthlyTax = 0;
  }
  const payment = base + monthlyTax;

  const cashflows = new Array<number>(horizon + 1).fill(0);
  const dueAtSigningExtras = capReductionCash + doc + titleReg + upfrontTax;
  cashflows[0] = dueAtSigningExtras;
  // Lease payments are due in advance: payment k at the end of month k − 1.
  const paymentsInHorizon = Math.min(term, horizon);
  for (let k = 1; k <= paymentsInHorizon; k++) cashflows[k - 1] = (cashflows[k - 1] ?? 0) + payment;

  const overMilesPerYear = Math.max(0, input.planned_annual_miles - input.lease_annual_mileage_limit);
  const disposition = toCents(input.lease_disposition_fee_usd);
  const perMile = toCents(input.lease_excess_mileage_fee_per_mile);

  let endAction: LeaseEndAction;
  let excessMiles = 0;
  let penalty = 0;
  let dispositionCharged = 0;
  let remaining = 0;
  let buyoutPrice: number | null = null;
  let buyoutPayment: number | null = null;
  let buyoutTax = 0;
  let buyoutInterest = 0;
  let payoff = 0;
  let endingValue = 0;
  let optionFee = 0;

  if (horizon === term) {
    endAction = 'return';
    excessMiles = Math.round((overMilesPerYear * term) / 12);
    penalty = excessMiles * perMile;
    dispositionCharged = disposition;
    cashflows[term] = (cashflows[term] ?? 0) + penalty + dispositionCharged;
  } else if (horizon < term) {
    endAction = 'early_termination';
    warnings.push('lease_term_exceeds_horizon');
    remaining = (term - horizon) * payment;
    excessMiles = Math.round((overMilesPerYear * horizon) / 12);
    penalty = excessMiles * perMile;
    dispositionCharged = disposition;
    cashflows[horizon] = (cashflows[horizon] ?? 0) + remaining + penalty + dispositionCharged;
  } else {
    endAction = 'buyout';
    optionFee = toCents(input.lease_purchase_option_fee_usd ?? 0);
    const buyoutBase = residual + optionFee;
    buyoutTax = method === 'upfront_full_price' ? 0 : vehicleTaxCents(buyoutBase, pct, rule).tax;
    buyoutPrice = buyoutBase + buyoutTax;
    const loan = amortizeCents(buyoutPrice, input.standard_loan_apr_pct, input.loan_term_months);
    buyoutPayment = loan.payment;
    const applied = applyLoan(cashflows, loan, term, horizon);
    buyoutInterest = applied.interest;
    payoff = applied.payoff;
    endingValue = toCents(input.expected_resale_value_at_horizon_usd);
  }

  const rentTotal = rent * term;
  const taxes = upfrontTax + monthlyTax * term + buyoutTax;
  const lease: LeaseDetails = {
    term_months: term,
    money_factor: mf,
    equivalent_apr_pct: equivalentLeaseAprPct(mf),
    tax_method: method,
    gross_cap_cost_usd: toUsd(grossCap),
    cap_cost_reduction_usd: toUsd(Math.min(reduction, grossCap)),
    adjusted_cap_cost_usd: toUsd(adjCap),
    residual_value_usd: toUsd(residual),
    depreciation_fee_usd: toUsd(depFee),
    rent_charge_usd: toUsd(rent),
    base_monthly_payment_usd: toUsd(base),
    monthly_tax_usd: toUsd(monthlyTax),
    monthly_payment_with_tax_usd: toUsd(payment),
    upfront_tax_usd: toUsd(upfrontTax),
    due_at_signing_usd: toUsd(dueAtSigningExtras + payment),
    excess_miles: excessMiles,
    excess_mileage_penalty_usd: toUsd(penalty),
    disposition_fee_usd: toUsd(dispositionCharged),
    end_action: endAction,
    buyout_price_usd: buyoutPrice === null ? null : toUsd(buyoutPrice),
    buyout_monthly_payment_usd: buyoutPayment === null ? null : toUsd(buyoutPayment),
    remaining_obligation_usd: toUsd(remaining),
  };
  return {
    path: {
      id: 'lease',
      label: endAction === 'buyout' ? 'Lease, then buy out' : 'Lease',
      cashflows,
      monthlyPayment: payment,
      financed: adjCap,
      aprPct: lease.equivalent_apr_pct,
      interest: rentTotal + buyoutInterest,
      taxes,
      fees: doc + titleReg + addons + acqFee + penalty + dispositionCharged + optionFee,
      rebate: incentive,
      payoff,
      endingValue,
      lease,
    },
    warnings,
  };
}

function validateAcquisition(input: AcquisitionInput): void {
  if (![36, 48, 60, 72].includes(input.horizon_months)) throw new RangeError('horizon_months must be 36, 48, 60 or 72');
  assertMoney('down_payment_usd', input.down_payment_usd);
  assertRange('opportunity_cost_apr_pct', input.opportunity_cost_apr_pct, 0, 100);
  assertRange('standard_loan_apr_pct', input.standard_loan_apr_pct, 0, 100);
  assertRange('promo_apr_pct', input.promo_apr_pct, 0, 100);
  assertInt('loan_term_months', input.loan_term_months, 1, 120);
  if (input.promo_loan_term_months !== undefined) assertInt('promo_loan_term_months', input.promo_loan_term_months, 1, 120);
  assertMoney('cash_rebate_if_skipping_promo_usd', input.cash_rebate_if_skipping_promo_usd);
  assertMoney('msrp_usd', input.msrp_usd);
  if (input.lease_term_months !== undefined) assertInt('lease_term_months', input.lease_term_months, 1, 120);
  assertRange('lease_money_factor', input.lease_money_factor, 0, 1);
  assertRange('lease_residual_pct_of_msrp', input.lease_residual_pct_of_msrp, 0, 100);
  assertMoney('lease_acquisition_fee_usd', input.lease_acquisition_fee_usd);
  assertMoney('lease_disposition_fee_usd', input.lease_disposition_fee_usd);
  assertMoney('lease_annual_mileage_limit', input.lease_annual_mileage_limit);
  assertMoney('planned_annual_miles', input.planned_annual_miles);
  assertMoney('lease_excess_mileage_fee_per_mile', input.lease_excess_mileage_fee_per_mile);
  assertMoney('lease_cap_cost_reduction_usd', input.lease_cap_cost_reduction_usd ?? 0);
  assertMoney('lease_cash_incentive_usd', input.lease_cash_incentive_usd ?? 0);
  assertMoney('lease_purchase_option_fee_usd', input.lease_purchase_option_fee_usd ?? 0);
  assertMoney('expected_resale_value_at_horizon_usd', input.expected_resale_value_at_horizon_usd);
}

/**
 * Cash vs finance + rebate vs promo APR (rebate forfeited) vs lease, over the
 * SAME horizon with a symmetric opportunity cost of cash:
 *
 *   true_net_cost = Σ cash paid (signing → horizon)
 *                 + Σ cash_t × ((1 + r/12)^(horizon − t) − 1)   (foregone growth)
 *                 − value of the car you own at the horizon
 *
 * Loans are paid in arrears with any balance paid off at the horizon; lease
 * payments are paid in advance. When the horizon is longer than the lease,
 * the lease path buys the car out at the residual (financed at the standard
 * APR); when it is shorter, the remaining lease payments are owed.
 */
export function compareAcquisitionPaths(input: AcquisitionInput, stateRule: StateAutoRuleRow): AcquisitionComparison {
  validateAcquisition(input);
  const H = input.horizon_months;
  const base: OtdInput = { ...input.otd_inputs, down_payment_usd: 0 };
  const baseRebate = base.manufacturer_rebate_usd ?? 0;
  const resale = toCents(input.expected_resale_value_at_horizon_usd);
  const down = toCents(input.down_payment_usd);
  const promoTerm = input.promo_loan_term_months ?? input.loan_term_months;

  const otdFor = (skipRebateCents: number): OtdCents =>
    computeOtdCents({ ...base, manufacturer_rebate_usd: baseRebate + skipRebateCents / 100 }, stateRule);
  const skipRebate = toCents(input.cash_rebate_if_skipping_promo_usd);
  const otdRebate = otdFor(skipRebate);
  const otdPromo = otdFor(0);

  const financeTrueCents = (otd: OtdCents): number =>
    finishPath(
      purchasePathCents('finance_rebate', '', otd, down, input.standard_loan_apr_pct, input.loan_term_months, H, resale),
      H,
      input.opportunity_cost_apr_pct,
    ).trueCents;

  const cash = finishPath(purchasePathCents('cash', 'Pay cash', otdRebate, down, 0, 1, H, resale), H, input.opportunity_cost_apr_pct);
  const finance = finishPath(
    purchasePathCents('finance_rebate', 'Finance + cash rebate', otdRebate, down, input.standard_loan_apr_pct, input.loan_term_months, H, resale),
    H,
    input.opportunity_cost_apr_pct,
  );
  const promo = finishPath(
    purchasePathCents('promo_apr', 'Promo APR (no rebate)', otdPromo, down, input.promo_apr_pct, promoTerm, H, resale),
    H,
    input.opportunity_cost_apr_pct,
  );
  const leaseBuilt = leasePathCents(input, stateRule, H);
  const lease = finishPath(leaseBuilt.path, H, input.opportunity_cost_apr_pct);

  const all = [cash, finance, promo, lease];
  const ranked = [...all].sort(
    (a, b) => a.trueCents - b.trueCents || ACQUISITION_PATH_ORDER.indexOf(a.id) - ACQUISITION_PATH_ORDER.indexOf(b.id),
  );
  const best = ranked[0]!;
  const worst = ranked[ranked.length - 1]!;

  const delta = finance.trueCents - promo.trueCents;
  const winner: RebateVsPromoWinner = delta < 0 ? 'rebate' : delta > 0 ? 'promo_apr' : 'tie';

  // Smallest rebate (cents) at which finance + rebate costs no more than the promo APR.
  let breakeven: number | null;
  const upper = Math.max(0, otdPromo.amountDue - Math.min(down, Math.max(0, otdPromo.amountDue)));
  if (financeTrueCents(otdFor(0)) <= promo.trueCents) breakeven = 0;
  else if (financeTrueCents(otdFor(upper)) > promo.trueCents) breakeven = null;
  else {
    let lo = 0; // f(lo) > 0
    let hi = upper; // f(hi) <= 0
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (financeTrueCents(otdFor(mid)) <= promo.trueCents) hi = mid;
      else lo = mid;
    }
    breakeven = hi;
  }

  const warnings: string[] = [...leaseBuilt.warnings];
  if (promoTerm < input.loan_term_months) warnings.push('promo_term_shorter_than_standard_term');
  if (input.planned_annual_miles > input.lease_annual_mileage_limit) warnings.push('lease_mileage_over_limit');

  const strip = ({ trueCents: _t, ...rest }: AcquisitionPath & { trueCents: number }): AcquisitionPath => rest;
  return {
    horizon_months: H,
    otd_with_rebate: otdToResult(base, stateRule, otdRebate),
    otd_with_promo: otdToResult(base, stateRule, otdPromo),
    paths: ranked.map(strip),
    winner_id: best.id,
    savings_vs_worst_usd: toUsd(worst.trueCents - best.trueCents),
    rebate_vs_promo_apr_winner: winner,
    promo_apr_delta_usd: toUsd(delta),
    rebate_breakeven_usd: breakeven === null ? null : toUsd(breakeven),
    equivalent_lease_apr_pct: equivalentLeaseAprPct(input.lease_money_factor),
    warnings,
  };
}

// ---------------------------------------------------------------------------
// X-Ray 3: EV vs hybrid vs gas 5-year true cost of ownership
// ---------------------------------------------------------------------------

/** Per-vehicle user overrides, keyed by vehicle id. */
export interface VehicleOverride {
  msrp_usd?: number;
  /** Negotiated discount off MSRP. */
  discount_usd?: number;
  annual_insurance_usd?: number;
  /** Purchase tax credit or incentive for this vehicle (replaces ev_tax_credit_usd for EVs). */
  tax_credit_usd?: number;
  phev_electric_share_pct?: number;
}

export interface VehicleTcoInput {
  state: UsStateCode;
  /** Default 12,000. */
  annual_miles?: number;
  /** 1..5. Default 5. */
  ownership_years?: number;
  /** Share of EV/PHEV charging done at home (rest is public DC fast charging), 0..100. Default 85. */
  home_charging_pct?: number;
  /** One-time Level 2 home charger install for EVs. Default 800. */
  charger_install_cost_usd?: number;
  /** Purchase credit applied to EVs. Default 0, so no stale or ineligible credit is ever assumed. */
  ev_tax_credit_usd?: number;
  /** Level 2 home charging loss, %. Default 10 (home kWh drawn = car kWh / (1 − loss)). */
  home_charging_loss_pct?: number;
  financing_apr_pct: number;
  /** Down payment as % of the out-the-door total. */
  down_payment_pct: number;
  loan_term_months: number;
  /** Default: the state's typical doc fee. */
  dealer_doc_fee_usd?: number;
  /** Default: the state's typical title + registration. */
  title_reg_usd?: number;
  local_tax_override_pct?: number | null;
  overrides?: Readonly<Record<string, VehicleOverride>>;
}

export const VEHICLE_TCO_DEFAULTS = Object.freeze({
  annual_miles: 12_000,
  ownership_years: 5,
  home_charging_pct: 85,
  charger_install_cost_usd: 800,
  ev_tax_credit_usd: 0,
  home_charging_loss_pct: 10,
});

export interface VehicleTcoBreakdown {
  /** Purchase price (price + destination) minus market value at the end of the period. */
  depreciation_usd: number;
  /** Sales tax + doc fee + title/registration (year 1). */
  taxes_and_fees_usd: number;
  financing_interest_usd: number;
  energy_usd: number;
  /** State EV / PHEV / hybrid registration surcharge. */
  registration_surcharge_usd: number;
  maintenance_repair_usd: number;
  insurance_usd: number;
  home_charger_usd: number;
  /** Purchase tax credit (zero or negative). */
  tax_credit_usd: number;
  total_usd: number;
}

export interface VehicleTcoYear extends VehicleTcoBreakdown {
  year: number;
  cumulative_usd: number;
  vehicle_value_end_usd: number;
}

export type VehicleTcoWarning = 'discount_exceeds_msrp' | 'ev_tax_credit_not_assumed' | 'loan_outlasts_ownership';

export interface VehicleTcoResult {
  vehicle_id: string;
  make: string;
  model: string;
  trim: string;
  model_year: number;
  powertrain: AutoPowertrain;
  rank: number;
  purchase_price_usd: number;
  otd: OtdResult;
  amount_financed_usd: number;
  monthly_payment_usd: number;
  resale_value_usd: number;
  annual_energy_usd: number;
  annual_registration_surcharge_usd: number;
  totals: VehicleTcoBreakdown;
  years: VehicleTcoYear[];
  /** Cumulative cost if sold at the end of month m, index 0 (purchase day) .. 12 × ownership_years. */
  cumulative_cost_by_month_usd: number[];
  true_net_tco_usd: number;
  /** Null when annual_miles is 0. */
  cost_per_mile_usd: number | null;
  monthly_equivalent_usd: number;
  /** First month after which this vehicle stays at or below the cheapest gas vehicle's cumulative cost (null for gas vehicles or if it never does). */
  breakeven_month_vs_cheapest_gas: number | null;
  warnings: VehicleTcoWarning[];
}

export interface VehicleTcoComparison {
  engine_version: string;
  ownership_years: number;
  annual_miles: number;
  /** Cheapest true_net_tco first (ties by vehicle id). */
  results: VehicleTcoResult[];
  cheapest_id: string;
  cheapest_gas_id: string | null;
  warnings: string[];
}

function fuelPricePerGallon(v: AutoVehicle, rate: StateEnergyRateRow): number {
  switch (v.fuel_type) {
    case 'premium':
      return rate.gas_premium_usd_per_gallon;
    case 'diesel':
      if (rate.diesel_usd_per_gallon === null || rate.diesel_usd_per_gallon === undefined) {
        throw new RangeError(`diesel_usd_per_gallon is required to evaluate diesel vehicle ${v.id}`);
      }
      return rate.diesel_usd_per_gallon;
    case 'regular':
    case 'electric':
      return rate.gas_regular_usd_per_gallon;
  }
}

/** Annual energy cost in cents (fuel for gas/hybrid, electricity for EVs, a blend for PHEVs). */
function annualEnergyCents(
  v: AutoVehicle,
  miles: number,
  homePct: number,
  lossPct: number,
  rate: StateEnergyRateRow,
  phevSharePct: number,
): number {
  const electricCents = (m: number): number => {
    const kwh = (m * (v.epa_kwh_per_100mi ?? 0)) / 100;
    const homeKwh = (kwh * homePct) / 100 / (1 - lossPct / 100);
    const dcfcKwh = (kwh * (100 - homePct)) / 100;
    return homeKwh * rate.home_electricity_cents_per_kwh + dcfcKwh * rate.public_dcfc_cents_per_kwh;
  };
  const gasCents = (m: number): number => (m / (v.epa_combined_mpg ?? 1)) * fuelPricePerGallon(v, rate) * 100;
  switch (v.powertrain) {
    case 'ev':
      return roundHalfAway(electricCents(miles));
    case 'phev': {
      const evMiles = (miles * phevSharePct) / 100;
      return roundHalfAway(electricCents(evMiles) + gasCents(miles - evMiles));
    }
    case 'gas':
    case 'hybrid':
      return roundHalfAway(gasCents(miles));
  }
}

function registrationSurchargeCents(p: AutoPowertrain, rule: StateAutoRuleRow): number {
  switch (p) {
    case 'ev':
      return toCents(rule.ev_annual_fee_usd);
    case 'phev':
      return toCents(rule.phev_annual_fee_usd);
    case 'hybrid':
      return toCents(rule.hybrid_annual_fee_usd);
    case 'gas':
      return 0;
  }
}

interface BreakdownCents {
  depreciation: number;
  taxesFees: number;
  interest: number;
  energy: number;
  surcharge: number;
  maintenance: number;
  insurance: number;
  charger: number;
  credit: number;
}

const breakdownTotal = (b: BreakdownCents): number =>
  b.depreciation + b.taxesFees + b.interest + b.energy + b.surcharge + b.maintenance + b.insurance + b.charger + b.credit;

const breakdownToUsd = (b: BreakdownCents): VehicleTcoBreakdown => ({
  depreciation_usd: toUsd(b.depreciation),
  taxes_and_fees_usd: toUsd(b.taxesFees),
  financing_interest_usd: toUsd(b.interest),
  energy_usd: toUsd(b.energy),
  registration_surcharge_usd: toUsd(b.surcharge),
  maintenance_repair_usd: toUsd(b.maintenance),
  insurance_usd: toUsd(b.insurance),
  home_charger_usd: toUsd(b.charger),
  tax_credit_usd: toUsd(b.credit),
  total_usd: toUsd(breakdownTotal(b)),
});

interface VehicleTcoInternal {
  result: VehicleTcoResult;
  totalCents: number;
  monthlyCents: number[];
}

function computeVehicleTcoInternal(
  v: AutoVehicle,
  input: VehicleTcoInput,
  rule: StateAutoRuleRow,
  rate: StateEnergyRateRow,
): VehicleTcoInternal {
  const years = input.ownership_years ?? VEHICLE_TCO_DEFAULTS.ownership_years;
  const miles = input.annual_miles ?? VEHICLE_TCO_DEFAULTS.annual_miles;
  const homePct = input.home_charging_pct ?? VEHICLE_TCO_DEFAULTS.home_charging_pct;
  const lossPct = input.home_charging_loss_pct ?? VEHICLE_TCO_DEFAULTS.home_charging_loss_pct;
  const ov = input.overrides?.[v.id] ?? {};
  const warnings: VehicleTcoWarning[] = [];

  const msrpUsd = ov.msrp_usd ?? v.msrp_usd;
  const discountUsd = ov.discount_usd ?? 0;
  assertMoney(`${v.id}.msrp_usd`, msrpUsd);
  assertMoney(`${v.id}.discount_usd`, discountUsd);
  if (discountUsd > msrpUsd) warnings.push('discount_exceeds_msrp');
  const sellingUsd = Math.max(0, msrpUsd - discountUsd);

  const otdInput: OtdInput = {
    vehicle_price_usd: sellingUsd,
    destination_fee_usd: v.destination_fee_usd,
    dealer_doc_fee_usd: input.dealer_doc_fee_usd ?? rule.typical_doc_fee_usd,
    title_reg_usd: input.title_reg_usd ?? rule.typical_title_reg_usd,
    state: input.state,
    local_tax_override_pct: input.local_tax_override_pct ?? null,
  };
  const otd = computeOtdCents(otdInput, rule);
  const purchase = toCents(sellingUsd) + toCents(v.destination_fee_usd);
  const taxesFees = otd.tax + otd.doc + otd.titleReg;

  const down = pctOf(otd.otdTotal, input.down_payment_pct);
  const principal = otd.otdTotal - down;
  const loan = amortizeCents(principal, input.financing_apr_pct, input.loan_term_months);
  const months = years * 12;
  if (input.loan_term_months > months && principal > 0) warnings.push('loan_outlasts_ownership');

  const msrp = toCents(msrpUsd);
  const valueAtYear = (y: number): number => {
    if (y === 0) return purchase;
    const key = RESIDUAL_YEAR_KEYS[y - 1];
    return key === undefined ? 0 : pctOf(msrp, v.residual_value_pct_by_year[key]);
  };

  const phevShare = ov.phev_electric_share_pct ?? v.phev_electric_share_pct ?? 0;
  const energy = annualEnergyCents(v, miles, homePct, lossPct, rate, phevShare);
  const surcharge = registrationSurchargeCents(v.powertrain, rule);
  const insurance = toCents(ov.annual_insurance_usd ?? v.annual_insurance_baseline_usd);
  const charger =
    v.powertrain === 'ev' && homePct > 0 ? toCents(input.charger_install_cost_usd ?? VEHICLE_TCO_DEFAULTS.charger_install_cost_usd) : 0;
  const creditUsd = ov.tax_credit_usd ?? (v.powertrain === 'ev' ? (input.ev_tax_credit_usd ?? VEHICLE_TCO_DEFAULTS.ev_tax_credit_usd) : 0);
  assertMoney(`${v.id}.tax_credit_usd`, creditUsd);
  const credit = -toCents(creditUsd);
  if (v.powertrain === 'ev' && creditUsd === 0) warnings.push('ev_tax_credit_not_assumed');

  // Month-by-month cumulative cost if sold at the end of month m.
  const upfront = taxesFees + charger + credit;
  const monthly: number[] = [upfront];
  let runningCum = 0;
  const yearRows: VehicleTcoYear[] = [];
  const totals: BreakdownCents = {
    depreciation: 0, taxesFees: 0, interest: 0, energy: 0, surcharge: 0, maintenance: 0, insurance: 0, charger: 0, credit: 0,
  };
  let cumulative = 0;

  for (let y = 1; y <= years; y++) {
    const vStart = valueAtYear(y - 1);
    const vEnd = valueAtYear(y);
    const maintenance = toCents(v.annual_maintenance_repair_usd[y - 1] ?? 0);
    const runningSplit = splitCents(energy + surcharge + maintenance + insurance, 12);
    let yearInterest = 0;
    for (let j = 1; j <= 12; j++) {
      const m = (y - 1) * 12 + j;
      const interest = loan.rows[m - 1]?.interest ?? 0;
      yearInterest += interest;
      runningCum += interest + (runningSplit[j - 1] ?? 0);
      const value = vStart + roundHalfAway(((vEnd - vStart) * j) / 12);
      monthly.push(upfront + (purchase - value) + runningCum);
    }
    const row: BreakdownCents = {
      depreciation: vStart - vEnd,
      taxesFees: y === 1 ? taxesFees : 0,
      interest: yearInterest,
      energy,
      surcharge,
      maintenance,
      insurance,
      charger: y === 1 ? charger : 0,
      credit: y === 1 ? credit : 0,
    };
    const rowTotal = breakdownTotal(row);
    cumulative += rowTotal;
    (Object.keys(totals) as (keyof BreakdownCents)[]).forEach((k) => {
      totals[k] += row[k];
    });
    yearRows.push({ year: y, ...breakdownToUsd(row), cumulative_usd: toUsd(cumulative), vehicle_value_end_usd: toUsd(vEnd) });
  }

  const totalCents = breakdownTotal(totals);
  const totalMiles = miles * years;
  return {
    totalCents,
    monthlyCents: monthly,
    result: {
      vehicle_id: v.id,
      make: v.make,
      model: v.model,
      trim: v.trim,
      model_year: v.model_year,
      powertrain: v.powertrain,
      rank: 0,
      purchase_price_usd: toUsd(purchase),
      otd: otdToResult(otdInput, rule, otd),
      amount_financed_usd: toUsd(loan.principal),
      monthly_payment_usd: toUsd(loan.payment),
      resale_value_usd: toUsd(valueAtYear(years)),
      annual_energy_usd: toUsd(energy),
      annual_registration_surcharge_usd: toUsd(surcharge),
      totals: breakdownToUsd(totals),
      years: yearRows,
      cumulative_cost_by_month_usd: monthly.map(toUsd),
      true_net_tco_usd: toUsd(totalCents),
      cost_per_mile_usd: totalMiles > 0 ? Math.round((totalCents / 100 / totalMiles) * 1000) / 1000 : null,
      monthly_equivalent_usd: toUsd(roundHalfAway(totalCents / months)),
      breakeven_month_vs_cheapest_gas: null,
      warnings,
    },
  };
}

function validateVehicleTcoInput(input: VehicleTcoInput): void {
  assertMoney('annual_miles', input.annual_miles ?? VEHICLE_TCO_DEFAULTS.annual_miles);
  assertInt('ownership_years', input.ownership_years ?? VEHICLE_TCO_DEFAULTS.ownership_years, 1, 5);
  assertRange('home_charging_pct', input.home_charging_pct ?? VEHICLE_TCO_DEFAULTS.home_charging_pct, 0, 100);
  assertRange('home_charging_loss_pct', input.home_charging_loss_pct ?? VEHICLE_TCO_DEFAULTS.home_charging_loss_pct, 0, 50);
  assertMoney('charger_install_cost_usd', input.charger_install_cost_usd ?? VEHICLE_TCO_DEFAULTS.charger_install_cost_usd);
  assertMoney('ev_tax_credit_usd', input.ev_tax_credit_usd ?? VEHICLE_TCO_DEFAULTS.ev_tax_credit_usd);
  assertRange('financing_apr_pct', input.financing_apr_pct, 0, 100);
  assertRange('down_payment_pct', input.down_payment_pct, 0, 100);
  assertInt('loan_term_months', input.loan_term_months, 1, 120);
}

/** 5-year (or shorter) true cost of ownership for one vehicle. */
export function computeVehicleTco(
  vehicle: AutoVehicle,
  input: VehicleTcoInput,
  stateRule: StateAutoRuleRow,
  energyRate: StateEnergyRateRow,
): VehicleTcoResult {
  validateVehicleTcoInput(input);
  return { ...computeVehicleTcoInternal(vehicle, input, stateRule, energyRate).result, rank: 1 };
}

/**
 * First month m (0 = purchase day) from which `curve` stays at or below
 * `baseline` through the end of ownership, or null if it ends above it.
 */
export function breakevenMonth(curve: readonly number[], baseline: readonly number[]): number | null {
  const last = Math.min(curve.length, baseline.length) - 1;
  if (last < 0 || (curve[last] ?? 0) > (baseline[last] ?? 0)) return null;
  let m = last;
  while (m > 0 && (curve[m - 1] ?? 0) <= (baseline[m - 1] ?? 0)) m--;
  return m;
}

/**
 * EV vs hybrid vs gas true cost of ownership for 2 to 4 vehicles, side by side.
 * Per vehicle and year: depreciation, sales tax and fees, financing interest,
 * energy, state EV/PHEV/hybrid registration surcharges, maintenance and
 * repairs, insurance, a one-time home charger (EVs) and any purchase credit.
 */
export function compareVehiclesFiveYearTco(
  vehicles: readonly AutoVehicle[],
  input: VehicleTcoInput,
  stateRule: StateAutoRuleRow,
  energyRate: StateEnergyRateRow,
): VehicleTcoComparison {
  if (vehicles.length < 2 || vehicles.length > 4) throw new RangeError('compare 2 to 4 vehicles');
  if (new Set(vehicles.map((v) => v.id)).size !== vehicles.length) throw new RangeError('vehicle ids must be unique');
  validateVehicleTcoInput(input);

  const computed = vehicles.map((v) => computeVehicleTcoInternal(v, input, stateRule, energyRate));
  const ranked = [...computed].sort(
    (a, b) => a.totalCents - b.totalCents || (a.result.vehicle_id < b.result.vehicle_id ? -1 : a.result.vehicle_id > b.result.vehicle_id ? 1 : 0),
  );
  const cheapestGas = ranked.find((c) => c.result.powertrain === 'gas') ?? null;
  const warnings: string[] = [];
  if (cheapestGas === null) warnings.push('no_gas_baseline');

  const results = ranked.map((c, idx): VehicleTcoResult => ({
    ...c.result,
    rank: idx + 1,
    breakeven_month_vs_cheapest_gas:
      cheapestGas === null || c.result.powertrain === 'gas' ? null : breakevenMonth(c.monthlyCents, cheapestGas.monthlyCents),
  }));

  return {
    engine_version: AUTO_ENGINE_VERSION,
    ownership_years: input.ownership_years ?? VEHICLE_TCO_DEFAULTS.ownership_years,
    annual_miles: input.annual_miles ?? VEHICLE_TCO_DEFAULTS.annual_miles,
    results,
    cheapest_id: results[0]!.vehicle_id,
    cheapest_gas_id: cheapestGas?.result.vehicle_id ?? null,
    warnings,
  };
}
