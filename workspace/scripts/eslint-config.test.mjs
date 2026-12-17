import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { ESLint } from "eslint";

const eslint = new ESLint({ cwd: path.join(import.meta.dirname, "..") });

test("Workspace applies the recommended rules with scoped globals and test exceptions", async () => {
    const source = await eslint.calculateConfigForFile("src/index.tsx");
    const typeScriptTest = await eslint.calculateConfigForFile("src/example.test.tsx");
    const integrationTest = await eslint.calculateConfigForFile("test/integration/configView.test.js");
    assert.equal(source.rules["react-hooks/rules-of-hooks"][0], 2);
    assert.equal(source.rules["react-hooks/exhaustive-deps"][0], 1);
    assert.equal(source.rules["no-unsafe-optional-chaining"][0], 2);
    assert.equal(source.rules["@typescript-eslint/no-explicit-any"][0], 1);
    assert.equal(source.rules["@typescript-eslint/no-require-imports"][0], 2);
    assert.equal(typeScriptTest.rules["@typescript-eslint/no-require-imports"][0], 0);
    assert.equal(source.rules["jsx-a11y/alt-text"][0], 1);
    assert.equal(source.rules["no-undef"][0], 0);
    assert.equal(integrationTest.rules["no-undef"][0], 2);
    assert.ok(!integrationTest.rules["@typescript-eslint/no-explicit-any"]);
    assert.ok(Object.hasOwn(source.languageOptions.globals, "window"));
    assert.ok(!Object.hasOwn(source.languageOptions.globals, "describe"));
    assert.ok(Object.hasOwn(integrationTest.languageOptions.globals, "describe"));
    assert.ok(Object.hasOwn(integrationTest.languageOptions.globals, "require"));
    assert.ok(await eslint.isPathIgnored("src/locales/generated/en.ts"));
});

test("ESLint 10 detects React state mutation and recognizes React in JSX", async () => {
    const [result] = await eslint.lintText(
        `
            import React from "react";
            export class Example extends React.Component {
                update() {
                    this.state.value = 1;
                }
                render() {
                    return <div />;
                }
            }
        `,
        { filePath: "src/Example.jsx" },
    );
    assert.ok(result.messages.some(({ ruleId }) => ruleId === "react/no-direct-mutation-state"));

    const [jsx] = await eslint.lintText('import React from "react"; export const example = <div />;', {
        filePath: "src/Example.tsx",
    });
    assert.ok(!jsx.messages.some(({ ruleId }) => ruleId === "@typescript-eslint/no-unused-vars"));
});
