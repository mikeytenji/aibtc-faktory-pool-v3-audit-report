import { initSimnet } from "@stacks/clarinet-sdk";
import { Cl } from "@stacks/transactions";
import { readFileSync } from "fs";
const simnet = await initSimnet("./Clarinet.toml");
const deployer = simnet.getAccounts().get("deployer");
const attacker = simnet.getAccounts().get("wallet_1");
simnet.deployContract("pausable-token", readFileSync("./contracts/pausable-token.clar","utf8"), {clarityVersion:7}, deployer);
const TOK = Cl.contractPrincipal(deployer, "pausable-token");
function show(l,r){console.log(l, Cl.prettyPrint(r.result));}
show("mint", simnet.callPublicFn("mock-sbtc","mint",[Cl.uint(100_000_000),Cl.principal(deployer)],deployer));
show("mint", simnet.callPublicFn("pausable-token","mint",[Cl.uint(100_000_000),Cl.principal(deployer)],deployer));
show("mint atk sbtc", simnet.callPublicFn("mock-sbtc","mint",[Cl.uint(100_000_000),Cl.principal(attacker)],deployer));
show("mint atk tok", simnet.callPublicFn("pausable-token","mint",[Cl.uint(100_000_000),Cl.principal(attacker)],deployer));
show("direct token transfer 0", simnet.callPublicFn("pausable-token","transfer",
  [Cl.uint(0),Cl.principal(deployer),Cl.principal(attacker),Cl.none()],deployer));
show("init extra=0", simnet.callPublicFn("faktory-pool-v3","initialize-pool",
  [TOK,Cl.stringAscii("pausable-token"),Cl.uint(5_000_000),Cl.uint(0),Cl.stringAscii("LP"),Cl.stringAscii("LP")],deployer));
show("init extra=1", simnet.callPublicFn("faktory-pool-v3","initialize-pool",
  [TOK,Cl.stringAscii("pausable-token"),Cl.uint(5_000_000),Cl.uint(1),Cl.stringAscii("LP"),Cl.stringAscii("LP")],deployer));
console.log("reserves", Cl.prettyPrint(simnet.callReadOnlyFn("faktory-pool-v3","get-reserves-quote",[],deployer).result));
// zero-out buy: sell dust token, buy dust sats
show("sell 1 token unit", simnet.callPublicFn("faktory-pool-v3","sell",[TOK,Cl.uint(1),Cl.uint(0)],attacker));
show("buy 1 sat", simnet.callPublicFn("faktory-pool-v3","buy",[TOK,Cl.uint(1),Cl.uint(0)],attacker));
show("sell 0", simnet.callPublicFn("faktory-pool-v3","sell",[TOK,Cl.uint(0),Cl.uint(0)],attacker));
show("buy 0", simnet.callPublicFn("faktory-pool-v3","buy",[TOK,Cl.uint(0),Cl.uint(0)],attacker));
