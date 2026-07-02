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

const { mergeExtractedReturnFacts } = require("../lib/agent/mergeFacts.ts");

test("latest known facts fill previous unknown facts", () => {
  const merged = mergeExtractedReturnFacts(
    {
      productCategory: "laptop",
      purchaseChannel: "unknown",
      returnReason: "unknown",
    },
    {
      productCategory: "unknown",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      purchaseDate: "2026-06-20",
    },
  );

  assert.deepEqual(merged, {
    productCategory: "laptop",
    purchaseChannel: "online",
    returnReason: "change_of_mind",
    purchaseDate: "2026-06-20",
  });
});

test("latest unknown values do not erase previous known values", () => {
  const merged = mergeExtractedReturnFacts(
    {
      productCategory: "tv",
      purchaseChannel: "online",
      returnReason: "faulty",
      purchaseDate: "2026-06-07",
    },
    {
      productCategory: "unknown",
      purchaseChannel: "unknown",
      returnReason: "unknown",
    },
  );

  assert.equal(merged.productCategory, "tv");
  assert.equal(merged.purchaseChannel, "online");
  assert.equal(merged.returnReason, "faulty");
  assert.equal(merged.purchaseDate, "2026-06-07");
});

test("latest known values can correct previous known values", () => {
  const merged = mergeExtractedReturnFacts(
    {
      productCategory: "laptop",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
    },
    {
      productCategory: "tv",
      purchaseChannel: "store",
      returnReason: "faulty",
      paymentMethod: "card",
    },
  );

  assert.equal(merged.productCategory, "tv");
  assert.equal(merged.purchaseChannel, "store");
  assert.equal(merged.returnReason, "faulty");
  assert.equal(merged.paymentMethod, "card");
});

test("valid later purchase date clears previous invalid date issue", () => {
  const merged = mergeExtractedReturnFacts(
    {
      productCategory: "standard",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      purchaseDateIssue: "invalid_date",
    },
    {
      productCategory: "unknown",
      purchaseChannel: "unknown",
      returnReason: "unknown",
      purchaseDate: "2026-06-20",
    },
  );

  assert.equal(merged.purchaseDate, "2026-06-20");
  assert.equal(merged.purchaseDateIssue, undefined);
});

test("later invalid date issue clears previous valid purchase date", () => {
  const merged = mergeExtractedReturnFacts(
    {
      productCategory: "standard",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      purchaseDate: "2026-06-20",
    },
    {
      productCategory: "unknown",
      purchaseChannel: "unknown",
      returnReason: "unknown",
      purchaseDateIssue: "invalid_date",
    },
  );

  assert.equal(merged.purchaseDate, undefined);
  assert.equal(merged.purchaseDateIssue, "invalid_date");
});

test("true exception flags are preserved across turns", () => {
  const merged = mergeExtractedReturnFacts(
    {
      productCategory: "tv",
      purchaseChannel: "online",
      returnReason: "faulty",
      isVulnerableCustomer: true,
    },
    {
      productCategory: "unknown",
      purchaseChannel: "unknown",
      returnReason: "unknown",
      hasExtendedWarranty: true,
    },
  );

  assert.equal(merged.isVulnerableCustomer, true);
  assert.equal(merged.hasExtendedWarranty, true);
});

test("later preferred route is merged into previous return facts", () => {
  const merged = mergeExtractedReturnFacts(
    {
      productCategory: "laptop",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      purchaseDate: "2026-06-20",
    },
    {
      productCategory: "unknown",
      purchaseChannel: "unknown",
      returnReason: "unknown",
      preferredRoute: "postal",
    },
  );

  assert.equal(merged.productCategory, "laptop");
  assert.equal(merged.purchaseDate, "2026-06-20");
  assert.equal(merged.preferredRoute, "postal");
});
