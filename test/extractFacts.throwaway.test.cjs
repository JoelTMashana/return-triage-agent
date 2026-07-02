/* eslint-disable @typescript-eslint/no-require-imports */

const assert = require("node:assert/strict");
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

const {
  extractReturnFacts,
  extractReturnFactsFallback,
} = require("../lib/agent/extractFacts.ts");

const today = new Date("2026-06-28T12:00:00.000Z");

test("extracts TV, faulty reason, and relative purchase date", () => {
  const facts = extractReturnFactsFallback(
    "I bought a Samsung TV three weeks ago and it has dead pixels",
    { today },
  );

  assert.equal(facts.productCategory, "tv");
  assert.equal(facts.returnReason, "faulty");
  assert.equal(facts.purchaseDate, "2026-06-07");
  assert.equal(facts.purchaseChannel, "unknown");
});

test("extracts online laptop change-of-mind request", () => {
  const facts = extractReturnFactsFallback(
    "Changed my mind about the laptop I ordered online eight days ago",
    { today },
  );

  assert.deepEqual(facts, {
    productCategory: "laptop",
    purchaseChannel: "online",
    returnReason: "change_of_mind",
    purchaseDate: "2026-06-20",
  });
});

test("extracts in-store BNPL mobile phone details", () => {
  const facts = extractReturnFactsFallback(
    "I bought a mobile phone in store with BNPL 12 days ago and changed my mind",
    { today },
  );

  assert.equal(facts.productCategory, "mobile_phone");
  assert.equal(facts.purchaseChannel, "store");
  assert.equal(facts.paymentMethod, "bnpl");
  assert.equal(facts.returnReason, "change_of_mind");
  assert.equal(facts.purchaseDate, "2026-06-16");
});

test("extracts vulnerable customer and washing machine fault", () => {
  const facts = extractReturnFactsFallback(
    "My washing machine is leaking. I use a wheelchair and need help with the return.",
    { today },
  );

  assert.equal(facts.productCategory, "washing_machine");
  assert.equal(facts.returnReason, "faulty");
  assert.equal(facts.isVulnerableCustomer, true);
});

test("extracts software/media from UK date format", () => {
  const facts = extractReturnFactsFallback(
    "I bought a DVD online on 20/06/2026 but do not want it now",
    { today },
  );

  assert.equal(facts.productCategory, "software_media");
  assert.equal(facts.purchaseChannel, "online");
  assert.equal(facts.returnReason, "change_of_mind");
  assert.equal(facts.purchaseDate, "2026-06-20");
});

test("extracts preferred postal route without changing purchase facts", () => {
  const facts = extractReturnFactsFallback(
    "I want to return it by post",
    { today },
  );

  assert.equal(facts.preferredRoute, "postal");
  assert.equal(facts.purchaseChannel, "unknown");
  assert.equal(facts.productCategory, "unknown");
});

test("store purchase wording does not become a store return preference", () => {
  const facts = extractReturnFactsFallback(
    "I bought a laptop in store 8 days ago and changed my mind",
    { today },
  );

  assert.equal(facts.purchaseChannel, "store");
  assert.equal(facts.preferredRoute, undefined);
});

test("extracts future relative purchase timing so policy can challenge it", () => {
  const facts = extractReturnFactsFallback(
    "I bought a TV online tomorrow and it is faulty",
    { today },
  );

  assert.equal(facts.productCategory, "tv");
  assert.equal(facts.purchaseChannel, "online");
  assert.equal(facts.returnReason, "faulty");
  assert.equal(facts.purchaseDate, "2026-06-29");
});

test("preserves invalid explicit purchase date issue", () => {
  const facts = extractReturnFactsFallback(
    "I bought a toaster online on 31/02/2026 and changed my mind",
    { today },
  );

  assert.equal(facts.productCategory, "standard");
  assert.equal(facts.purchaseChannel, "online");
  assert.equal(facts.returnReason, "change_of_mind");
  assert.equal(facts.purchaseDate, undefined);
  assert.equal(facts.purchaseDateIssue, "invalid_date");
});

test("keeps unknown values when the customer gives no useful facts", () => {
  const facts = extractReturnFactsFallback("Can you help me with a return?", { today });

  assert.deepEqual(facts, {
    productCategory: "unknown",
    purchaseChannel: "unknown",
    returnReason: "unknown",
  });
});

test("public extractor can use deterministic fallback explicitly", async () => {
  const facts = await extractReturnFacts(
    "Changed my mind about the laptop I ordered online eight days ago",
    { today, useLLM: false },
  );

  assert.equal(facts.productCategory, "laptop");
  assert.equal(facts.purchaseChannel, "online");
  assert.equal(facts.returnReason, "change_of_mind");
  assert.equal(facts.purchaseDate, "2026-06-20");
});
