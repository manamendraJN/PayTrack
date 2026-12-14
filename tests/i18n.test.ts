/**
 * Every text passed to t("...") or tx("...") in src must have a Sinhala
 * translation, and every translation must still be used.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { si } from "../src/lib/i18n/si";
import { setLang, t } from "../src/lib/i18n";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });
}

const src = join(__dirname, "..", "src");
const used = new Map<string, string>(); // text -> first file
for (const f of files(src)) {
  if (/[\\/]i18n[\\/]/.test(f)) continue; // the dictionary and its docs
  const code = readFileSync(f, "utf8");
  for (const m of code.matchAll(/\btx?\(\s*("(?:[^"\\]|\\.)*")/g)) {
    const text = JSON.parse(m[1]) as string;
    if (!used.has(text)) used.set(text, f.slice(src.length + 1));
  }
}

describe("Sinhala translations", () => {
  it("cover every text in the app", () => {
    const missing = [...used].filter(([text]) => !(text in si)).map(([text, file]) => `${file}: ${text}`);
    expect(missing).toEqual([]);
  });

  it("have no leftovers that the app no longer uses", () => {
    expect(Object.keys(si).filter((k) => !used.has(k))).toEqual([]);
  });

  it("keep every {placeholder}", () => {
    const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const broken = Object.entries(si).filter(([en, tr]) => names(en).join() !== names(tr).join()).map(([en]) => en);
    expect(broken).toEqual([]);
  });

  it("translates and fills placeholders", () => {
    setLang("si");
    expect(t("Your shift will end at {time}.", { time: "18:00" })).toBe("ඔබේ මුරය 18:00ට අවසන් වේ.");
    setLang("en");
    expect(t("Your shift will end at {time}.", { time: "18:00" })).toBe("Your shift will end at 18:00.");
  });
});
