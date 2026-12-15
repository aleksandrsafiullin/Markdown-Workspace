#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join } from "node:path";

const directory = join(
  import.meta.dirname,
  "../src/infrastructure/localization/locales",
);

function messages(locale) {
  const catalog = JSON.parse(readFileSync(join(directory, locale + ".json"), "utf8"));
  const result = new Map();
  function walk(value, path) {
    if (typeof value === "string" && value.trim()) {
      // i18next, standalone template fields and CodeMirror announcement tokens.
      const parameters =
        value.match(/\{\{[\w.]+\}\}|\{[\w.]+\}|(?<!\S)\$(?!\S)/g) ?? [];
      result.set(path, parameters.sort().join(" "));
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [key, item] of Object.entries(value))
        walk(item, path ? path + "." + key : key);
    } else {
      throw new Error(`${locale}.${path} must be a non-empty translation`);
    }
  }
  walk(catalog, "");
  return result;
}

const reference = messages("en");
const locales = ["ar", "es", "fr", "ru", "zh"];
for (const locale of locales) {
  const translated = messages(locale);
  for (const key of new Set([...reference.keys(), ...translated.keys()])) {
    if (translated.get(key) !== reference.get(key)) {
      console.error(
        `${locale}.${key} has a missing or extra key or different parameters`,
      );
      process.exitCode = 1;
    }
  }
}
if (!process.exitCode) {
  console.log(
    `i18n key and parameter parity OK (${reference.size} keys in ${locales.length + 1} languages)`,
  );
}
