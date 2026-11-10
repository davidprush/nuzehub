import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

/**
 * React Compiler diagnostics shipped in eslint-plugin-react-hooks 7's
 * recommended preset. NuzeHub does not run the React Compiler, so these are
 * advisory: reported as warnings, not errors. rules-of-hooks stays an error.
 */
const COMPILER_ADVISORY = [
  "react-hooks/set-state-in-effect",
  "react-hooks/refs",
  "react-hooks/globals",
  "react-hooks/purity",
  "react-hooks/preserve-manual-memoization",
  "react-hooks/immutability",
  "react-hooks/static-components",
  "react-hooks/use-memo",
  "react-hooks/incompatible-library",
  "react-hooks/set-state-in-render",
  "react-hooks/unsupported-syntax",
];

/** Flat ESLint 10 config. */
export default defineConfig(
  {
    ignores: [
      "dist/**",
      ".output/**",
      ".vercel/**",
      ".nitro/**",
      "node_modules/**",
      "src/routeTree.gen.ts",
      ".qa/**",
      ".tanstack/**",
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      "react-refresh": reactRefresh,
    },
    rules: {
      ...Object.fromEntries(COMPILER_ADVISORY.map((rule) => [rule, "warn"])),
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  // Disable rules that conflict with Prettier formatting.
  prettier,
  {
    // The browser extension runs in Chrome's extension context.
    files: ["extension/**/*.js"],
    languageOptions: { globals: { ...globals.browser, ...globals.webextensions, chrome: "readonly" } },
  },
);
