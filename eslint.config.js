import js from "@eslint/js";
import globals from "globals";

export default [
  js.configs.recommended,
  {
    rules: {
      "no-control-regex": "off",
      eqeqeq: ["error", "smart"],
      "prefer-const": "error",
      complexity: ["error", 12],
    },
  },
  { files: ["src/**", "test/**", "dev/**", "bin/**", "desktop/**"], languageOptions: { globals: globals.node } },
  { files: ["**/*.cjs"], languageOptions: { sourceType: "commonjs" } },
  { ignores: ["dist/**"] },
  {
    files: ["public/**"],
    languageOptions: { globals: { ...globals.browser, Terminal: "readonly", FitAddon: "readonly" } },
  },
];
