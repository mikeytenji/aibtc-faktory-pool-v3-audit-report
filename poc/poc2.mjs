// PoC F1 (no emergency pause) + F2 (remove-liquidity both-legs atomicity:
// token-side failure blocks sBTC exit). Pool copy byte-identical except
// SBTC/trait principals swapped to simnet mocks.
import { initSimnet } from "@stacks/clarinet-sdk";
import { Cl } from "@stacks/transactions";
import { readFileSync } from "fs";

const simnet = await initSimnet("./Clarinet.toml");
const accounts = simnet.getAccounts();
const deployer = accounts.get("deployer");
const attacker = accounts.get("wallet_1"); // LP user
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

for (const who of [deployer, attacker]) {
  show("mint sbtc", call("mock-sbtc", "mint", [Cl.uint(100_000_000), Cl.principal(who)], deployer));
  show("mint tok", call("pausable-token", "mint", [Cl.uint(100_000_000), Cl.principal(who)], deployer));
}
show("initialize-pool seed=5M extra=1", call("faktory-pool-v3", "initialize-pool",
  [TOK, Cl.stringAscii("pausable-token"), Cl.uint(5_000_000), Cl.uint(1),
   Cl.stringAscii("LP"), Cl.stringAscii("LP")], deployer));
show("LP add-liquidity 5M", call("faktory-pool-v3", "add-liquidity",
  [TOK, Cl.uint(5_000_000), Cl.uint(10_000_000), Cl.uint(10_000_000)], attacker));
console.log("reserves:", read("faktory-pool-v3", "get-reserves-quote", []));
console.log("LP balance:", read("faktory-pool-v3", "get-balance", [Cl.principal(attacker)]));
console.log("pool sBTC balance:", read("mock-sbtc", "get-balance", [Cl.principal(poolAddr)]));

console.log("\n--- F1: deployer tries to halt trading (gate on, core revoked) ---");
show("set-gated true", call("faktory-pool-v3", "set-gated", [Cl.bool(true)], deployer));
show("revoke core caller", call("faktory-pool-v3", "revoke-caller",
  [Cl.principal("SPV9K21TBFAK4KNRJXF5DFP8N7W46G4V9RCJDC22.fakfun-core-v3")], deployer));
console.log("is-gated:", read("faktory-pool-v3", "is-gated", []));
show("wallet buy 100k sats (still works, no pause exists)",
  call("faktory-pool-v3", "buy", [TOK, Cl.uint(100_000), Cl.uint(0)], attacker));
show("wallet sell 100k token (still works)",
  call("faktory-pool-v3", "sell", [TOK, Cl.uint(100_000), Cl.uint(0)], attacker));
show("wallet add-liquidity 100k LP (still works, ungated)",
  call("faktory-pool-v3", "add-liquidity",
    [TOK, Cl.uint(100_000), Cl.uint(1_000_000), Cl.uint(1_000_000)], attacker));

console.log("\n--- F2: token paused -> LP cannot exit sBTC leg ---");
show("pause token", call("pausable-token", "set-paused", [Cl.bool(true)], deployer));
const lp = 5_100_000;
show("remove-liquidity all LP (expect abort on token leg)",
  call("faktory-pool-v3", "remove-liquidity",
    [TOK, Cl.uint(lp), Cl.uint(0), Cl.uint(0)], attacker));
console.log("LP balance after failed remove (burn reverted):",
  read("faktory-pool-v3", "get-balance", [Cl.principal(attacker)]));
console.log("pool sBTC balance (stuck):",
  read("mock-sbtc", "get-balance", [Cl.principal(poolAddr)]));
console.log("reserves:", read("faktory-pool-v3", "get-reserves-quote", []));
show("buy while token paused (abort)", call("faktory-pool-v3", "buy",
  [TOK, Cl.uint(100_000), Cl.uint(0)], attacker));
show("sell while token paused (abort)", call("faktory-pool-v3", "sell",
  [TOK, Cl.uint(100_000), Cl.uint(0)], attacker));
show("unpause token", call("pausable-token", "set-paused", [Cl.bool(false)], deployer));
show("remove-liquidity after unpause (works again)",
  call("faktory-pool-v3", "remove-liquidity",
    [TOK, Cl.uint(lp), Cl.uint(0), Cl.uint(0)], attacker));
console.log("final reserves:", read("faktory-pool-v3", "get-reserves-quote", []));
