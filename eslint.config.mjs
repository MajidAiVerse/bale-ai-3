import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  // Keep the starter on the flat config export that actually runs under the pinned ESLint/Next toolchain.
  ...nextCoreWebVitals,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
  {
    rules: {
      // Fetch-on-mount is the intended pattern for our status/console panels:
      // state is written from an async callback, never synchronously in the
      // effect body, so the cascade-render concern does not apply here.
      "react-hooks/set-state-in-effect": "off",
    },
  },
]);
