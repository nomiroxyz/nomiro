#!/usr/bin/env node
// Saves the runtime code of contracts that the local forge tests place at their real addresses.
import fs from "node:fs";
import path from "node:path";
import { rpc } from "./rhrpc.mjs";
const dir = process.argv[2];
fs.mkdirSync(dir, { recursive: true });
const list = {
  morpho: "0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010",
  irm: "0x2BD3d5965B26B51814AC95127B2b80dD6CcC0fa1",
  poseidonT3: "0x3333333C0A88F9BE4fd23ed0536F9B6c427e3B93",
  poseidonT4: "0x4443338EF595F44e0121df4C21102677B142ECF0",
};
for (const [name, address] of Object.entries(list)) {
  const code = await rpc("eth_getCode", [address, "latest"]);
  if (code.length < 100) throw new Error(`${name} has no code at ${address}`);
  fs.writeFileSync(path.join(dir, `${name}.hex`), code);
  console.log(name, code.length / 2 - 1, "bytes");
}
