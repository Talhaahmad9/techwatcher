import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// A module's index.ts is its only public entry point.
const publicEntryOnly =
  "Import another module through its index: @/modules/<name>.";
const restrictImports = (...regexes) => [
  "error",
  {
    patterns: [
      { group: ["@/modules/*/*"], message: publicEntryOnly },
      // Relative paths into a module from outside src/modules.
      { regex: "^\\.{1,2}/(.*/)?modules/[^/]+/.+", message: publicEntryOnly },
      ...regexes.map((regex) => ({ regex, message: publicEntryOnly })),
    ],
  },
];

// Inside a module, "../" is fine until it climbs out, so the limit depends on folder depth.
// shortcut: covers 3 subfolder levels, raise the length if a module nests deeper.
const moduleBoundaries = Array.from({ length: 4 }, (_, depth) => ({
  files: [
    `src/modules/*/${"*/".repeat(depth)}*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}`,
  ],
  rules: {
    "no-restricted-imports": restrictImports(
      `^(\\./)?(\\.\\./){${depth}}\\.\\.(/|$)`,
    ),
  },
}));

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { rules: { "no-restricted-imports": restrictImports() } },
  ...moduleBoundaries,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
