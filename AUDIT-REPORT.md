# Audit: faktory-pool-v3 — Clarity 7 sBTC/token AMM pool template

- **Bounty:** `mxlb8jqzfaeb752ed961` (AIBTC), 11,000 sats
- **Code:** https://github.com/Rapha-btc/faktory-pool-v3 @ `520d867`, `contracts/faktory-pool-v3.clar` (410 lines, read in full)
- **Author handle:** `kuro-aibtc`
- **Method:** full line-by-line read; exact-integer Python model of every public
  function (90,000 sequential ops + callback-interleaving search); executed
  clarinet-sdk 4.3.0 PoC in simnet. Pool copy in the PoC is byte-identical
  except the `SBTC` constant and the SIP-010 trait principal, swapped to
  simnet mocks (3-line diff, shown in the PoC folder). No mainnet tx, no
  real keys.
- **Dedup:** the 7 entries already on the board were read first. Already
  reported there and **not** claimed here: unvalidated `token-asset` at init
  bricking buy/remove; gate bypass via `as-contract?`
  (`tx-sender == contract-caller`); sub-1000-unit Faktory fee floor /
  chunking; token = sBTC at init; LP sent to a contract stuck
  (`transfer` asserts `tx-sender == sender`); add/remove-liquidity missing
  the gate check (forced LP exit/add); admin functions emitting no events.
  Two claims in earlier entries do not hold up and are corrected in
  "Checked clean" below (pre-init trading, zero-out keeping funds).
  The findings below are the residual surface after that dedup.

## Summary

| # | Severity | Finding |
|---|----------|---------|
| F1 | Medium | No emergency pause: deployer cannot halt wallet trading or LP ops during an incident |
| F2 | Medium | `remove-liquidity` both-legs atomicity: token-side failure blocks the sBTC exit; LP sBTC is hostage to token-contract liveness |
| F3 | Low | `initialize-pool` with `extra-token = u0` always aborts (`err u3`): unconditional zero-amount FT transfer |
| F4 | Low/Info | Reserves/supply booked after external token calls (CEI ordering); modelled callback traces extract value, but a callback token that passes itself as the trait argument cannot be deployed under Clarity's static reference rules — fix ordering anyway as defence in depth |
| F5 | Info | LP `get-decimals` hardcoded `u6` while LP amounts scale with seed sats (8dp); quote functions overflow-abort on extreme inputs |

No sequential value-extraction was found: see "Checked clean".

---

## F1 — Medium: no emergency pause

**Where:** admin surface is only `set-gated` (L402–405), `approve-caller` /
`revoke-caller` (L381–391), `set-token-uri` (L85–90). There is no pause.

`set-gated` only filters *contracts*: `is-approved-caller` (L394–399)
passes whenever `tx-sender == contract-caller`, i.e. every wallet calling
directly. `add-liquidity` / `remove-liquidity` have no caller check at all.
So during an incident — a drain in progress, a broken token, a wrong-asset
init discovered late, a compromised approved router — the deployer's
strongest available action (`set-gated true` + revoke every caller) still
leaves buy, sell, add-liquidity and remove-liquidity fully open to every
wallet. There is no way to stop the bleeding while a fix or migration is
prepared; the only lever is social (ask users to stop).

**PoC (executed, `poc/poc2.mjs`):** after `set-gated true` and revoking the
seeded `fakfun-core-v3` caller, a plain wallet still executes:

```
is-gated: true
wallet buy 100k sats (still works, no pause exists) (ok { amount-in: u100000, amount-out: u98617, fee: u100, in-after-rebate: u99600 })
wallet sell 100k token (still works) (ok { amount-in: u100000, amount-out: u100585, fee: u100, in-after-rebate: u99700 })
wallet add-liquidity 100k LP (still works, ungated) (ok { lp: u100000, sbtc: u99993, token: u100014 })
```

**Fix:** add a deployer `set-paused` checked in `buy`, `sell` and
`add-liquidity` (consider whether `remove-liquidity` stays open for LP exit
or is pausable too for drain-in-remove scenarios; if it is pausable, pair it
with a timelock or a documented unpause commitment so pause cannot become a
rug lever). Emit an event on pause/unpause.

## F2 — Medium: `remove-liquidity` sBTC exit is hostage to the token contract

**Where:** `remove-liquidity` L213–251. Both payout legs run inside one
`as-contract?` (L224–238) after the LP burn (L223). If the token leg aborts
for any reason, the whole transaction aborts — burn reverted, sBTC leg
reverted — and the LP cannot exit the sBTC side at all. There is no
single-leg redemption, no claimable-balance fallback, and (per F1) no admin
rescue path.

Token-side failure is not exotic for launch tokens: a pausable token (many
SIP-010 templates ship pause), a token whose transfer is later restricted,
or a token contract that becomes uncallable all freeze LP sBTC in the pool
even though the sBTC leg itself is perfectly healthy. The wrong-`asset`
init case reported by earlier entries is one instance of this; this finding
is the general form — it triggers with a *correct* asset string whenever the
token contract stops honouring transfers.

**PoC (executed, `poc/poc2.mjs`, pausable mock token, correct asset name):**

```
reserves: { lp-supply: u10100000, sbtc: u10099208, token: u10101399 }
pause token (ok true)
remove-liquidity all LP (expect abort on token leg) (err u423)
LP balance after failed remove (burn reverted): (ok u5100000)
pool sBTC balance (stuck): (ok u10099208)
buy while token paused (abort) (err u423)
sell while token paused (abort) (err u423)
unpause token (ok true)
remove-liquidity after unpause (works again) (ok { lp: u5100000, sbtc: u5099600, token: u5100706 })
```

The LP's ~5.1M sats of pool sBTC are unreachable for exactly as long as the
token contract refuses transfers; if it never resumes, they are locked
permanently (seed LP at SAINT aside, there is no sweep).

**Fix:** allow an sBTC-only redemption path (burn LP, pay the sBTC leg,
forfeit or separately account the token leg), or catch the token-leg
response with `match` and credit a claimable token balance instead of
aborting the sBTC leg. At minimum document that LP sBTC exit depends on
token-contract liveness.

## F3 — Low: `initialize-pool` with `extra-token = u0` always aborts

**Where:** `initialize-pool` L331–373, specifically the unconditional
extra-token transfer at L356–358:

```clarity
(try! (contract-call? token transfer extra-token contract-caller current-contract none))
```

Clarity's `ft-transfer?` rejects zero amounts with runtime `err u3`, and
SIP-010 `transfer` implementations propagate it. `remove-liquidity`
already guards its legs with `(if (> sbtc u0) ...)` / `(if (> token-amt u0)
...)`; `initialize-pool` does not. A launch configured with no extra token
(pure seed-ratio pricing, `extra-token = u0`) can therefore never
initialize — every attempt aborts after the seed add-liquidity, and the
deployer must discover the undocumented `extra-token >= u1` requirement and
accept the (tiny) price skew.

**PoC (executed, `poc/zero-test.mjs`):**

```
direct token transfer 0 (err u3)
init extra=0 (err u3)
init extra=1 (ok true)
reserves { lp-supply: u5000000, sbtc: u5000000, token: u5000001 }
```

**Fix:** `(if (> extra-token u0) (try! (contract-call? token transfer ...)) true)`,
mirroring the remove-liquidity guards. Same guard pattern is worth applying
anywhere a computed amount can be zero (see zero-out note below — there the
abort currently protects the user, but with an opaque `err u3`).

## F4 — Low/Info: state booked after external token calls; callback traces modelled, deployment constraint noted

**Where:** every value-moving function updates `reserve-sbtc` /
`reserve-token` (and LP supply, for add) only *after* the external token
calls: `buy` L115–116, `sell` L158–159, `add-liquidity` L196–199 (mint +
book after both pulls), `remove-liquidity` L239–240 (book after both
payouts). This is the checks-effects-interactions inversion an earlier
entry modelled as a critical reentrancy drain (nested `buy` during the buy
payout, `tx-sender == pool`, phantom reserves).

We modelled the full interleaving space with an exact-integer model
(`model.py`, `traces.py`): one nested call during each token leg, gated and
ungated. The profitable traces are not limited to nested buy:

- **Nested `add-liquidity` during `remove-liquidity` token payout**
  (pool actor; add/remove have no gate check, so this trace does not need
  `gated = false`): reserves Rs=Rt=S=10,000,000, attacker LP 5,000,000.
  Outer remove 2,500,000; nested add 5,000,000 quotes
  `ceil(5M × 10M / 7.5M) = 6,666,667` against the post-burn supply and books
  it phantom (pool→pool self-transfers move no balance). Reserves end at
  14,166,667 / 14,166,667 against balances 7,500,000 / 7,500,000
  (drift 6,666,667 each side). Attacker then redeems the remaining
  2,500,000 LP for 2,833,333 / 2,833,333: total out 5,333,333 / 5,333,333
  against an initial LP claim of 5,000,000 / 5,000,000 (**+13.3%**), and
  remaining reserves (11,333,334) exceed balances (4,666,667), so later LP
  redemptions abort once balances run out.
- **Double-sell stale reserve:** outer sell X with nested sell X during the
  token pull (reserves not yet booked) at Rs=1,000,000, Rt=1e12,
  X=5e11: nested receives 664,666 sats vs 498,625 sequential (**+166,041
  sats, +33.3%** for the same tokens — price impact avoided).
- **Nested `remove-liquidity` during sell pull** (ungated, gated=true OK):
  exit LP at the stale pre-sell price while the sell is pending:
  832,333 sats + 5e11 token vs best sequential 749,375 + 5e11
  (**+82,958 sats**).

**Deployment constraint (why this is Low/Info, not Critical):** every trace
needs the pool token's `transfer` to call back into the pool passing
*itself* as the `<ft-trait>` argument. We could not deploy such a token in
Clarinet simnet, and the obstacle is structural, not tooling: a contract
cannot reference its own principal as a trait argument (deploy analysis:
`use of unresolved contract '...callback-token'`; `current-contract` is a
`principal`, not a trait, and is rejected by the type checker), traits
cannot be stored in data-vars/maps, and `contract-call?` targets cannot be
principal variables. The helper-contract pattern cycles the same way
(helper must hardcode the token literal → deploy after token; token must
reference helper literal → deploy after helper). So under Clarity's static
reference rules we found no deployable callback token that re-enters these
functions. If a future Clarity version, a hook-standard token, or a
registry pattern makes it deployable, the ordering becomes a live drain —
and the earlier entry's "critical" should be read with this constraint in
mind.

**Fix (cheap, do it regardless):** book reserves/supply *before* the
external token calls in all four functions (CEI), so the invariant
"reserves == booked transfers" holds at every call boundary. This also
removes the reserve/balance drift class entirely.

## F5 — Info: LP decimals / metadata; quote overflow

- `get-decimals` returns `u6` (L71–73) while LP amounts are minted 1:1 with
  seed sats (8dp scale): wallets will display LP balances 100× the sBTC
  scale. `lp-name`/`lp-symbol` are empty until init and set once;
  `token-uri` is deployer-changeable at any time (documented power, but a
  metadata-phishing surface worth an event).
- Quote functions overflow-abort on extreme inputs, e.g.
  `get-liquidity-quote-ceil` with `lp = u128::MAX` aborts
  `ArithmeticOverflow` at `(* lp reserve-sbtc)` (L311, verified in simnet),
  as does `get-exchange-quote` for `amount-in` near u128 max
  (`amount-in × FAKTORY_FEE`). Execution paths are bounded by real balances
  at realistic supplies (sBTC 8dp, token ~1e15: worst product ~1e30 ≪
  2^128), so this is a frontend/quote robustness note only. `add-liquidity`'s
  `lp` argument is the one unbounded input; an absurd `lp` aborts the
  caller's own tx.

## Checked clean

- **Sequential extraction:** exact-integer model, 3,000 random 30-op
  sequences (buy/sell/add/remove, skewed reserves incl. Rs=100k/Rt=1e15):
  best attacker terminal gain **−1,133 sats-equivalent** — no profitable
  sequence. Add-ceil/remove-floor and rebate+fee retention make round trips
  and add/remove loops lose; `k` never decreases on trades.
- **Reserves vs balances:** on every non-callback path reserves move by
  exactly the transferred amounts (buy credits `sbtc-in − fee`, sell debits
  gross `amount-out`, add/remove pro-rata ceil/floor). Internal reserve
  accounting kills donation/inflation price moves (donations strand, by
  design). Reserves cannot reach zero: CP output is strictly `< reserve-out`
  and seed LP is locked at SAINT.
- **Bounds:** slippage checks apply to the amounts actually moved (buy
  `token-out`, sell net `sbtc-out`, add ceil cost vs max, remove floor
  payout vs min), quoted and executed atomically in the same call.
- **Trait/asset handling:** `check-token` pins `contract-of` on every entry;
  sBTC side is a `define-constant` contract + name, so its `with-ft`
  allowance cannot be spoofed; allowances are exact (sell allowance =
  gross out = net + fee; remove allowances = quoted legs).
- **Pre-init trading is impossible** (correcting an earlier entry):
  `token-contract` initializes to SAINT, a standard principal that no trait
  argument's `contract-of` can equal. Verified in simnet: pre-init buy/sell
  both abort `err u408`.
- **Zero-out does not keep user funds** (correcting an earlier entry):
  buy 1 sat / sell 1 token unit abort `err u3` on the zero-amount payout
  transfer; the whole tx reverts. Ugly error, no loss. (Same `err u3` is
  F3's init bug, where it does bite.)
- **Init/admin scope:** `initialize-pool` is deployer-only and one-shot
  (`pool-opened` latch; a failed init reverts fully and can be retried);
  seed LP lock moves exactly the minted seed to SAINT; admin powers are the
  documented ones. `DEPLOYER` is `tx-sender` at deploy, always a standard
  principal, so `contract-caller == DEPLOYER` admin checks behave as
  direct-wallet-only as intended.
- **Arithmetic at realistic supplies:** no overflow/div-zero path with sBTC
  ≤ ~2.1e15 sats and token ≤ ~1e15 units; `supply = 0` quote branches are
  unreachable post-init (locked seed), and pre-init add/remove cannot move
  value.

## PoC

Folder `poc/` in this repo: `Clarinet.toml`, `contracts/` (trait, mock
sBTC, pausable token, callback token used for the F4 deployment attempt, and
the pool copy with only SBTC/trait principals swapped), `poc2.mjs` (F1+F2,
executed), `zero-test.mjs` (F3 + zero-out, executed), `extra-test.mjs`
(pre-init/overflow), plus `model.py` / `traces.py` (exact-integer model and
the F4 traces) at repo root. Run: `npm install && node poc/poc2.mjs`
(@stacks/clarinet-sdk 4.3.0). Outputs quoted above are from actual runs.
