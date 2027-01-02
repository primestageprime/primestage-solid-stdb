import { defineConfig } from "vite";
import solidPlugin from "vite-plugin-solid";
import dts from "vite-plugin-dts";
import { resolve } from "path";

// Library build: compile the Solid .tsx sources to a single ESM bundle with
// types. Shipping compiled JS (rather than raw .tsx consumed as a git dep) is
// what makes the Provider's context work in consuming apps — raw .tsx gets
// re-transformed by each consumer's bundler with the wrong JSX runtime and can
// fork the Solid context. solid-js / spacetimedb stay external so the host app
// provides a single shared instance of each.
export default defineConfig({
  plugins: [solidPlugin(), dts({ insertTypesEntry: true, exclude: ["src/**/*.test.ts", "src/testLink.ts", "src/testStorage.ts"] })],
  build: {
    lib: {
      // "pager" and "link" are their own entries: they import no framework, so a Solid 2 app can take them
      // alone. "solid" is the adapter both Solid versions share.
      entry: { index: resolve(__dirname, "src/index.ts"), pager: resolve(__dirname, "src/pager.ts"), link: resolve(__dirname, "src/link.ts"), solid: resolve(__dirname, "src/solid.ts") },
      formats: ["es"],
      fileName: (_format, name) => `${name}.js`,
    },
    rollupOptions: {
      external: [
        "solid-js",
        "solid-js/web",
        "solid-js/store",
        "spacetimedb",
      ],
    },
  },
});
