import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { readFile } from "node:fs/promises";
import { defineConfig, type Plugin } from "vite";

const require = createRequire(import.meta.url);
const SPELLING_DICTIONARIES = new Map([
  ["virtual:spelling-dictionary-en-us", "dictionary-en"],
  ["virtual:spelling-dictionary-en-ca", "dictionary-en-ca"],
  ["virtual:spelling-dictionary-en-gb", "dictionary-en-gb"],
]);

function spellingDictionaries(): Plugin {
  return {
    name: "human-penned-spelling-dictionaries",
    resolveId(source) {
      return SPELLING_DICTIONARIES.has(source) ? `\0${source}` : null;
    },
    async load(id) {
      const packageName = SPELLING_DICTIONARIES.get(id.slice(1));
      if (!packageName) return null;
      const directory = dirname(require.resolve(packageName));
      const [aff, dic] = await Promise.all([
        readFile(join(directory, "index.aff"), "utf8"),
        readFile(join(directory, "index.dic"), "utf8"),
      ]);
      return `export default ${JSON.stringify({ aff, dic })};`;
    },
  };
}

export default defineConfig({
  plugins: [spellingDictionaries(), react(), cloudflare()],
  worker: {
    format: "es",
    plugins: () => [spellingDictionaries()],
  },
});
