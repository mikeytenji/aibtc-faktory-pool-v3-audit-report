#!/usr/bin/env python3
"""Exact integer model of faktory-pool-v3.clar @520d867.
Search: (1) sequential op sequences, (2) one nested callback op during the
token leg of buy/sell/add/remove (reserves booked only after external calls).
Attacker value = sBTC + token * initial marginal price (Rs0/Rt0), exact Fraction.
"""
from fractions import Fraction
import random, copy

PREC = 1_000_000; REBATE = 3000; FEE = 1000

class Pool:
    def __init__(self, Rs, Rt, S, a_s, a_t, a_lp):
        self.Rs, self.Rt, self.S = Rs, Rt, S
        self.Bs, self.Bt = Rs, Rt          # pool actual balances
        self.a_s, self.a_t, self.a_lp = a_s, a_t, a_lp
        self.fees = 0
    def clone(self): return copy.deepcopy(self)
    def value(self, p):  # attacker value in sats at price p sats/token
        return Fraction(self.a_s) + Fraction(self.a_t) * p
    # ---- quotes (exact contract formulas) ----
    def quote_buy(self, x):
        fee = x * FEE // PREC
        iar = (x - fee) * (PREC - REBATE) // PREC
        out = iar * self.Rt // (self.Rs + iar) if (self.Rs + iar) else 0
        return fee, iar, out
    def quote_sell(self, x):
        iar = x * (PREC - REBATE) // PREC
        gross = iar * self.Rs // (self.Rt + iar) if (self.Rt + iar) else 0
        fee = gross * FEE // PREC
        return gross, fee, gross - fee
    def quote_add(self, lp):
        cs = -(-lp * self.Rs // self.S); ct = -(-lp * self.Rt // self.S)
        return cs, ct
    def quote_remove(self, lp):
        return lp * self.Rs // self.S, lp * self.Rt // self.S
    # ---- sequential ops (attacker actor) ----
    def buy(self, x):
        if x <= 0 or self.a_s < x: return False
        fee, iar, out = self.quote_buy(x)
        if out > self.Bt: return False
        self.a_s -= x; self.a_t += out; self.fees += fee
        self.Rs += x - fee; self.Rt -= out; self.Bs += x - fee; self.Bt -= out
        return True
    def sell(self, x):
        if x <= 0 or self.a_t < x: return False
        gross, fee, out = self.quote_sell(x)
        if gross > self.Bs: return False
        self.a_t -= x; self.a_s += out; self.fees += fee
        self.Rt += x; self.Rs -= gross; self.Bt += x; self.Bs -= gross
        return True
    def add(self, lp):
        if lp <= 0: return False
        cs, ct = self.quote_add(lp)
        if cs == 0 or ct == 0 or self.a_s < cs or self.a_t < ct: return False
        self.a_s -= cs; self.a_t -= ct; self.a_lp += lp; self.S += lp
        self.Rs += cs; self.Rt += ct; self.Bs += cs; self.Bt += ct
        return True
    def remove(self, lp):
        if lp <= 0 or self.a_lp < lp: return False
        ps, pt = self.quote_remove(lp)
        if ps > self.Bs or pt > self.Bt: return False
        self.a_lp -= lp; self.S -= lp; self.a_s += ps; self.a_t += pt
        self.Rs -= ps; self.Rt -= pt; self.Bs -= ps; self.Bt -= pt
        return True
    def op(self, kind, amt):
        return {"buy": self.buy, "sell": self.sell,
                "add": self.add, "remove": self.remove}[kind](amt)

    # ---- outer ops with ONE nested callback op during token leg ----
    # actor='attacker': sell token-pull, add token-pull (tx-sender=attacker,
    #   nested via token contract as-contract? wrap; funds attacker-controlled)
    # actor='pool': buy token-payout, remove token-payout (inside as-contract?,
    #   tx-sender=pool; nested op moves pool funds pool->pool, fee leaks out,
    #   LP mint/burn hits pool's own LP balance p_lp)
    def outer_with_nested(self, outer, x, nested, y, p_lp=0):
        """Returns True if whole tx succeeds. p_lp = LP held by pool itself."""
        if outer == "sell":
            if x <= 0 or self.a_t < x: return False
            gross, fee, out = self.quote_sell(x)
            self.a_t -= x; self.Bt += x            # token pulled, NOT booked
            if not self.op(nested, y): return False # callback
            if gross > self.Bs: return False
            self.a_s += out; self.fees += fee      # payout (quote fixed)
            self.Bs -= gross; self.Rt += x; self.Rs -= gross  # book
            return True
        if outer == "add":
            if x <= 0: return False
            cs, ct = self.quote_add(x)
            if cs == 0 or ct == 0 or self.a_s < cs or self.a_t < ct: return False
            self.a_s -= cs; self.Bs += cs           # sBTC pulled
            self.a_t -= ct; self.Bt += ct           # token pulled, NOT booked/minted
            if not self.op(nested, y): return False # callback (stale Rs/Rt/S)
            self.a_lp += x; self.S += x             # mint
            self.Rs += cs; self.Rt += ct            # book
            return True
        if outer == "buy":
            if x <= 0 or self.a_s < x: return False
            fee, iar, out = self.quote_buy(x)
            self.a_s -= x; self.Bs += x - fee; self.fees += fee
            # token payout leg: callback with actor=pool, reserves NOT booked
            if not self.pool_op(nested, y, p_lp): return False
            if out > self.Bt: return False
            self.a_t += out; self.Bt -= out
            self.Rs += x - fee; self.Rt -= out      # book
            return True
        if outer == "remove":
            if x <= 0 or self.a_lp < x: return False
            ps, pt = self.quote_remove(x)
            if ps > self.Bs: return False
            self.a_lp -= x; self.S -= x             # burn first
            self.a_s += ps; self.Bs -= ps           # sBTC leg paid
            if not self.pool_op(nested, y, p_lp): return False  # token leg cb
            if pt > self.Bt: return False
            self.a_t += pt; self.Bt -= pt
            self.Rs -= ps; self.Rt -= pt            # book
            return True
        return False

    def pool_op(self, kind, amt, p_lp):
        """Nested op with tx-sender = pool. Balances: pool pays itself.
        Returns False if it would abort (then whole tx aborts)."""
        if kind == "buy":
            if amt <= 0: return False
            fee, iar, out = self.quote_buy(amt)
            if self.Bs < amt: return False          # pool sBTC balance check
            self.Bs -= fee; self.fees += fee        # fee leaks to Faktory
            # token-out pool->pool: balance unchanged; reserves booked phantom
            self.Rs += amt - fee; self.Rt -= out
            return True
        if kind == "sell":
            if amt <= 0 or self.Bt < amt: return False
            gross, fee, out = self.quote_sell(amt)
            self.Bs -= fee; self.fees += fee
            self.Rt += amt; self.Rs -= gross        # phantom book
            return True
        if kind == "add":
            if amt <= 0: return False
            cs, ct = self.quote_add(amt)
            if cs == 0 or ct == 0 or self.Bs < cs or self.Bt < ct: return False
            self.S += amt                            # LP minted to pool
            self.Rs += cs; self.Rt += ct             # phantom book (no balance move)
            return True
        if kind == "remove":
            if amt <= 0 or p_lp < amt: return False
            ps, pt = self.quote_remove(amt)
            self.S -= amt                            # burn pool LP; payout pool->pool
            self.Rs -= ps; self.Rt -= pt             # reserves drop, balances stay
            return True
        return False

def search_nested():
    rng = random.Random(42)
    best = []
    states = [
        # Rs, Rt, S, a_s, a_t, a_lp
        (1_000_000, 1_000_000_000_000, 1_000_000, 5_000_000, 5_000_000_000_000, 500_000),
        (500_000, 499_999_999, 1_000_000, 2_000_000, 2_000_000_000, 200_000),
        (10_000_000, 10_000_000, 10_000_000, 50_000_000, 50_000_000, 5_000_000),
        (100_000, 1_000_000_000_000_000, 100_000, 5_000_000, 5_000_000_000_000_000, 50_000),
    ]
    for (Rs, Rt, S, a_s, a_t, a_lp) in states:
        p0 = Fraction(Rs, Rt)
        base = Pool(Rs, Rt, S, a_s, a_t, a_lp)
        v0 = base.value(p0)
        # LP also valued: attacker LP claim at initial reserves
        lp_val = Fraction(a_lp * Rs, S) + Fraction(a_lp * Rt, S) * p0
        for outer in ["sell", "add", "buy", "remove"]:
            for nested in ["buy", "sell", "add", "remove"]:
                for _ in range(4000):
                    # sizes as fractions of reserves/supply/balances
                    def amt(kind):
                        cap = {"buy": a_s, "sell": a_t, "add": S, "remove": a_lp}[kind]
                        return max(1, int(cap * rng.choice(
                            [0.001, 0.01, 0.05, 0.1, 0.25, 0.5, 0.9, 1.0])))
                    x, y = amt(outer), amt(nested)
                    pool = base.clone()
                    if not pool.outer_with_nested(outer, x, nested, y):
                        continue
                    # terminal: redeem all attacker LP, value at initial price
                    pool2 = pool.clone()
                    if pool2.a_lp > 0:
                        pool2.remove(pool2.a_lp)
                    gain = pool2.value(p0) - v0 - lp_val
                    # sequential baseline: same two ops in both orders, then redeem
                    seq_best = None
                    for order in [(outer, x, nested, y), (nested, y, outer, x)]:
                        sp = base.clone()
                        if sp.op(order[0], order[1]) and sp.op(order[2], order[3]):
                            if sp.a_lp > 0: sp.remove(sp.a_lp)
                            g = sp.value(p0) - v0 - lp_val
                            seq_best = g if seq_best is None else max(seq_best, g)
                    edge = gain - seq_best if seq_best is not None else gain
                    if edge > 0:
                        best.append((edge, gain, seq_best, outer, x, nested, y,
                                     (Rs, Rt, S)))
    best.sort(reverse=True)
    print("=== nested-callback edges over best sequential (sats-equiv at init price) ===")
    seen = set()
    for edge, gain, seq, outer, x, nested, y, st in best:
        key = (outer, nested, st)
        if key in seen: continue
        seen.add(key)
        print(f"outer={outer}({x}) nested={nested}({y}) state Rs={st[0]} Rt={st[1]} S={st[2]}"
              f" gain={float(gain):,.1f} seq_best={float(seq) if seq is not None else None} "
              f"edge={float(edge):,.1f}")
    if not best: print("none")

def search_sequential():
    rng = random.Random(7)
    worst = Fraction(-10**18)
    for trial in range(3000):
        Rs = rng.choice([100_000, 1_000_000, 10_000_000])
        Rt = Rs * rng.choice([1, 1000, 1_000_000])
        S = Rs
        a_s, a_t, a_lp = Rs * 5, Rt * 5, S // 2
        p0 = Fraction(Rs, Rt)
        pool = Pool(Rs, Rt, S, a_s, a_t, a_lp)
        v0 = pool.value(p0) + Fraction(a_lp * Rs, S) + Fraction(a_lp * Rt, S) * p0
        for _ in range(30):
            kind = rng.choice(["buy", "sell", "add", "remove"])
            cap = {"buy": pool.a_s, "sell": pool.a_t,
                   "add": pool.S, "remove": pool.a_lp}[kind]
            if cap <= 0: continue
            amt = max(1, int(cap * rng.random() * 0.5))
            pool.op(kind, amt)
        if pool.a_lp > 0: pool.remove(pool.a_lp)
        gain = pool.value(p0) - v0
        worst = max(worst, gain)
    print(f"=== sequential random: best attacker gain over 3000x30 ops = {float(worst):,.2f} sats-equiv ===")

if __name__ == "__main__":
    search_sequential()
    search_nested()
