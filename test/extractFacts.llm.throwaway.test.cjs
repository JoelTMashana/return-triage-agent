/* eslint-disable @typescript-eslint/no-require-imports */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const appRoot = path.resolve(__dirname, "..");
const originalResolveFilename = Module._resolveFilename;

Module._resolveFilename = function resolveFilename(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(
      this,
      path.join(appRoot, request.slice(2)),
      parent,
      isMain,
      options,
    );
  }

  return originalResolveFilename.call(this, request, parent, isMain, options);
};

require.extensions[".ts"] = function loadTypeScript(module, filename) {
  const source = require("node:fs").readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  });

  module._compile(output.outputText, filename);
};

loadEnvLocal();

const { extractReturnFactsWithLLM } = require("../lib/agent/extractFacts.ts");

const today = new Date("2026-06-28T12:00:00.000Z");
const model = process.env.OPENAI_MODEL || "gpt-4o-mini";

test("OPENAI_API_KEY is configured for live LLM extraction", () => {
  assert.ok(
    process.env.OPENAI_API_KEY,
    "Set OPENAI_API_KEY in the shell or .env.local before running this live test.",
  );
});

test("LLM extracts explicit online faulty TV facts", async () => {
  const facts = await extractReturnFactsWithLLM(
    "I ordered a Samsung TV online three weeks ago and it has dead pixels",
    { today, model },
  );

  assert.equal(facts.productCategory, "tv");
  assert.equal(facts.purchaseChannel, "online");
  assert.equal(facts.returnReason, "faulty");
  assert.equal(facts.purchaseDate, "2026-06-07");
});

test("LLM leaves unstated required facts unknown or absent", async () => {
  const facts = await extractReturnFactsWithLLM("I want to return my laptop", {
    today,
    model,
  });

  assert.equal(facts.productCategory, "laptop");
  assert.equal(facts.purchaseChannel, "unknown");
  assert.equal(facts.returnReason, "unknown");
  assert.equal(facts.purchaseDate, undefined);
  assert.equal(facts.paymentMethod, undefined);
});

test("LLM extracts in-store BNPL mobile phone change-of-mind facts", async () => {
  const facts = await extractReturnFactsWithLLM(
    "I bought a mobile phone in store with Klarna 8 days ago but changed my mind",
    { today, model },
  );

  assert.equal(facts.productCategory, "mobile_phone");
  assert.equal(facts.purchaseChannel, "store");
  assert.equal(facts.paymentMethod, "bnpl");
  assert.equal(facts.returnReason, "change_of_mind");
  assert.equal(facts.purchaseDate, "2026-06-20");
});

function loadEnvLocal() {
  const envPath = path.join(appRoot, ".env.local");

  if (!fs.existsSync(envPath)) {
    return;
  }

  const envText = fs.readFileSync(envPath, "utf8");

  for (const line of envText.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);

    if (!match || process.env[match[1]]) {
      continue;
    }

    process.env[match[1]] = stripQuotes(match[2]);
  }
}

function stripQuotes(value) {
  const trimmed = value.trim();

  if (
    (trimmed.startsWith("\"") && trimmed.endsWith("\"")) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}
