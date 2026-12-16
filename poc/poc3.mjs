// Revision 2026-12-16 executed probes:
//  A) F1 contrast: gated=true + core revoked -> contract-routed buy is u403,
//     but wallet buy/sell/add/remove all still succeed (no pause exists).
//  B) F4 boundary: payout-side token callback (inside as-contract?) trying to
//     move pool sBTC (buy payout) or pool-held LP (remove payout) is
//     allowance-blocked; recorded inner err + balances asserted by printout.
// Pool copy byte-identical except SBTC/trait principals swapped to simnet mocks.
import { initSimnet } from "@stacks/clarinet-sdk";
import { Cl } from "@stacks/transactions";
import { readFileSync } from "fs";

const simnet = await initSimnet("./Clarinet.toml");
const accounts = simnet.getAccounts();
const deployer = accounts.get("deployer");
const lpUser = accounts.get("wallet_1");
const trader = accounts.get("wallet_2");
const poolAddr = `${deployer}.faktory-pool-v3`;

function deploy(name) {
  const r = simnet.deployContract(name,
    readFileSync(`./contracts/${name}.clar`, "utf8"),
    { clarityVersion: 7 }, deployer);
  console.log(`deploy ${name}:`, Cl.prettyPrint(r.result));
}
deploy("payout-callback-token");
deploy("plain-caller");

function call(c, f, a, s) { return simnet.callPublicFn(c, f, a, s); }
function show(label, r) { console.log(label, Cl.prettyPrint(r.result)); }
function read(c, f, a) {
  return Cl.prettyPrint(simnet.callReadOnlyFn(c, f, a, deployer).result);
}
const TOK = Cl.contractPrincipal(deployer, "payout-callback-token");

for (const who of [deployer, lpUser, trader]) {
  call("mock-sbtc", "mint", [Cl.uint(100_000_000), Cl.principal(who)], deployer);
  call("payout-callback-token", "mint", [Cl.uint(100_000_000), Cl.principal(who)], deployer);
}
show("initialize-pool seed=5M extra=1", call("faktory-pool-v3", "initialize-pool",
  [TOK, Cl.stringAscii("payout-callback-token"), Cl.uint(5_000_000), Cl.uint(1),
   Cl.stringAscii("LP"), Cl.stringAscii("LP")], deployer));
show("LP add-liquidity 5M", call("faktory-pool-v3", "add-liquidity",
  [TOK, Cl.uint(5_000_000), Cl.uint(10_000_000), Cl.uint(10_000_000)], lpUser));
console.log("reserves:", read("faktory-pool-v3", "get-reserves-quote", []));

console.log("\n--- A) F1 contrast: gate on, core revoked ---");
show("set-gated true", call("faktory-pool-v3", "set-gated", [Cl.bool(true)], deployer));
show("revoke core caller", call("faktory-pool-v3", "revoke-caller",
  [Cl.principal("SPV9K21TBFAK4KNRJXF5DFP8N7W46G4V9RCJDC22.fakfun-core-v3")], deployer));
show("contract-routed buy 100k (expect err u403)",
  call("plain-caller", "buy-via-contract", [Cl.uint(100_000)], trader));
show("wallet buy 100k (still works)",
  call("faktory-pool-v3", "buy", [TOK, Cl.uint(100_000), Cl.uint(0)], trader));
show("wallet sell 50k token (still works)",
  call("faktory-pool-v3", "sell", [TOK, Cl.uint(50_000), Cl.uint(0)], trader));
show("wallet add-liquidity 100k LP (still works)",
  call("faktory-pool-v3", "add-liquidity",
    [TOK, Cl.uint(100_000), Cl.uint(1_000_000), Cl.uint(1_000_000)], lpUser));
show("wallet remove-liquidity 100k LP (still works)",
  call("faktory-pool-v3", "remove-liquidity",
    [TOK, Cl.uint(100_000), Cl.uint(0), Cl.uint(0)], lpUser));

console.log("\n--- B) payout-side callback vs as-contract? allowance ---");
show("donate 100k LP to pool principal (pool LP balance > 0)",
  call("faktory-pool-v3", "transfer",
    [Cl.uint(100_000), Cl.principal(lpUser), Cl.principal(poolAddr), Cl.none()], lpUser));
console.log("pool LP balance:", read("faktory-pool-v3", "get-balance", [Cl.principal(poolAddr)]));
console.log("pool sBTC before:", read("mock-sbtc", "get-balance", [Cl.principal(poolAddr)]));
console.log("trader sBTC before:", read("mock-sbtc", "get-balance", [Cl.principal(trader)]));

show("arm mode1 (drain 1M pool sBTC during buy payout)",
  call("payout-callback-token", "arm", [Cl.uint(1), Cl.principal(trader)], deployer));
show("wallet buy 100k armed payout callback (expect err u128 allowance abort)",
  call("faktory-pool-v3", "buy", [TOK, Cl.uint(100_000), Cl.uint(0)], trader));
console.log("recorded inner err (u999 sentinel = abort not catchable by match):",
  read("payout-callback-token", "get-last-err", []));
console.log("pool sBTC after:", read("mock-sbtc", "get-balance", [Cl.principal(poolAddr)]));
console.log("trader sBTC after (only -100k buy +fee split):",
  read("mock-sbtc", "get-balance", [Cl.principal(trader)]));

show("arm mode2 (sweep 100k pool LP during remove payout)",
  call("payout-callback-token", "arm", [Cl.uint(2), Cl.principal(trader)], deployer));
show("LP remove-liquidity 500k armed payout callback (expect err u128)",
  call("faktory-pool-v3", "remove-liquidity",
    [TOK, Cl.uint(500_000), Cl.uint(0), Cl.uint(0)], lpUser));
console.log("recorded inner err (u999 sentinel = abort not catchable):",
  read("payout-callback-token", "get-last-err", []));
console.log("pool LP balance after (unchanged 100k):",
  read("faktory-pool-v3", "get-balance", [Cl.principal(poolAddr)]));
console.log("trader LP balance (0 = sweep failed):",
  read("faktory-pool-v3", "get-balance", [Cl.principal(trader)]));
console.log("final reserves:", read("faktory-pool-v3", "get-reserves-quote", []));
