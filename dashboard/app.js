// Token Launch Radar Interactive Dashboard (zero network calls, deterministic agreement with board.json).
// Recomputes implied valuations in-browser via computeImpliedValuation(row, model) and renders
// the 220-row pre-token board, empirical category multiples, live-token comps, and 6-step farm plans.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var root = document.getElementById('radar-root');

  var state = {
    q: '',
    category: 'all',
    chain: 'all',
    tier: 'all', // 'all' | 'watchlist' | 'early' | 'momentum' | 'live'
    sort: 'implied',
    dir: -1,
    selected: null,
    baseScale: DATA.model.base_scale || 1.0,
    growthWeight: DATA.model.growth_weight || 0.55,
    airdropShare: DATA.model.airdrop_share || 0.12
  };

  var usdFull = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFull.format(n);
  }

  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return 'est 1.0y';
    if (days >= 365) return (days / 365).toFixed(1) + 'y (' + days + 'd)';
    return Math.max(0, Math.round(days)) + 'd';
  }

  // Exact mirror of scoreProtocolValuation in lib/model.ts so the page verifies board.json live.
  function computeImpliedValuation(row, model) {
    var catKey = row.category || 'Other';
    var catMult = (model.category_multiples && model.category_multiples[catKey]) || model.base_multiple;
    var rawGrowth = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    var growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
    var growthMult = 1 + (growthPct / 100) * state.growthWeight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturityMult = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var chainCount = row.chains && row.chains.length ? row.chains.length : 1;
    var extraChains = Math.min(Math.max(chainCount - 1, 0), model.chain_max_extra || 5);
    var chainMult = 1 + extraChains * (model.chain_step_bonus || 0.03);
    var base = row.tvl_usd * catMult * state.baseScale;
    return Math.max(1, Math.round(base * growthMult * maturityMult * chainMult));
  }

  function chainGasProfile(chain) {
    var c = (chain || 'Ethereum').toLowerCase();
    if (c === 'ethereum') return { setupGas: 12, weeklyGas: 5, bridgeNote: 'execute during sub-15 gwei UTC off-peak hours on Ethereum L1' };
    if (c === 'solana' || c === 'sui' || c === 'aptos' || c === 'sei' || c === 'ton') return { setupGas: 1, weeklyGas: 1, bridgeNote: 'keep native ' + chain + ' gas buffer for priority fee spikes' };
    if (c === 'tron' || c === 'binance' || c === 'bitcoin') return { setupGas: 4, weeklyGas: 2, bridgeNote: 'maintain native ' + chain + ' fee balance to cover contract calls' };
    return { setupGas: 2, weeklyGas: 1, bridgeNote: 'bridge via canonical L2 rollup gateway onto ' + chain };
  }

  function primaryActionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('curator') >= 0 || c.indexOf('risk') >= 0) return 'Deposit $' + capital + ' of USDC or WETH into ' + name + "'s highest-utilization curated lending vault on " + chain + ' and retain the vault share receipt token.';
    if (c.indexOf('allocator') >= 0 || c.indexOf('capital') >= 0) return 'Allocate $' + capital + ' into ' + name + "'s flagship automated strategy vault on " + chain + ' so the position accrues time-weighted vault points.';
    if (c.indexOf('lend') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of core collateral (USDC or native asset) to ' + name + "'s primary lending market on " + chain + ' and enable collateral status.';
    if (c.indexOf('cdp') >= 0 || c.indexOf('stable') >= 0) return 'Lock $' + capital + ' of collateral in ' + name + ' on ' + chain + ' to mint or hold its native synthetic unit at a conservative 220%+ collateral ratio.';
    if (c.indexOf('dex') >= 0 || c.indexOf('liquidity') >= 0) return 'Provide $' + capital + ' of concentrated two-sided liquidity in ' + name + "'s deepest volume pair on " + chain + ' within an active fee-earning range.';
    if (c.indexOf('derivative') >= 0 || c.indexOf('perpetual') >= 0 || c.indexOf('basis') >= 0 || c.indexOf('options') >= 0) return 'Deposit $' + capital + ' of USDC margin into ' + name + ' on ' + chain + ' and open a delta-neutral collateralized position or vault deposit.';
    if (c.indexOf('rwa') >= 0 || c.indexOf('real world') >= 0) return 'Subscribe or mint $' + capital + ' of ' + name + "'s yield-bearing RWA instrument on " + chain + ' and hold the tokenized note in self-custody.';
    if (c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0) return 'Stake $' + capital + ' into ' + name + "'s primary auto-compounding yield pool on " + chain + ' and keep the receipt tokens unstaked from third-party wrappers.';
    if (c.indexOf('bridge') >= 0 || c.indexOf('cross chain') >= 0) return 'Route $' + capital + ' of stablecoin liquidity through ' + name + ' into ' + chain + ' and supply a portion to its settlement liquidity pool.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Stake $' + capital + ' of native base collateral through ' + name + ' on ' + chain + ' and hold the liquid receipt token directly in your farming wallet.';
    if (c.indexOf('prediction') >= 0) return 'Deposit $' + capital + ' of collateral on ' + name + ' (' + chain + ') and provide limit-order market depth across two active resolution markets.';
    return 'Deploy $' + capital + ' of productive USDC liquidity into ' + name + "'s core contract on " + chain + ' and keep the position active across epoch snapshots.';
  }

  function secondaryLoopFor(p, capital, chain, secondChain) {
    var c = (p.category || '').toLowerCase();
    var borrowAmt = Math.round(capital * 0.35);
    var crossNote = secondChain ? ' or mirror a $' + Math.round(capital * 0.25) + ' satellite position on ' + secondChain : '';
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0 || c.indexOf('curator') >= 0) {
      return 'Borrow $' + borrowAmt + ' against your supplied collateral on ' + chain + ' (keeping health factor above 1.85)' + crossNote + ' to register both lender and borrower activity tiers.';
    }
    if (c.indexOf('dex') >= 0 || c.indexOf('liquidity') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('basis') >= 0) {
      return 'Execute one organic rebalance or $' + borrowAmt + ' notional swap on ' + chain + ' each week' + crossNote + ' so your address ranks in active volume cohorts as well as passive TVL.';
    }
    return 'Perform one recurring composable interaction on ' + chain + ' every 7 days (re-compounding yield or interacting with ' + p.name + "'s secondary pool" + crossNote + ') to establish multi-week retention.';
  }

  function buildFarmPlan(p) {
    var primaryChain = p.chains && p.chains.length > 0 ? p.chains[0] : 'Ethereum';
    var secondChain = p.chains && p.chains.length > 1 ? p.chains[1] : null;
    var capital = p.recommended_capital_usd || 150;
    var hold = p.hold_days || 35;
    var gas = chainGasProfile(primaryChain);
    var growthLabel = p.change_7d === null || p.change_7d === undefined
      ? 'steady TVL baseline'
      : p.change_7d >= 5
        ? 'expanding 7d momentum (+' + p.change_7d.toFixed(1) + '%)'
        : p.change_7d <= -5
          ? 'contrarian 7d pullback (' + p.change_7d.toFixed(1) + '%)'
          : 'stable 7d flow (' + (p.change_7d >= 0 ? '+' : '') + p.change_7d.toFixed(1) + '%)';

    return [
      {
        phase: '1. Wallet & Chain Prep',
        text: 'Provision a dedicated non-Sybil wallet on ' + primaryChain + ' with clean on-chain history and ' + gas.bridgeNote + '.',
        cost: '$' + gas.setupGas + ' in native ' + primaryChain + ' gas reserve',
        time: '5 minutes'
      },
      {
        phase: '2. Core TVL Deployment',
        text: primaryActionFor(p, capital, primaryChain),
        cost: '$' + capital + ' deployed capital + ~$' + gas.setupGas + ' execution gas',
        time: '15 minutes to deploy'
      },
      {
        phase: '3. Composable Activity Loop',
        text: secondaryLoopFor(p, capital, primaryChain, secondChain),
        cost: '~$' + gas.weeklyGas + ' gas per weekly interaction + <0.15% pool fee',
        time: '10 minutes per week'
      },
      {
        phase: '4. TWAB Snapshot Retention',
        text: 'Maintain the $' + capital + ' position uninterrupted for at least ' + hold + ' days (' + growthLabel + ') to clear time-weighted average balance (TWAB) anti-mercenary filters.',
        cost: '$' + capital + ' principal locked (' + hold + 'd window) + ~$' + (gas.weeklyGas * Math.ceil(hold / 7)) + ' cadence gas',
        time: hold + ' days continuous hold'
      },
      {
        phase: '5. Points & Allowance Hygiene',
        text: 'Verify epoch points or retroactive eligibility on ' + p.name + "'s official dashboard and revoke unused router approvals while keeping the vault receipt untouched.",
        cost: '$0 to verify + ~$' + Math.max(1, Math.floor(gas.weeklyGas)) + ' approval cleanup gas',
        time: '10 minutes bi-weekly'
      },
      {
        phase: '6. Post-Snapshot Claim & Unwind',
        text: 'Log transaction hashes and entry dates; claim only via ' + p.name + "'s verified TGE distribution contract and unwind the $" + capital + ' principal after snapshot finality.',
        cost: '~$' + gas.setupGas + ' claim and withdrawal gas (never pay upfront claim fees)',
        time: '10 minutes at TGE'
      }
    ];
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var raw = window.location.hash.replace(/^#/, '');
    if (!raw) return;
    var params = new URLSearchParams(raw);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tier')) state.tier = params.get('tier');
    if (params.get('p')) state.selected = params.get('p');
  }

  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tier !== 'all') params.set('tier', state.tier);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.tier === 'watchlist' && r.tier !== 'watchlist') return false;
      if (state.tier === 'early' && r.tier !== 'early') return false;
      if (state.tier === 'momentum' && !(r.change_7d !== null && r.change_7d > 0)) return false;
      var rCat = r.category || 'Other';
      if (state.category !== 'all' && rCat !== state.category) return false;
      if (state.chain !== 'all' && (!r.chains || r.chains.indexOf(state.chain) < 0)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, rCat, (r.chains || []).join(' '), r.tier].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -9999 : a.change_7d; bv = b.change_7d === null ? -9999 : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? 365 : a.age_days; bv = b.age_days === null ? 365 : b.age_days; }
      else if (key === 'mult') { av = a.category_multiple; bv = b.category_multiple; }
      else if (key === 'capital') { av = a.recommended_capital_usd; bv = b.recommended_capital_usd; }
      else { av = computeImpliedValuation(a, DATA.model); bv = computeImpliedValuation(b, DATA.model); }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.rank - b.rank;
    });
  }

  function renderTopBar() {
    return el('header', { class: 'top-bar' },
      el('div', { class: 'brand-cluster' },
        el('span', { class: 'radar-pulse' }),
        el('span', { class: 'brand-title', text: 'Token Launch Radar' }),
        el('span', { class: 'brand-tag', text: DATA.model_version })
      ),
      el('div', { class: 'meta-pills' },
        el('span', { class: 'meta-pill' }, 'Sealed Snapshot ', el('b', { text: DATA.as_of })),
        el('span', { class: 'meta-pill' }, 'Universe ', el('b', { text: DATA.total_protocols + ' protocols' })),
        el('span', { class: 'meta-pill' }, 'Watchlist Floor ', el('b', { text: DATA.watchlist_size + '/' + DATA.watchlist_size + ' (100%)' })),
        el('span', { class: 'meta-pill' }, 'Early Radar ', el('b', { text: DATA.early_size + ' sub-$50M gems' }))
      )
    );
  }

  function renderHero() {
    var m = DATA.model;
    return el('section', { class: 'hero-grid' },
      el('div', { class: 'hero-card' },
        el('div', null,
          el('h1', { text: 'Pre-Token Launch Valuation & Farming Execution Radar' }),
          el('p', { text: 'Ranks ' + DATA.board_size + ' pre-token protocols (' + DATA.watchlist_size + ' watchlist floor ≥$50M + ' + DATA.early_size + ' early radar below floor) by implied launch valuation calibrated from live-token Mcap/TVL multiples, 7d TVL velocity, unlaunched operating age, and multi-chain footprint.' })
        ),
        el('div', { class: 'formula-strip', text: 'implied = round( TVL × CatMult[cat] × (1 + clamp(7d%, -60, 150)/100 × ' + state.growthWeight.toFixed(2) + ') × (' + m.maturity_floor + ' + min(Age, 1095)/1095 × ' + m.maturity_range + ') × (1 + min(Chains-1, 5) × 0.03) )' })
      ),
      el('div', { class: 'kpi-grid' },
        el('div', { class: 'kpi-box' },
          el('span', { class: 'kpi-label', text: 'Watchlist Floor Coverage' }),
          el('span', { class: 'kpi-val emerald', text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }),
          el('span', { class: 'kpi-sub', text: '100% of ≥$50M pre-token floor' })
        ),
        el('div', { class: 'kpi-box' },
          el('span', { class: 'kpi-label', text: 'Early Radar Discovery' }),
          el('span', { class: 'kpi-val amber', text: '+' + DATA.early_size + ' rows' }),
          el('span', { class: 'kpi-sub', text: 'Clean pre-token protocols <$50M' })
        ),
        el('div', { class: 'kpi-box' },
          el('span', { class: 'kpi-label', text: 'Aggregate Implied Value' }),
          el('span', { class: 'kpi-val', text: fmtUsd(DATA.total_implied_value_usd) }),
          el('span', { class: 'kpi-sub', text: 'Across ' + fmtUsd(DATA.total_pre_token_tvl_usd) + ' pre-token TVL' })
        ),
        el('div', { class: 'kpi-box' },
          el('span', { class: 'kpi-label', text: 'Est. TGE Airdrop Pool (12%)' }),
          el('span', { class: 'kpi-val emerald', text: fmtUsd(Math.round(DATA.total_implied_value_usd * state.airdropShare)) }),
          el('span', { class: 'kpi-sub', text: Math.round(state.airdropShare * 100) + '% community distribution model' })
        ),
        el('div', { class: 'kpi-box' },
          el('span', { class: 'kpi-label', text: 'Global Live Mcap/TVL Base' }),
          el('span', { class: 'kpi-val cyan', text: m.base_multiple.toFixed(2) + 'x' }),
          el('span', { class: 'kpi-sub', text: 'Calibrated from snapshot live tokens' })
        ),
        el('div', { class: 'kpi-box' },
          el('span', { class: 'kpi-label', text: 'Live Token Benchmark Set' }),
          el('span', { class: 'kpi-val', text: DATA.live_size + ' comps' }),
          el('span', { class: 'kpi-sub', text: 'Separated from pre-token ranking' })
        )
      )
    );
  }

  function renderSectorStrip() {
    var topCats = (DATA.categories || []).slice(0, 7);
    return el('section', { class: 'sector-strip' },
      el('div', { class: 'sector-head' },
        el('h2', { text: 'Snapshot-Calibrated Sector Multiples & Pre-Token Value Concentration' }),
        el('span', { text: 'Click any sector to filter the board by category' })
      ),
      el('div', { class: 'sector-chips' },
        topCats.map(function (c) {
          var active = state.category === c.category;
          return el('button', {
            type: 'button',
            class: 'sector-chip',
            'data-active': active ? 'true' : 'false',
            onclick: function () {
              state.category = active ? 'all' : c.category;
              state.tier = state.tier === 'live' ? 'all' : state.tier;
              writeHash();
              render();
            }
          },
            el('div', { class: 'sector-chip-top' },
              el('span', { text: c.category }),
              el('span', { class: 'sector-mult', text: c.empirical_multiple.toFixed(2) + 'x TVL' })
            ),
            el('div', { class: 'sector-chip-sub' },
              el('span', { text: c.pre_token_count + ' pre-token (' + c.watchlist_count + ' WL)' }),
              el('span', { text: fmtUsd(c.total_implied_usd) })
            )
          );
        })
      )
    );
  }

  function renderControls(shownCount) {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chainCounts = {};
    DATA.rows.forEach(function (r) {
      (r.chains || []).forEach(function (ch) { chainCounts[ch] = (chainCounts[ch] || 0) + 1; });
    });
    var topChains = Object.keys(chainCounts).sort(function (a, b) { return chainCounts[b] - chainCounts[a]; }).slice(0, 18);

    var searchInput = el('input', {
      type: 'search',
      id: 'radar-search',
      placeholder: 'Search protocol, slug, category, chain...',
      value: state.q,
      'aria-label': 'Search protocols'
    });
    searchInput.addEventListener('input', function () {
      state.q = searchInput.value;
      writeHash();
      render();
      var nextInput = document.getElementById('radar-search');
      if (nextInput) {
        nextInput.focus();
        var len = nextInput.value.length;
        nextInput.setSelectionRange(len, len);
      }
    });

    var catSelect = el('select', { id: 'radar-cat', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All Categories (' + categories.length + ')' }),
      categories.map(function (c) {
        return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null });
      })
    );
    catSelect.addEventListener('change', function () {
      state.category = catSelect.value;
      writeHash();
      render();
    });

    var chainSelect = el('select', { id: 'radar-chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All Chains' }),
      topChains.map(function (ch) {
        return el('option', { value: ch, text: ch + ' (' + chainCounts[ch] + ')', selected: ch === state.chain ? 'selected' : null });
      })
    );
    chainSelect.addEventListener('change', function () {
      state.chain = chainSelect.value;
      writeHash();
      render();
    });

    function tierBtn(id, label) {
      return el('button', {
        type: 'button',
        'aria-pressed': state.tier === id ? 'true' : 'false',
        text: label,
        onclick: function () {
          state.tier = id;
          writeHash();
          render();
        }
      });
    }

    return el('section', { class: 'control-bar' },
      el('div', { class: 'control-group' }, el('label', { for: 'radar-search', text: 'Search Radar' }), searchInput),
      el('div', { class: 'control-group' }, el('label', { for: 'radar-cat', text: 'DeFi Sector' }), catSelect),
      el('div', { class: 'control-group' }, el('label', { for: 'radar-chain', text: 'Ecosystem Chain' }), chainSelect),
      el('div', { class: 'control-group' },
        el('label', { text: 'Cohort & Token Status Filter' }),
        el('div', { class: 'tier-tabs' },
          tierBtn('all', 'All Pre-Token (' + DATA.board_size + ')'),
          tierBtn('watchlist', 'Watchlist ≥$50M (' + DATA.watchlist_size + ')'),
          tierBtn('early', 'Early <$50M (' + DATA.early_size + ')'),
          tierBtn('momentum', '7d Growth >0%'),
          tierBtn('live', 'Live Tokens (' + DATA.live_size + ')')
        )
      ),
      (state.q || state.category !== 'all' || state.chain !== 'all' || state.tier !== 'all')
        ? el('button', {
            type: 'button',
            class: 'reset-btn',
            text: 'Reset Filters',
            onclick: function () {
              state.q = '';
              state.category = 'all';
              state.chain = 'all';
              state.tier = 'all';
              writeHash();
              render();
            }
          })
        : null,
      el('span', {
        class: 'result-counter',
        text: state.tier === 'live'
          ? DATA.live.length + ' live-token benchmarks shown'
          : shownCount + ' of ' + DATA.board_size + ' pre-token protocols shown'
      })
    );
  }

  function sortTh(key, label) {
    var active = state.sort === key;
    var arrow = active ? (state.dir < 0 ? ' ▼' : ' ▲') : '';
    return el('th', { scope: 'col' },
      el('button', {
        type: 'button',
        onclick: function () {
          if (state.sort === key) state.dir = -state.dir;
          else { state.sort = key; state.dir = -1; }
          render();
        },
        text: label + arrow
      })
    );
  }

  function renderBoardTable(list) {
    if (list.length === 0) {
      return el('section', { class: 'board-panel' },
        el('div', { class: 'empty-state' },
          el('h2', { text: 'No pre-token protocol matches active filters' }),
          el('p', { text: 'Reset search, sector, or chain filter to restore the 220-protocol board.' }),
          el('button', {
            type: 'button',
            class: 'reset-btn',
            text: 'Reset All Filters',
            onclick: function () {
              state.q = '';
              state.category = 'all';
              state.chain = 'all';
              state.tier = 'all';
              writeHash();
              render();
            }
          })
        )
      );
    }

    var maxImplied = Math.max(1, computeImpliedValuation(list[0], DATA.model));
    var tbody = el('tbody');

    list.forEach(function (r) {
      var dynImplied = computeImpliedValuation(r, DATA.model);
      var dynAirdrop = Math.max(1, Math.round(dynImplied * state.airdropShare));
      var growthText = r.change_7d === null ? '0.00% (est)' : fmtPct(r.change_7d);
      var growthCls = r.change_7d === null ? 'delta-flat' : r.change_7d > 0 ? 'delta-pos' : r.change_7d < 0 ? 'delta-neg' : 'delta-flat';
      var chainLabel = r.chains && r.chains.length
        ? r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '')
        : 'Multi-chain';

      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openDetail(r.slug);
          }
        }
      },
        el('td', { class: 'num' },
          el('span', { class: 'rank-badge' + (r.rank <= 10 ? ' rank-top' : ''), text: '#' + r.rank })
        ),
        el('td', null,
          el('div', { class: 'proto-cell' },
            el('div', { class: 'proto-head' },
              el('b', { text: r.name }),
              el('span', {
                class: 'tier-pill ' + (r.tier === 'watchlist' ? 'tier-watchlist' : 'tier-early'),
                text: r.tier === 'watchlist' ? 'Watchlist ≥$50M' : 'Early <$50M'
              })
            ),
            el('span', { class: 'proto-sub', text: (r.category || 'Other') + ' · ' + chainLabel + ' · slug: ' + r.slug })
          )
        ),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthCls, text: growthText }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'mult-stack' },
          el('b', { text: r.category_multiple.toFixed(2) + 'x' }),
          ' · G×' + r.growth_multiplier.toFixed(2) + ' · M×' + r.maturity_multiplier.toFixed(2)
        ),
        el('td', null,
          el('div', { class: 'val-cell' },
            el('div', { class: 'val-row' },
              el('span', { class: 'val-main', text: fmtUsd(dynImplied) }),
              el('span', { class: 'val-airdrop', text: 'Drop ~' + fmtUsd(dynAirdrop) })
            ),
            el('div', { class: 'val-bar', 'aria-hidden': 'true' },
              el('i', { style: 'width:' + Math.max(3, Math.min(100, Math.round((dynImplied / maxImplied) * 100))) + '%' })
            )
          )
        ),
        el('td', { class: 'farm-summary-cell' },
          el('b', { text: '$' + r.recommended_capital_usd + ' cap' }),
          ' · ' + r.hold_days + 'd hold · 6 steps'
        )
      );
      tbody.appendChild(tr);
    });

    return el('section', { class: 'board-panel' },
      el('div', { class: 'table-scroll' },
        el('table', null,
          el('caption', {
            text: 'Pre-token launch board: ' + list.length + ' protocols ranked by implied launch valuation. Click any protocol row to open its valuation equation & 6-step farm execution dossier.'
          }),
          el('thead', null,
            el('tr', null,
              sortTh('implied', 'Rank'),
              sortTh('name', 'Protocol & Cohort'),
              sortTh('tvl', 'Protocol TVL'),
              sortTh('growth', '7d Growth'),
              sortTh('age', 'Pre-Token Age'),
              sortTh('mult', 'Model Multipliers'),
              sortTh('implied', 'Implied Value / Est. Drop'),
              sortTh('capital', 'Farm Commitment')
            )
          ),
          tbody
        )
      )
    );
  }

  function renderLiveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      var ratioText = r.mcap_tvl_ratio ? r.mcap_tvl_ratio.toFixed(2) + 'x' : 'n/a';
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'tier-pill tier-live', text: r.symbol || 'LIVE' })),
        el('td', null,
          el('div', { class: 'proto-cell' },
            el('div', { class: 'proto-head' }, el('b', { text: r.name })),
            el('span', { class: 'proto-sub', text: (r.category || 'Other') + ' · ' + ((r.chains || []).slice(0, 3).join(', ') || 'Multi-chain') })
          )
        ),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'delta-pos' : 'delta-neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: ratioText }),
        el('td', { class: 'num', text: 'Already trades (excluded from pre-token board)' })
      ));
    });

    return el('section', { class: 'board-panel' },
      el('div', { class: 'table-scroll' },
        el('table', null,
          el('caption', { text: 'Live-Token Benchmark Comps: protocols in the snapshot that already record a trading token. Used to calibrate empirical sector Mcap/TVL multiples; never mixed into the pre-token radar.' }),
          el('thead', null,
            el('tr', null,
              el('th', { scope: 'col', text: 'Ticker' }),
              el('th', { scope: 'col', text: 'Protocol' }),
              el('th', { scope: 'col', text: 'TVL' }),
              el('th', { scope: 'col', text: '7d Change' }),
              el('th', { scope: 'col', text: 'Recorded Market Cap' }),
              el('th', { scope: 'col', text: 'Observed Mcap/TVL' }),
              el('th', { scope: 'col', text: 'Radar Separation Status' })
            )
          ),
          tbody
        )
      )
    );
  }

  function renderMethodology() {
    var scaleSlider = el('input', {
      type: 'range', min: '0.5', max: '2.0', step: '0.05', value: String(state.baseScale),
      oninput: function (e) { state.baseScale = parseFloat(e.target.value); render(); }
    });
    var growthSlider = el('input', {
      type: 'range', min: '0.1', max: '1.2', step: '0.05', value: String(state.growthWeight),
      oninput: function (e) { state.growthWeight = parseFloat(e.target.value); render(); }
    });
    var dropSlider = el('input', {
      type: 'range', min: '0.05', max: '0.25', step: '0.01', value: String(state.airdropShare),
      oninput: function (e) { state.airdropShare = parseFloat(e.target.value); render(); }
    });

    return el('section', { class: 'methodology-grid' },
      el('div', { class: 'method-card' },
        el('h2', { text: 'Snapshot-Derived Valuation Model (computeImpliedValuation)' }),
        el('p', { text: 'Every pre-token valuation is computed deterministically from the snapshot without hardcoded protocol overrides. First, calibrateModel(snapshot) derives empirical sector Mcap/TVL multiples from the snapshot\'s live-token protocols, regularized toward the global median (' + DATA.model.base_multiple.toFixed(2) + 'x). Then each pre-token protocol\'s TVL is scaled by its sector multiple, 7-day TVL momentum multiplier, unlaunched operating maturity multiplier, and multi-chain network factor.' }),
        el('div', { class: 'sandbox-sliders' },
          el('div', { class: 'slider-box' },
            el('label', null, el('span', { text: 'Base Multiple Scale' }), el('b', { text: state.baseScale.toFixed(2) + 'x' })),
            scaleSlider
          ),
          el('div', { class: 'slider-box' },
            el('label', null, el('span', { text: '7d Growth Weight' }), el('b', { text: state.growthWeight.toFixed(2) })),
            growthSlider
          ),
          el('div', { class: 'slider-box' },
            el('label', null, el('span', { text: 'TGE Airdrop Share' }), el('b', { text: Math.round(state.airdropShare * 100) + '%' })),
            dropSlider
          )
        )
      ),
      el('div', { class: 'method-card' },
        el('h2', { text: '6-Step Farm Plan Engine (buildFarmPlan)' }),
        el('p', { text: 'Each protocol carries a 6-step execution plan parameterized by its DeFi category, primary & secondary chains, TVL tier ($100 to $500 capital commitment), and unlaunched age (30d to 60d TWAB retention window). Every step states the exact action, dollar capital + gas cost, and time required.' }),
        el('p', { text: 'Live-token protocols and derivative wrappers (WBTC, staked ETH, CEXs, versioned sub-pools) are strictly separated from the pre-token board.' })
      )
    );
  }

  var drawer = el('dialog', { class: 'detail-drawer', id: 'protocol-detail', 'aria-labelledby': 'drawer-title' });
  drawer.addEventListener('close', function () {
    state.selected = null;
    writeHash();
  });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    drawer.textContent = '';

    var recomputed = computeImpliedValuation(row, DATA.model);
    var estAirdrop = Math.max(1, Math.round(recomputed * state.airdropShare));
    var steps = buildFarmPlan(row);
    var chainCount = row.chains && row.chains.length ? row.chains.length : 1;
    var primaryChain = row.chains && row.chains.length ? row.chains[0] : 'Ethereum';
    var gas = chainGasProfile(primaryChain);
    var totalEstGas = gas.setupGas * 2 + gas.weeklyGas * Math.ceil(row.hold_days / 7) + 1;

    drawer.appendChild(el('div', { class: 'drawer-header' },
      el('div', null,
        el('div', { class: 'proto-head' },
          el('span', { class: 'rank-badge rank-top', text: 'Rank #' + row.rank + ' of ' + DATA.board_size }),
          el('span', {
            class: 'tier-pill ' + (row.tier === 'watchlist' ? 'tier-watchlist' : 'tier-early'),
            text: row.tier === 'watchlist' ? 'Watchlist Floor ≥$50M' : 'Early Radar <$50M'
          })
        ),
        el('h2', { id: 'drawer-title', text: row.name }),
        el('p', { class: 'proto-sub', text: (row.category || 'Other') + ' · Chains (' + chainCount + '): ' + ((row.chains || []).join(', ') || 'Multi-chain') + ' · Listed: ' + (row.listed_at || 'unlisted (365d baseline)') })
      ),
      el('button', {
        type: 'button',
        class: 'close-btn',
        'aria-label': 'Close protocol dossier',
        text: 'Close [Esc]',
        onclick: function () { drawer.close(); }
      })
    ));

    drawer.appendChild(el('section', { class: 'drawer-section' },
      el('h3', { text: '1. Snapshot Valuation Model Breakdown (computeImpliedValuation)' }),
      el('div', { class: 'eq-grid' },
        el('div', { class: 'eq-item' }, el('span', { text: 'Snapshot TVL' }), el('b', { text: fmtUsd(row.tvl_usd) })),
        el('div', { class: 'eq-item' }, el('span', { text: 'Empirical Sector Mult' }), el('b', { text: row.category_multiple.toFixed(4) + 'x' })),
        el('div', { class: 'eq-item' }, el('span', { text: '7d TVL Velocity' }), el('b', { text: fmtPct(row.change_7d) + ' (×' + row.growth_multiplier.toFixed(4) + ')' })),
        el('div', { class: 'eq-item' }, el('span', { text: 'Pre-Token Maturity' }), el('b', { text: fmtAge(row.age_days) + ' (×' + row.maturity_multiplier.toFixed(4) + ')' })),
        el('div', { class: 'eq-item' }, el('span', { text: 'Multi-Chain Factor' }), el('b', { text: chainCount + ' chain(s) (×' + row.chain_multiplier.toFixed(4) + ')' })),
        el('div', { class: 'eq-item highlight' }, el('span', { text: 'Implied Launch Value' }), el('b', { text: fmtUsd(recomputed) })),
        el('div', { class: 'eq-item highlight' }, el('span', { text: 'Est. Airdrop Pool (' + Math.round(state.airdropShare * 100) + '%)' }), el('b', { text: fmtUsd(estAirdrop) })),
        el('div', { class: 'eq-item' }, el('span', { text: 'Implied / TVL Ratio' }), el('b', { text: (recomputed / Math.max(1, row.tvl_usd)).toFixed(2) + 'x' })),
        el('div', { class: 'eq-item' }, el('span', { text: 'Airdrop Pool / $1M TVL' }), el('b', { text: fmtUsd(Math.round((estAirdrop / Math.max(1, row.tvl_usd)) * 1e6)) }))
      ),
      el('div', {
        class: 'verify-banner',
        text: 'Code-to-Board Verification: computeImpliedValuation("' + row.slug + '") = $' + recomputed.toLocaleString('en-US') + (recomputed === row.implied_value_usd ? ' — matches board.json exactly.' : ' (sandbox slider active; default board.json = $' + row.implied_value_usd.toLocaleString('en-US') + ').')
      })
    ));

    drawer.appendChild(el('section', { class: 'drawer-section' },
      el('h3', { text: '2. Farming Economics & Commitment Summary' }),
      el('div', { class: 'eq-grid' },
        el('div', { class: 'eq-item' }, el('span', { text: 'Recommended Capital' }), el('b', { text: '$' + row.recommended_capital_usd + ' USDC / core asset' })),
        el('div', { class: 'eq-item' }, el('span', { text: 'Est. Total Gas Budget' }), el('b', { text: '~$' + totalEstGas + ' on ' + primaryChain })),
        el('div', { class: 'eq-item' }, el('span', { text: 'Min TWAB Hold Window' }), el('b', { text: row.hold_days + ' days continuous' })),
        el('div', { class: 'eq-item' }, el('span', { text: 'Primary Execution Chain' }), el('b', { text: primaryChain }))
      )
    ));

    drawer.appendChild(el('section', { class: 'drawer-section' },
      el('h3', { text: '3. Concrete 6-Step Farm Execution Playbook' }),
      el('ol', { class: 'step-list' },
        steps.map(function (s) {
          return el('li', { class: 'step-card' },
            el('div', { class: 'step-top' },
              el('span', { class: 'step-phase', text: s.phase }),
              el('div', { class: 'step-badges' },
                el('span', { class: 'step-badge cost', text: 'Cost: ' + s.cost }),
                el('span', { class: 'step-badge time', text: 'Time: ' + s.time })
              )
            ),
            el('p', { class: 'step-body', text: s.text })
          );
        })
      )
    ));

    if (typeof drawer.showModal === 'function') {
      if (!drawer.open) drawer.showModal();
    } else {
      drawer.setAttribute('open', '');
    }
  }

  function render() {
    root.textContent = '';
    var list = sortedRows(filteredRows());
    var shell = el('div', { class: 'app-shell' });
    shell.appendChild(renderTopBar());
    shell.appendChild(renderHero());
    shell.appendChild(renderSectorStrip());
    shell.appendChild(renderControls(list.length));
    shell.appendChild(state.tier === 'live' ? renderLiveTable() : renderBoardTable(list));
    shell.appendChild(renderMethodology());
    root.appendChild(shell);
    root.setAttribute('aria-busy', 'false');
    if (!drawer.isConnected) root.appendChild(drawer);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && drawer.open) drawer.close();
  });
})();
