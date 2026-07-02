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
  checkReturnMissingInfoTool,
  evaluateReturnPolicyTool,
  getEntitlementInstructionsTool,
  getReturnRouteOptionsTool,
  getReturnRouteInstructionsTool,
  returnAgentTools,
} = require("../lib/tools/returnTools.ts");

test("tool registry exposes the expected callable return tools", () => {
  assert.deepEqual(
    returnAgentTools.map((tool) => tool.name),
    [
      "check_return_missing_info",
      "evaluate_return_policy",
      "get_return_route_options",
      "get_return_route_instructions",
      "get_entitlement_instructions",
    ],
  );

  assert.equal(typeof returnAgentTools[0].invoke, "function");
});

test("missing-info tool delegates to the policy missing-info check", () => {
  const result = checkReturnMissingInfoTool({
    productCategory: "tv",
    purchaseChannel: "store",
    returnReason: "faulty",
    purchaseDate: "2026-06-20",
  });

  assert.deepEqual(result, {
    canProceed: false,
    missingFields: ["payment_method"],
  });
});

test("policy tool returns a deterministic policy decision", () => {
  const decision = evaluateReturnPolicyTool({
    today: "2026-06-28T12:00:00.000Z",
    facts: {
      productCategory: "washing_machine",
      purchaseChannel: "online",
      returnReason: "faulty",
      purchaseDate: "2026-06-01",
    },
  });

  assert.equal(decision.eligible, true);
  assert.equal(decision.entitlement, "repair_assessment");
  assert.equal(decision.route, "engineer_callout");
});

test("route options tool asks for a choice when multiple routes are available", () => {
  const routeChoice = getReturnRouteOptionsTool({
    facts: {
      productCategory: "laptop",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      purchaseDate: "2026-06-20",
    },
    decision: {
      eligible: true,
      entitlement: "full_refund",
      route: "postal",
      reasons: ["Inside the return window."],
    },
  });

  assert.equal(routeChoice.requiresChoice, true);
  assert.deepEqual(routeChoice.options.map((option) => option.route), [
    "postal",
    "store",
  ]);
});

test("route options tool resolves a stated route preference", () => {
  const routeChoice = getReturnRouteOptionsTool({
    facts: {
      productCategory: "laptop",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      preferredRoute: "store",
      purchaseDate: "2026-06-20",
    },
    decision: {
      eligible: true,
      entitlement: "full_refund",
      route: "store",
      reasons: ["Inside the return window."],
    },
  });

  assert.equal(routeChoice.requiresChoice, false);
  assert.equal(routeChoice.selectedRoute, "store");
});

test("route instruction tool explains collection route", () => {
  const instructions = getReturnRouteInstructionsTool({ route: "collection" });

  assert.equal(instructions.title, "Arrange collection");
  assert.match(instructions.customerAction, /does not need to visit a store/);
});

test("entitlement instruction tool explains full refund entitlement", () => {
  const instructions = getEntitlementInstructionsTool({
    entitlement: "full_refund",
  });

  assert.equal(instructions.title, "Full refund");
  assert.match(instructions.customerMessage, /eligible for a refund/);
});
