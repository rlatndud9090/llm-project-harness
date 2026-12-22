import js from "@eslint/js";
import globals from "globals";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  globalIgnores(["dist", "node_modules", ".omx", ".reference-repos", ".*", "skills/**/*.template.js"]),
  js.configs.recommended,
  {
    files: ["**/*.{js,mjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      globals: globals.node,
      sourceType: "module",
    },
  },
  {
    // design-pick 셸의 브라우저 스크립트. 조립기가 한 <script>로 이어 붙이므로 모듈이 아니다.
    files: ["harness/templates/design/shell/*.js"],
    languageOptions: {
      globals: globals.browser,
      sourceType: "script",
    },
  },
]);
