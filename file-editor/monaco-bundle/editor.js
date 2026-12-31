/**
 * The Monaco we ship.
 *
 * `editor.main` is Monaco's own standalone-editor entry: the API plus its 59
 * contribution modules (find, folding, word navigation, sorting, suggest,
 * bracket matching, …) and the Monarch grammars for every language it knows.
 *
 * An earlier revision imported `editor.api` alone to save ~1.3 MB. That is
 * the API surface *without* the contributions, so the editor still opened and
 * still typed — while find, option+arrow word navigation, and the folding
 * commands silently did not exist. Contributions are the editor; only the
 * language *services* (completion and type checking for CSS, HTML, JSON, and
 * TypeScript) are optional here. The plugin ships the base editor worker only.
 */
export * as monaco from "monaco-editor/editor/editor.api.js";
export { highlightJson } from "../lib/json-highlights.ts";
import "./json-highlights.css";
import { css, html, json, typescript } from "monaco-editor/editor/editor.main.js";

// Keep syntax highlighting but disable providers that require a separate
// language worker. Sending their requests to the base worker fails at runtime.
for (const defaults of [
  typescript.typescriptDefaults, typescript.javascriptDefaults,
  css.cssDefaults, css.scssDefaults, css.lessDefaults,
  html.htmlDefaults, html.handlebarDefaults, html.razorDefaults,
]) defaults.setModeConfiguration({});
json.jsonDefaults.setModeConfiguration({ tokens: true });
