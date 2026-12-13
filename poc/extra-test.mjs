import { initSimnet } from "@stacks/clarinet-sdk";
import { Cl } from "@stacks/transactions";
import { readFileSync } from "fs";
const simnet = await initSimnet("./Clarinet.toml");
const deployer = simnet.getAccounts().get("deployer");
const attacker = simnet.getAccounts().get("wallet_1");
simnet.deployContract("pausable-token", readFileSync("./contracts/pausable-token.clar","utf8"), {clarityVersion:7}, deployer);
const TOK = Cl.contractPrincipal(deployer, "pausable-token");
function show(l,r){console.log(l, Cl.prettyPrint(r.result));}
for (const who of [deployer, attacker]) {
  simnet.callPublicFn("mock-sbtc","mint",[Cl.uint(100_000_000),Cl.principal(who)],deployer);
  simnet.callPublicFn("pausable-token","mint",[Cl.uint(100_000_000),Cl.principal(who)],deployer);
}
show("pre-init buy (expect u408 wrong token, token-contract=SAINT)",
  simnet.callPublicFn("faktory-pool-v3","buy",[TOK,Cl.uint(1000),Cl.uint(0)],attacker));
show("pre-init sell (expect u408)",
  simnet.callPublicFn("faktory-pool-v3","sell",[TOK,Cl.uint(1000),Cl.uint(0)],attacker));
show("init seed=5M extra=1", simnet.callPublicFn("faktory-pool-v3","initialize-pool",
  [TOK,Cl.stringAscii("pausable-token"),Cl.uint(5_000_000),Cl.uint(1),Cl.stringAscii("LP"),Cl.stringAscii("LP")],deployer));
console.log("quote-ceil lp=u128max:",
  Cl.prettyPrint(simnet.callReadOnlyFn("faktory-pool-v3","get-liquidity-quote-ceil",
    [Cl.uint(340282366920938463463374607431768211455n)],deployer).result));
console.log("exchange-quote amount-in=u128max buy:",
  Cl.prettyPrint(simnet.callReadOnlyFn("faktory-pool-v3","get-exchange-quote",
    [Cl.uint(340282366920938463463374607431768211455n),Cl.bool(true)],deployer).result));
console.log("lp decimals:", Cl.prettyPrint(simnet.callReadOnlyFn("faktory-pool-v3","get-decimals",[],deployer).result));
