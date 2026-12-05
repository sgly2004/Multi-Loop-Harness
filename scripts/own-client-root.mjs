import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const sourceUrl = new URL("../deepseek-harness/packages/client/ui-layout/src/client/index.ts", import.meta.url);
const bundleUrl = new URL("../deepseek-harness/packages/client/ui-layout/lib/client.js", import.meta.url);
const source = readFileSync(sourceUrl, "utf8");
if (!source.includes("__MLH_STOCK_ROOT__")) {
  console.error("ui-layout 源码补丁不在。产品壳需要这份固定版本的 root 所有权修改。");
  process.exit(1);
}
const bundle = readFileSync(bundleUrl, "utf8");
if (bundle.includes("__MLH_STOCK_ROOT__") && bundle.includes("setRightbarWidth")) {
  console.log("ui-layout 客户端包已经包含产品壳的 root 补丁");
  process.exit(0);
}
const built = spawnSync("pnpm", ["exec", "tsdown"], {
  cwd: fileURLToPath(new URL("../deepseek-harness/packages/client/ui-layout/", import.meta.url)),
  stdio: "inherit",
});
if (built.status !== 0) process.exit(built.status ?? 1);
console.log("已按源码补丁重新构建 ui-layout 客户端");
