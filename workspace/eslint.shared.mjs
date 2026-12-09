import { fixupPluginRules } from "@eslint/compat";
import js from "@eslint/js";
import typescript from "@typescript-eslint/eslint-plugin";
import restrictedBrowserGlobals from "confusing-browser-globals";
import { defineConfig } from "eslint/config";
import accessibility from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export const sourceFiles = ["{src,test}/**/*.{js,jsx,ts,tsx}"];

export const workspaceConfig = defineConfig(
    {
        name: "Workspace JavaScript baseline",
        files: sourceFiles,
        extends: [js.configs.recommended],
        languageOptions: {
            parserOptions: { ecmaFeatures: { jsx: true } },
            globals: {
                ...globals.browser,
                __COMPANION_SHARED_VERSIONS__: "readonly",
                process: "readonly",
            },
        },
        linterOptions: { reportUnusedDisableDirectives: "off" },
    },
    {
        name: "Workspace TypeScript baseline",
        files: ["{src,test}/**/*.{ts,tsx}"],
        extends: [typescript.configs["flat/recommended"]],
        rules: { "@typescript-eslint/no-explicit-any": "warn" },
    },
    {
        name: "Workspace React and browser checks",
        files: sourceFiles,
        plugins: {
            "jsx-a11y": accessibility,
            react: fixupPluginRules(react),
            "react-hooks": reactHooks,
        },
        settings: { react: { version: "detect" } },
        rules: {
            "array-callback-return": "warn",
            eqeqeq: ["warn", "smart"],
            "no-restricted-globals": ["error", ...restrictedBrowserGlobals],
            "jsx-a11y/alt-text": "warn",
            "jsx-a11y/anchor-has-content": "warn",
            "jsx-a11y/anchor-is-valid": ["warn", { aspects: ["noHref", "invalidHref"] }],
            "jsx-a11y/aria-props": "warn",
            "jsx-a11y/aria-proptypes": "warn",
            "jsx-a11y/aria-role": ["warn", { ignoreNonDOM: true }],
            "jsx-a11y/role-has-required-aria-props": "warn",
            // Babel still compiles JSX to React.createElement.
            "react/jsx-uses-react": "warn",
            "react/no-danger-with-children": "warn",
            "react/no-direct-mutation-state": "warn",
            "react-hooks/rules-of-hooks": "error",
            "react-hooks/exhaustive-deps": "warn",
        },
    },
    {
        name: "Workspace tests",
        files: [
            "test/**/*.{js,jsx,ts,tsx}",
            "src/**/{test,tests,__tests__}/**/*.{js,jsx,ts,tsx}",
            "src/**/*.{test,spec}.{js,jsx,ts,tsx}",
            "src/setupTests.ts",
        ],
        languageOptions: { globals: { ...globals.node, ...globals.jest } },
        rules: {
            // Jest mocks load modules on demand with require().
            "@typescript-eslint/no-require-imports": "off",
        },
    },
);
