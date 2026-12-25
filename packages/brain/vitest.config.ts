import { defineConfig } from "vitest/config";
import { bundledPackages } from "../../scripts/vitest-packages.js";

// Golden Fixtures *.utc.json gelten für UTC (fixtures/README.md), z. B. fixtures/agents/budget.utc.json (BSD-393).
export default defineConfig({ plugins: [bundledPackages(["core"])], test: { env: { TZ: "UTC" } } });
