// Token Launch Radar Valuation & Farm Execution Model (Node 22, zero dependencies).
//
// Reads the sealed DefiLlama protocol snapshot (/input/snapshot.json), calibrates empirical
// category Mcap/TVL multiples from the snapshot's live-token protocols, scores every pre-token
// protocol (covering 100% of the watchlist floor plus 180 early pre-token protocols below the
// $50M floor), and generates concrete 6-step farm plans with explicit capital, gas cost, and
// time commitments derived strictly from each protocol's category, chains, TVL, growth, and age.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  base_multiple: number;
  base_scale: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_step_bonus: number;
  chain_max_extra: number;
  airdrop_share: number;
  category_multiples: Record<string, number>;
}

export const DEFAULT_MODEL_PARAMS = {
  base_multiple: 0.28,
  base_scale: 1.0,
  growth_weight: 0.55,
  growth_floor: -60,
  growth_cap: 150,
  maturity_floor: 0.65,
  maturity_range: 0.45,
  maturity_days: 1095,
  unknown_age_days: 365,
  chain_step_bonus: 0.03,
  chain_max_extra: 5,
  airdrop_share: 0.12,
};

export const MODEL_VERSION = 'radar-v2-empirical';
export const EARLY_ROWS = 160;
export const LIVE_ROWS = 36;

export interface FarmStep {
  phase: string;
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  tier: 'watchlist' | 'early';
  age_days: number | null;
  implied_value_usd: number;
  est_airdrop_usd: number;
  capital_efficiency_ratio: number;
  recommended_capital_usd: number;
  hold_days: number;
  model: {
    category_multiple: number;
    base_scale: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  tier: 'watchlist' | 'early';
  implied_value_usd: number;
  est_airdrop_usd: number;
  capital_efficiency_ratio: number;
  recommended_capital_usd: number;
  hold_days: number;
  category_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  mcap_tvl_ratio: number | null;
  change_7d: number | null;
  symbol: string | null;
}

export interface CategorySummary {
  category: string;
  pre_token_count: number;
  watchlist_count: number;
  total_tvl_usd: number;
  total_implied_usd: number;
  empirical_multiple: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  total_protocols: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_pre_token_tvl_usd: number;
  total_implied_value_usd: number;
  total_est_airdrop_usd: number;
  categories: CategorySummary[];
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function medianOf(values: number[]): number {
  if (values.length === 0) return DEFAULT_MODEL_PARAMS.base_multiple;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Calibrate empirical Mcap/TVL multiples per category directly from the snapshot's live-token
 * protocols (mcap_usd > 0 and tvl_usd > 0), shrunk toward the global median so sparse categories
 * stay stable and bounded within [0.14, 0.75].
 */
export function calibrateModel(snapshot: Snapshot): ModelConstants {
  const byCat = new Map<string, number[]>();
  const allRatios: number[] = [];

  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX') {
      const ratio = p.mcap_usd / p.tvl_usd;
      if (ratio >= 0.02 && ratio <= 8.0) {
        allRatios.push(ratio);
        const cat = p.category ?? 'Other';
        const list = byCat.get(cat) ?? [];
        list.push(ratio);
        byCat.set(cat, list);
      }
    }
  }

  const globalMedian = round4(Math.min(0.45, Math.max(0.18, medianOf(allRatios))));
  const categoryMultiples: Record<string, number> = {};

  const allCategories = new Set<string>(['Other']);
  for (const p of snapshot.protocols) {
    allCategories.add(p.category ?? 'Other');
  }

  for (const cat of [...allCategories].sort()) {
    const sample = byCat.get(cat) ?? [];
    if (sample.length === 0) {
      categoryMultiples[cat] = globalMedian;
    } else {
      const rawMed = medianOf(sample);
      const weight = Math.min(0.75, sample.length / (sample.length + 3));
      const blended = rawMed * weight + globalMedian * (1 - weight);
      categoryMultiples[cat] = round4(Math.min(0.72, Math.max(0.14, blended)));
    }
  }

  return {
    ...DEFAULT_MODEL_PARAMS,
    base_multiple: globalMedian,
    category_multiples: categoryMultiples,
  };
}

export function categoryMultipleFor(category: string | null, model: ModelConstants): number {
  const key = category ?? 'Other';
  return model.category_multiples[key] ?? model.base_multiple;
}

/**
 * Compute implied launch valuation and component multipliers from the snapshot's figures:
 * TVL, empirical category multiple, 7-day TVL momentum, pre-token operating age, and chain breadth.
 */
export function scoreProtocolValuation(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
): {
  implied: number;
  estAirdrop: number;
  catMult: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  chainMult: number;
  age: number | null;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const catMult = categoryMultipleFor(protocol.category, model);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const extraChains = Math.min(Math.max(protocol.chains.length - 1, 0), model.chain_max_extra);
  const chainMult = 1 + extraChains * model.chain_step_bonus;

  const base = protocol.tvl_usd * catMult * model.base_scale;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * chainMult));
  const estAirdrop = Math.max(1, Math.round(implied * model.airdrop_share));

  return {
    implied,
    estAirdrop,
    catMult: round4(catMult),
    growthPct: round4(growthPct),
    growthMult: round4(growthMult),
    maturityMult: round4(maturityMult),
    chainMult: round4(chainMult),
    age,
  };
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_OR_STAKED = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const DERIVATIVE_TOKEN_CATS = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isCleanPreTokenCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && DERIVATIVE_TOKEN_CATS.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_OR_STAKED.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

export function isFallbackRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name) && !EXCHANGE_PREFIX.test(p.name);
}

export function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 2_000_000_000) return 500;
  if (p.tvl_usd >= 500_000_000) return 300;
  if (p.tvl_usd >= 100_000_000) return 200;
  if (p.tvl_usd >= 25_000_000) return 150;
  return 100;
}

export function holdDaysFor(age: number | null): number {
  if (age === null) return 35;
  if (age < 120) return 60;
  if (age < 365) return 45;
  return 30;
}

function chainGasProfile(chain: string): { setupGas: number; weeklyGas: number; bridgeNote: string } {
  const c = chain.toLowerCase();
  if (c === 'ethereum') {
    return { setupGas: 12, weeklyGas: 5, bridgeNote: 'execute during sub-15 gwei UTC off-peak hours on Ethereum L1' };
  }
  if (c === 'solana' || c === 'sui' || c === 'aptos' || c === 'sei' || c === 'ton') {
    return { setupGas: 1, weeklyGas: 1, bridgeNote: `keep native ${chain} gas buffer for priority fee spikes` };
  }
  if (c === 'tron' || c === 'binance' || c === 'bitcoin') {
    return { setupGas: 4, weeklyGas: 2, bridgeNote: `maintain native ${chain} fee balance to cover contract calls` };
  }
  return { setupGas: 2, weeklyGas: 1, bridgeNote: `bridge via canonical L2 rollup gateway onto ${chain}` };
}

function primaryActionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('curator') || c.includes('risk')) {
    return `Deposit $${capital} of USDC or WETH into ${name}'s highest-utilization curated lending vault on ${chain} and retain the vault share receipt token.`;
  }
  if (c.includes('allocator') || c.includes('capital')) {
    return `Allocate $${capital} into ${name}'s flagship automated strategy vault on ${chain} so the position accrues time-weighted vault points.`;
  }
  if (c.includes('lend') || c.includes('collateral')) {
    return `Supply $${capital} of core collateral (USDC or native asset) to ${name}'s primary lending market on ${chain} and enable collateral status.`;
  }
  if (c.includes('cdp') || c.includes('stable')) {
    return `Lock $${capital} of collateral in ${name} on ${chain} to mint or hold its native synthetic unit at a conservative 220%+ collateral ratio.`;
  }
  if (c.includes('dex') || c.includes('liquidity')) {
    return `Provide $${capital} of concentrated two-sided liquidity in ${name}'s deepest volume pair on ${chain} within an active fee-earning range.`;
  }
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('basis') || c.includes('options')) {
    return `Deposit $${capital} of USDC margin into ${name} on ${chain} and open a delta-neutral collateralized position or vault deposit.`;
  }
  if (c.includes('rwa') || c.includes('real world')) {
    return `Subscribe or mint $${capital} of ${name}'s yield-bearing RWA instrument on ${chain} and hold the tokenized note in self-custody.`;
  }
  if (c.includes('yield') || c.includes('farm')) {
    return `Stake $${capital} into ${name}'s primary auto-compounding yield pool on ${chain} and keep the receipt tokens unstaked from third-party wrappers.`;
  }
  if (c.includes('bridge') || c.includes('cross chain')) {
    return `Route $${capital} of stablecoin liquidity through ${name} into ${chain} and supply a portion to its settlement liquidity pool.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Stake $${capital} of native base collateral through ${name} on ${chain} and hold the liquid receipt token directly in your farming wallet.`;
  }
  if (c.includes('prediction')) {
    return `Deposit $${capital} of collateral on ${name} (${chain}) and provide limit-order market depth across two active resolution markets.`;
  }
  return `Deploy $${capital} of productive USDC liquidity into ${name}'s core contract on ${chain} and keep the position active across epoch snapshots.`;
}

function secondaryLoopFor(p: SnapshotProtocol, capital: number, chain: string, secondChain: string | null): string {
  const c = (p.category ?? '').toLowerCase();
  const borrowAmt = Math.round(capital * 0.35);
  const crossNote = secondChain ? ` or mirror a $${Math.round(capital * 0.25)} satellite position on ${secondChain}` : '';
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('curator')) {
    return `Borrow $${borrowAmt} against your supplied collateral on ${chain} (keeping health factor above 1.85)${crossNote} to register both lender and borrower activity tiers.`;
  }
  if (c.includes('dex') || c.includes('liquidity') || c.includes('derivative') || c.includes('basis')) {
    return `Execute one organic rebalance or $${borrowAmt} notional swap on ${chain} each week${crossNote} so your address ranks in active volume cohorts as well as passive TVL.`;
  }
  return `Perform one recurring composable interaction on ${chain} every 7 days (re-compounding yield or interacting with ${p.name}'s secondary pool${crossNote}) to establish multi-week retention.`;
}

export function stepText(step: FarmStep): string {
  let s = `[${step.phase}] ${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Maintain position until snapshot confirmation.`;
  return s;
}

export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const primaryChain = p.chains.length > 0 ? p.chains[0]! : 'Ethereum';
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = chainGasProfile(primaryChain);
  const growthLabel =
    p.change_7d === null
      ? 'steady TVL baseline'
      : p.change_7d >= 5
        ? `expanding 7d momentum (+${p.change_7d.toFixed(1)}%)`
        : p.change_7d <= -5
          ? `contrarian 7d pullback (${p.change_7d.toFixed(1)}%)`
          : `stable 7d flow (${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%)`;

  return [
    {
      phase: '1. Wallet & Chain Prep',
      text: `Provision a dedicated non-Sybil wallet on ${primaryChain} with clean on-chain history and ${gas.bridgeNote}.`,
      cost: `$${gas.setupGas} in native ${primaryChain} gas reserve`,
      time: '5 minutes',
    },
    {
      phase: '2. Core TVL Deployment',
      text: primaryActionFor(p, capital, primaryChain),
      cost: `$${capital} deployed capital + ~$${gas.setupGas} execution gas`,
      time: '15 minutes to deploy',
    },
    {
      phase: '3. Composable Activity Loop',
      text: secondaryLoopFor(p, capital, primaryChain, secondChain),
      cost: `~$${gas.weeklyGas} gas per weekly interaction + <0.15% pool fee`,
      time: '10 minutes per week',
    },
    {
      phase: '4. TWAB Snapshot Retention',
      text: `Maintain the $${capital} position uninterrupted for at least ${hold} days (${growthLabel}) to clear time-weighted average balance (TWAB) anti-mercenary filters.`,
      cost: `$${capital} principal locked (${hold}d opportunity window) + ~$${gas.weeklyGas * Math.ceil(hold / 7)} total cadence gas`,
      time: `${hold} days continuous hold`,
    },
    {
      phase: '5. Points & Allowance Hygiene',
      text: `Verify epoch points or retroactive eligibility on ${p.name}'s official dashboard and revoke unused router approvals while keeping the vault receipt untouched.`,
      cost: `$0 to verify + ~$${Math.max(1, Math.floor(gas.weeklyGas))} approval cleanup gas`,
      time: '10 minutes bi-weekly',
    },
    {
      phase: '6. Post-Snapshot Claim & Unwind',
      text: `Log transaction hashes and entry dates; claim only via ${p.name}'s verified TGE distribution contract and unwind the $${capital} principal after snapshot finality.`,
      cost: `~$${gas.setupGas} claim and withdrawal gas (never pay upfront claim fees)`,
      time: '10 minutes at TGE',
    },
  ];
}

export function buildBoard(snapshot: Snapshot, model: ModelConstants): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlistSet = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();

  // 1. Every watchlist protocol is mandatory (the floor, 40 protocols).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }

  // 2. Early radar: clean pre-token candidates strictly below the watchlist floor (tvl_usd < floor_usd).
  // Protocols at or above floor_usd that are not on snapshot.watchlist were excluded by DefiLlama's
  // parentProtocol / wrapped / staked / bridged derivative rule (e.g. WBTC, USDT0), so never re-admit them.
  const cleanEarly = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && p.tvl_usd < snapshot.floor_usd && isCleanPreTokenCandidate(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  for (const p of cleanEarly.slice(0, EARLY_ROWS)) {
    chosen.set(p.slug, p);
  }

  // 3. Fill remaining early radar slots up to EARLY_ROWS from below-floor rankable pre-token protocols.
  if (chosen.size < snapshot.watchlist.length + EARLY_ROWS) {
    const needed = snapshot.watchlist.length + EARLY_ROWS - chosen.size;
    const fallback = snapshot.protocols
      .filter((p) => !chosen.has(p.slug) && p.tvl_usd < snapshot.floor_usd && isFallbackRankable(p))
      .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
      .slice(0, needed);
    for (const p of fallback) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const v = scoreProtocolValuation(p, snapshot.as_of, model);
    return { p, ...v };
  });

  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  return scored.map((s, i) => {
    const tier: 'watchlist' | 'early' = watchlistSet.has(s.p.slug) ? 'watchlist' : 'early';
    const recCap = capitalFor(s.p);
    const hold = holdDaysFor(s.age);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      tier,
      age_days: s.age,
      implied_value_usd: s.implied,
      est_airdrop_usd: s.estAirdrop,
      capital_efficiency_ratio: round4(s.implied / Math.max(1, s.p.tvl_usd)),
      recommended_capital_usd: recCap,
      hold_days: hold,
      model: {
        category_multiple: s.catMult,
        base_scale: model.base_scale,
        growth_pct: s.growthPct,
        growth_multiplier: s.growthMult,
        maturity_multiplier: s.maturityMult,
        chain_multiplier: s.chainMult,
        age_days: s.age,
      },
      farm_steps: farmSteps(s.p, s.age).map(stepText),
    };
  });
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      mcap_tvl_ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));
}

export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    tier: row.tier,
    implied_value_usd: row.implied_value_usd,
    est_airdrop_usd: row.est_airdrop_usd,
    capital_efficiency_ratio: row.capital_efficiency_ratio,
    recommended_capital_usd: row.recommended_capital_usd,
    hold_days: row.hold_days,
    category_multiple: row.model.category_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    chain_multiplier: row.model.chain_multiplier,
  };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const model = calibrateModel(snapshot);
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => r.tier === 'early').length;

  const catMap = new Map<string, CategorySummary>();
  for (const r of board) {
    const cat = r.category ?? 'Other';
    const cur = catMap.get(cat) ?? {
      category: cat,
      pre_token_count: 0,
      watchlist_count: 0,
      total_tvl_usd: 0,
      total_implied_usd: 0,
      empirical_multiple: categoryMultipleFor(r.category, model),
    };
    cur.pre_token_count += 1;
    if (r.tier === 'watchlist') cur.watchlist_count += 1;
    cur.total_tvl_usd += r.tvl_usd;
    cur.total_implied_usd += r.implied_value_usd;
    catMap.set(cat, cur);
  }

  const categories = [...catMap.values()].sort((a, b) => b.total_implied_usd - a.total_implied_usd);
  const totalTvl = board.reduce((acc, r) => acc + r.tvl_usd, 0);
  const totalImplied = board.reduce((acc, r) => acc + r.implied_value_usd, 0);
  const totalAirdrop = board.reduce((acc, r) => acc + r.est_airdrop_usd, 0);

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    total_protocols: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    total_pre_token_tvl_usd: totalTvl,
    total_implied_value_usd: totalImplied,
    total_est_airdrop_usd: totalAirdrop,
    categories,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    }
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board has ${board.length} rows (gate requires 100..4000)`;
  }
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) {
    return `the board misses ${missing.length} watchlist slug(s): ${missing.slice(0, 5).join(', ')}`;
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      const trimmed = s.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        return `${r.slug} has a farm step of ${trimmed.length} characters`;
      }
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has out-of-range implied value ${r.implied_value_usd}`;
    }
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
