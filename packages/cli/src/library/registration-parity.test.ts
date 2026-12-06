import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LIBRARY_DATA_DIR } from "./package-root";
import {
  parseRegistrationVerdicts,
  parseVendoredSources,
  type RegistrationVerdict,
  readerTables,
  readRegisteredTables,
  readRegistrationVerdicts,
  readSurveyLibraries,
  readSurveyPages,
  readVendoredSources,
  registrationFindings,
  surveyRegistrationFindings,
  UPSTREAM_EXTENSIONS_DIR,
  type VendoredSource,
} from "./registration-parity";

const SOURCES = readVendoredSources(UPSTREAM_EXTENSIONS_DIR);
const SURVEY = readSurveyLibraries(LIBRARY_DATA_DIR);

function raw(): Record<string, Record<string, unknown>> {
  return JSON.parse(readFileSync(join(UPSTREAM_EXTENSIONS_DIR, "sources.json"), "utf8"));
}

function repoOf(key: string): string {
  return key.slice(0, key.lastIndexOf("@"));
}

describe("vendored registration sources", () => {
  test("every survey library with docs is vendored at its survey pin", () => {
    const misses = SURVEY.filter(({ key }) => {
      const entry = SOURCES[key];
      return entry?.tables === undefined && entry?.lua === undefined;
    }).map(({ key, ref }) => {
      const vendored = Object.entries(SOURCES)
        .filter(([other, entry]) => repoOf(other) === repoOf(key) && entry.tables !== undefined)
        .map(([other, entry]) => ({
          ref: other.slice(other.lastIndexOf("@") + 1),
          files: [...new Set((entry.tables ?? []).map(({ file }) => file))],
        }));
      return { repo: repoOf(key), surveyRef: ref, vendored };
    });
    expect(SURVEY.length).toBeGreaterThan(0);
    expect(misses).toEqual([]);
  });

  test("every parity source is a survey pin", () => {
    const pins = new Set(SURVEY.map(({ key }) => key));
    const stale = Object.entries(SOURCES)
      .filter(([, entry]) => entry.tables !== undefined || entry.lua !== undefined)
      .map(([key]) => key)
      .filter((key) => !pins.has(key));
    expect(stale).toEqual([]);
  });

  test("each mapped file's reader tables are exactly the tables the map gives it", () => {
    const mapped = new Map<string, Set<string>>();
    for (const entry of Object.values(SOURCES)) {
      for (const { file, table } of entry.tables ?? []) {
        mapped.set(file, (mapped.get(file) ?? new Set()).add(table));
      }
    }
    expect(mapped.size).toBeGreaterThan(0);
    const mismatches = [...mapped].flatMap(([file, tables]) => {
      const read = readerTables(readFileSync(join(UPSTREAM_EXTENSIONS_DIR, file), "utf8"), file);
      const want = [...tables].sort();
      return JSON.stringify(read) === JSON.stringify(want) ? [] : [{ file, read, mapped: want }];
    });
    expect(mismatches).toEqual([]);
  });

  describe("readVendoredSources refuses a malformed entry, naming its key", () => {
    const adpf = "github.com/defold/extension-adpf@5d64f0249109295d3019e457c5228806050ee871";
    const review = "github.com/defold/extension-review@3.2.3";
    const xsolla = "github.com/defold/extension-xsolla@1.2.0";

    function refuse(key: string, change: (entry: Record<string, unknown>) => void): () => void {
      const copy = raw();
      const entry = copy[key];
      if (entry === undefined) throw new Error(`${key} is not in sources.json`);
      change(entry);
      return () => parseVendoredSources(copy, "sources.json");
    }

    test("the committed manifest parses", () => {
      expect(() => parseVendoredSources(raw(), "sources.json")).not.toThrow();
    });

    test("an entry with no scriptApi and registration, no tables and no lua", () => {
      expect(
        refuse(review, (entry) => {
          delete entry.tables;
        }),
      ).toThrow(new RegExp(`${review}.*neither`));
    });

    test("an entry with both tables and lua", () => {
      expect(
        refuse(review, (entry) => {
          entry.lua = "review.lua implements review";
        }),
      ).toThrow(new RegExp(`${review}.*both`));
    });

    test("a mapped file with no digest", () => {
      expect(
        refuse(review, (entry) => {
          entry.sha256 = {};
        }),
      ).toThrow(new RegExp(`${review}.*review/src/review\\.cpp.*digest`));
    });

    test("a scriptApi with no registration", () => {
      expect(
        refuse(adpf, (entry) => {
          delete entry.registration;
        }),
      ).toThrow(new RegExp(`${adpf}.*registration`));
    });

    test("a file vendored under another pin", () => {
      expect(
        refuse(review, (entry) => {
          const tables = entry.tables as { file: string }[];
          entry.tables = tables.map((table) => ({
            ...table,
            file: table.file.replace("/3.2.3/", "/3.2.2/"),
          }));
        }),
      ).toThrow(new RegExp(`${review}.*github\\.com/defold/extension-review/3\\.2\\.3/`));
    });

    test("a lua source that is not text", () => {
      expect(
        refuse(xsolla, (entry) => {
          entry.lua = 1;
        }),
      ).toThrow(new RegExp(`${xsolla}.*lua`));
    });
  });
});

describe("registration findings", () => {
  test("the survey's findings are exactly the recorded verdicts", () => {
    const findings = surveyRegistrationFindings(UPSTREAM_EXTENSIONS_DIR, LIBRARY_DATA_DIR);
    const verdicts = readRegistrationVerdicts();
    expect(findings.map(({ key }) => key)).toEqual(Object.keys(verdicts).sort());
    const mismatches = findings.flatMap(({ key, files }) => {
      const recorded = verdicts[key]?.files;
      return recorded === undefined || JSON.stringify(recorded) === JSON.stringify(files)
        ? []
        : [{ key, found: files, recorded }];
    });
    expect(mismatches).toEqual([]);
  });

  test("a documented function under a path no table covers is unregistered", () => {
    const library = SURVEY.find(({ repo }) => repo === "github.com/defold/extension-adpf");
    if (library === undefined) throw new Error("adpf is not in the survey");
    const source = SOURCES[library.key] as VendoredSource;
    const pages = readSurveyPages(LIBRARY_DATA_DIR, library).map((page) => ({
      ...page,
      functions: [...page.functions, "adpf.cool.init"],
    }));
    expect(
      registrationFindings(
        pages,
        readRegisteredTables(UPSTREAM_EXTENSIONS_DIR, library.key, source),
      ),
    ).toEqual([
      {
        key: "adpf:unregistered:adpf.cool.init",
        kind: "unregistered",
        page: "adpf",
        name: "adpf.cool.init",
        files: [],
      },
    ]);
  });

  describe("parseRegistrationVerdicts refuses a verdict it cannot hold, naming the key", () => {
    const key = "review:undocumented:review.isSupported";
    const accepted: RegistrationVerdict = {
      verdict: "accepted",
      reason: "camelCase alias",
      files: ["review/src/review.cpp"],
    };

    test("a well-formed accepted and open verdict parse", () => {
      expect(
        parseRegistrationVerdicts(
          { [key]: accepted, "a:unregistered:a.b": { verdict: "open", files: [] } },
          "v.json",
        ),
      ).toEqual({ [key]: accepted, "a:unregistered:a.b": { verdict: "open", files: [] } });
    });

    test("a kind other than accepted or open", () => {
      expect(() =>
        parseRegistrationVerdicts({ [key]: { ...accepted, verdict: "manual" } }, "v.json"),
      ).toThrow(new RegExp(`${key}.*accepted or open`));
    });

    test("an accepted verdict with no reason", () => {
      expect(() =>
        parseRegistrationVerdicts({ [key]: { verdict: "accepted", files: [] } }, "v.json"),
      ).toThrow(new RegExp(`${key}.*reason`));
    });

    test("a verdict with no files", () => {
      expect(() => parseRegistrationVerdicts({ [key]: { verdict: "open" } }, "v.json")).toThrow(
        new RegExp(`${key}.*files`),
      );
    });
  });
});
