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
  checkMissingInfo,
  evaluateReturnPolicy,
} = require("../lib/rules/policyEngine.ts");

const today = new Date("2026-06-28T12:00:00.000Z");

test("online returns do not require payment method", () => {
  const result = checkMissingInfo({
    productCategory: "laptop",
    purchaseChannel: "online",
    returnReason: "change_of_mind",
    purchaseDate: "2026-06-20",
  });

  assert.deepEqual(result, {
    canProceed: true,
    missingFields: [],
  });
});

test("store returns require payment method so BNPL can be checked", () => {
  const result = checkMissingInfo({
    productCategory: "laptop",
    purchaseChannel: "store",
    returnReason: "change_of_mind",
    purchaseDate: "2026-06-20",
  });

  assert.deepEqual(result, {
    canProceed: false,
    missingFields: ["payment_method"],
  });
});

test("online change-of-mind laptop inside window gets full refund and postal route", () => {
  const decision = evaluateReturnPolicy(
    {
      productCategory: "laptop",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      purchaseDate: "2026-06-20",
    },
    { today },
  );

  assert.equal(decision.eligible, true);
  assert.equal(decision.entitlement, "full_refund");
  assert.equal(decision.route, "postal");
});

test("preferred route can override the default when allowed", () => {
  const decision = evaluateReturnPolicy(
    {
      productCategory: "laptop",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      preferredRoute: "store",
      purchaseDate: "2026-06-20",
    },
    { today },
  );

  assert.equal(decision.eligible, true);
  assert.equal(decision.entitlement, "full_refund");
  assert.equal(decision.route, "store");
});

test("store BNPL change-of-mind return outside 10-day window is not eligible", () => {
  const decision = evaluateReturnPolicy(
    {
      productCategory: "mobile_phone",
      purchaseChannel: "store",
      paymentMethod: "bnpl",
      returnReason: "change_of_mind",
      purchaseDate: "2026-06-10",
    },
    { today },
  );

  assert.equal(decision.eligible, false);
  assert.equal(decision.entitlement, "not_eligible");
  assert.equal(decision.route, "not_applicable");
});

test("faulty TV can override category default into repair assessment", () => {
  const decision = evaluateReturnPolicy(
    {
      productCategory: "tv",
      purchaseChannel: "online",
      returnReason: "faulty",
      purchaseDate: "2026-05-01",
    },
    { today },
  );

  assert.equal(decision.eligible, true);
  assert.equal(decision.entitlement, "repair_assessment");
  assert.equal(decision.route, "repair_assessment");
});

test("vulnerable customer exception routes eligible TV return to collection", () => {
  const decision = evaluateReturnPolicy(
    {
      productCategory: "tv",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      purchaseDate: "2026-06-20",
      isVulnerableCustomer: true,
    },
    { today },
  );

  assert.equal(decision.eligible, true);
  assert.equal(decision.entitlement, "full_refund");
  assert.equal(decision.route, "collection");
});

test("faulty washing machine can route to engineer call-out", () => {
  const decision = evaluateReturnPolicy(
    {
      productCategory: "washing_machine",
      purchaseChannel: "online",
      returnReason: "faulty",
      purchaseDate: "2026-06-01",
    },
    { today },
  );

  assert.equal(decision.eligible, true);
  assert.equal(decision.entitlement, "repair_assessment");
  assert.equal(decision.route, "engineer_callout");
});
