import tseslint from "typescript-eslint";

export default [
  { ignores: ["**/.next/**", "**/coverage/**", "**/test-results/**", "**/node_modules/**"] },
  { files: ["apps/**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser },
    rules: { "no-debugger": "error", "no-eval": "error", "no-duplicate-case": "error", "no-unreachable": "error" } },
  { files: ["scripts/*.mjs"], rules: { "no-debugger": "error", "no-eval": "error", "no-unreachable": "error" } },
];
