import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Tests run in node with no renderer. Two quirks to neutralize:
// 1. Node resolves solid-js to its SERVER build, where createEffect is a no-op
//    and useTable would never subscribe — alias straight to the browser build.
// 2. The only .tsx import is provider.tsx, pulled in for its context export —
//    SpacetimeDbProvider's JSX is never executed under test, so a plain
//    classic JSX transform (not Solid's compiler) is fine.
export default defineConfig({
  resolve: {
    alias: {
      "solid-js": fileURLToPath(
        new URL("./node_modules/solid-js/dist/solid.js", import.meta.url)
      ),
    },
  },
  oxc: {
    jsx: {
      runtime: "classic",
      pragma: "__jsxNotExecutedInTests",
      pragmaFrag: "__jsxNotExecutedInTests",
    },
  },
});
