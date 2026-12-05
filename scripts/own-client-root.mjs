import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../deepseek-harness/packages/client/ui-layout/lib/client.js", import.meta.url);
const source = readFileSync(file, "utf8");
if (source.includes("MLH_ROOT_DISABLED")) {
  console.log("ui-layout root registration is already owned by the product shell");
  process.exit(0);
}
const needle = "const disposeRegistration=ctx.slots.register({name:`root`,locale:`common`";
const start = source.indexOf(needle);
const end = source.indexOf(",AppFrame);", start);
if (start < 0 || end < 0 || end - start > 1200) {
  console.error("ui-layout client bundle no longer matches the expected root registration");
  process.exit(1);
}
const next = source.slice(0, start) + "const disposeRegistration=()=>{};/*MLH_ROOT_DISABLED*/" + source.slice(end + ",AppFrame);".length);
writeFileSync(file, next);
console.log("ui-layout no longer registers AppFrame; the product shell owns root");
