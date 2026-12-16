// Revision 2026-12-16, F2 extension: token paused -> EVERY pool op aborts
// (buy/sell/add/remove), remove with min bounds u0/u0 (LP willing to forfeit
// the token leg entirely) still aborts: no single-leg sBTC exit exists.
// Pool copy byte-identical except SBTC/trait principals swapped to simnet mocks.
import { initSimnet } from "@stacks/clarinet-sdk";
import { Cl } from "@stacks/transactions";
import { readFileSync } from "fs";

const simnet = await initSimnet("./Clarinet.toml");
const accounts = simnet.getAccounts();
const deployer = accounts.get("deployer");
const lpUser = accounts.get("wallet_1");
const poolAddr = `${deployer}.faktory-pool-v3`;

const dep = simnet.deployContract("pausable-token",
  readFileSync("./contracts/pausable-token.clar", "utf8"),
  { clarityVersion: 7 }, deployer);
console.log("deploy pausable-token:", Cl.prettyPrint(dep.result));

function call(c, f, a, s) { return simnet.callPublicFn(c, f, a, s); }
function show(label, r) { console.log(label, Cl.prettyPrint(r.result)); }
function read(c, f, a) {
  return Cl.prettyPrint(simnet.callReadOnlyFn(c, f, a, deployer).result);
}
const TOK = Cl.contractPrincipal(deployer, "pausable-token");

for (const who of [deployer, lpUser]) {
  call("mock-sbtc", "mint", [Cl.uint(100_000_000), Cl.principal(who)], deployer);
  call("pausable-token", "mint", [Cl.uint(100_000_000), Cl.principal(who)], deployer);
}
show("initialize-pool seed=5M extra=1", call("faktory-pool-v3", "initialize-pool",
  [TOK, Cl.stringAscii("pausable-token"), Cl.uint(5_000_000), Cl.uint(1),
   Cl.stringAscii("LP"), Cl.stringAscii("LP")], deployer));
show("LP add-liquidity 5M", call("faktory-pool-v3", "add-liquidity",
  [TOK, Cl.uint(5_000_000), Cl.uint(10_000_000), Cl.uint(10_000_000)], lpUser));
console.log("reserves:", read("faktory-pool-v3", "get-reserves-quote", []));
console.log("LP sBTC claim (floor quote):",
  read("faktory-pool-v3", "get-liquidity-quote-floor", [Cl.uint(5_000_000)]));

show("pause token", call("pausable-token", "set-paused", [Cl.bool(true)], deployer));
show("remove all LP, min-sbtc=u0 min-token=u0 (forfeit token leg; still abort)",
  call("faktory-pool-v3", "remove-liquidity",
    [TOK, Cl.uint(5_000_000), Cl.uint(0), Cl.uint(0)], lpUser));
show("remove 1 LP unit, min u0/u0 (still abort)",
  call("faktory-pool-v3", "remove-liquidity",
    [TOK, Cl.uint(1), Cl.uint(0), Cl.uint(0)], lpUser));
show("add-liquidity while paused (abort)",
  call("faktory-pool-v3", "add-liquidity",
    [TOK, Cl.uint(100_000), Cl.uint(1_000_000), Cl.uint(1_000_000)], lpUser));
show("buy while paused (abort)",
  call("faktory-pool-v3", "buy", [TOK, Cl.uint(100_000), Cl.uint(0)], lpUser));
show("sell while paused (abort)",
  call("faktory-pool-v3", "sell", [TOK, Cl.uint(100_000), Cl.uint(0)], lpUser));
console.log("LP balance (burn reverted):",
  read("faktory-pool-v3", "get-balance", [Cl.principal(lpUser)]));
console.log("pool sBTC balance (locked):",
  read("mock-sbtc", "get-balance", [Cl.principal(poolAddr)]));

show("unpause token", call("pausable-token", "set-paused", [Cl.bool(false)], deployer));
show("remove all LP after unpause (works)",
  call("faktory-pool-v3", "remove-liquidity",
    [TOK, Cl.uint(5_000_000), Cl.uint(0), Cl.uint(0)], lpUser));
console.log("final reserves:", read("faktory-pool-v3", "get-reserves-quote", []));
