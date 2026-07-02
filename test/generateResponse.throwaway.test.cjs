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
  generateTriageResponse,
  generateTriageResponseFallback,
} = require("../lib/agent/generateResponse.ts");

test("fallback asks for missing information without deciding eligibility", () => {
  const response = generateTriageResponseFallback({
    input: "I want to return my laptop",
    facts: {
      productCategory: "laptop",
      purchaseChannel: "unknown",
      returnReason: "unknown",
    },
    missingInfo: {
      canProceed: false,
      missingFields: ["purchase_date", "purchase_channel", "return_reason"],
    },
  });

  assert.equal(response.status, "needs_more_info");
  assert.deepEqual(response.missingInfo.missingFields, [
    "purchase_date",
    "purchase_channel",
    "return_reason",
  ]);
  assert.match(response.message, /when you bought the item/);
  assert.match(response.message, /whether you bought it online or in store/);
  assert.doesNotMatch(response.message, /eligible under/);
});

test("fallback can explain policy-level clarification reasons", () => {
  const response = generateTriageResponseFallback({
    input: "I bought a TV online tomorrow and it is faulty",
    facts: {
      productCategory: "tv",
      purchaseChannel: "online",
      returnReason: "faulty",
      purchaseDate: "2026-06-29",
    },
    missingInfo: {
      canProceed: false,
      missingFields: ["purchase_date"],
    },
    decision: {
      eligible: false,
      entitlement: "unknown",
      route: "needs_more_info",
      reasons: ["The purchase date appears to be in the future."],
    },
  });

  assert.equal(response.status, "needs_more_info");
  assert.match(response.message, /future/);
  assert.match(response.message, /when you bought the item/);
  assert.doesNotMatch(response.message, /eligible under/);
});

test("fallback explains invalid purchase dates specifically", () => {
  const response = generateTriageResponseFallback({
    input: "I bought a toaster online on 31/02/2026 and changed my mind",
    facts: {
      productCategory: "standard",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      purchaseDateIssue: "invalid_date",
    },
    missingInfo: {
      canProceed: false,
      missingFields: ["purchase_date"],
    },
  });

  assert.equal(response.status, "needs_more_info");
  assert.match(response.message, /does not look valid/);
  assert.match(response.message, /correct purchase date/);
  assert.doesNotMatch(response.message, /eligible under/);
});

test("fallback includes route instructions for eligible decisions", () => {
  const response = generateTriageResponseFallback(buildDecidedInput({
    eligible: true,
    entitlement: "full_refund",
    route: "postal",
  }));

  assert.equal(response.status, "decided");
  assert.equal(response.decision.eligible, true);
  assert.match(response.message, /Your return appears to be eligible/);
  assert.match(response.message, /Full refund/);
  assert.match(response.message, /Return by post/);
  assert.doesNotMatch(response.message, /The customer/i);
});

test("fallback omits route action text for not eligible decisions", () => {
  const input = buildDecidedInput({
    eligible: false,
    entitlement: "not_eligible",
    route: "not_applicable",
  });

  const response = generateTriageResponseFallback(input);

  assert.equal(response.status, "decided");
  assert.equal(response.decision.eligible, false);
  assert.match(response.message, /does not appear to be eligible/);
  assert.match(response.message, /Not eligible/);
  assert.doesNotMatch(response.message, /Package the item securely/);
  assert.doesNotMatch(response.message, /The customer/i);
});

test("fallback asks customer to choose when multiple routes are available", () => {
  const input = buildDecidedInput({
    eligible: true,
    entitlement: "full_refund",
    route: "postal",
  });
  delete input.routeInstructions;
  input.routeChoice = {
    requiresChoice: true,
    options: [
      { route: "postal", title: "Return by post" },
      { route: "store", title: "Return in store" },
    ],
    reason:
      "More than one return route is available, so the customer should choose how they want to proceed.",
  };

  const response = generateTriageResponseFallback(input);

  assert.equal(response.status, "needs_route_choice");
  assert.equal(response.decision.eligible, true);
  assert.deepEqual(response.routeChoice.options.map((option) => option.route), [
    "postal",
    "store",
  ]);
  assert.match(response.message, /Available routes/);
  assert.match(response.message, /Which route/);
  assert.doesNotMatch(response.message, /Package the item securely/);
});

test("fallback avoids promising a refund before assessment routes finish", () => {
  const response = generateTriageResponseFallback(buildDecidedInput({
    eligible: true,
    entitlement: "full_refund",
    route: "repair_assessment",
  }));

  assert.equal(response.status, "decided");
  assert.equal(response.decision.route, "repair_assessment");
  assert.match(response.message, /subject to final checks/);
  assert.match(response.message, /final remedy after the item has been assessed/);
  assert.doesNotMatch(response.message, /Full refund:/);
  assert.doesNotMatch(response.message, /You will receive/i);
});

test("public response generator can use deterministic fallback explicitly", async () => {
  const response = await generateTriageResponse(buildDecidedInput({
    eligible: true,
    entitlement: "repair_assessment",
    route: "repair_assessment",
  }), { useLLM: false });

  assert.equal(response.status, "decided");
  assert.equal(response.decision.entitlement, "repair_assessment");
  assert.match(response.message, /Repair assessment/);
});

test("decided responses require policy and instruction context", () => {
  assert.throws(
    () =>
      generateTriageResponseFallback({
        input: "I bought a TV online yesterday and it is faulty",
        facts: {
          productCategory: "tv",
          purchaseChannel: "online",
          returnReason: "faulty",
          purchaseDate: "2026-06-27",
        },
        missingInfo: {
          canProceed: true,
          missingFields: [],
        },
      }),
    /policy decision and entitlement instructions/i,
  );
});

test("eligible decided responses require route instructions", () => {
  const input = buildDecidedInput({
    eligible: true,
    entitlement: "full_refund",
    route: "postal",
  });
  delete input.routeInstructions;

  assert.throws(
    () => generateTriageResponseFallback(input),
    /route instructions/i,
  );
});

function buildDecidedInput(overrides) {
  const decision = {
    eligible: overrides.eligible,
    entitlement: overrides.entitlement,
    route: overrides.route,
    reasons: ["The item is inside the MVP return window."],
  };

  return {
    input: "I bought a laptop online eight days ago and changed my mind",
    facts: {
      productCategory: "laptop",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      purchaseDate: "2026-06-20",
    },
    missingInfo: {
      canProceed: true,
      missingFields: [],
    },
    decision,
    routeInstructions: routeInstructionsByRoute[decision.route],
    entitlementInstructions:
      entitlementInstructionsByEntitlement[decision.entitlement],
  };
}

const routeInstructionsByRoute = {
  postal: {
    route: "postal",
    title: "Return by post",
    customerAction:
      "Package the item securely and use the postal return instructions provided by Currys.",
    operationalNote:
      "Best for standard items where the customer can package and send the product.",
  },
  repair_assessment: {
    route: "repair_assessment",
    title: "Repair assessment",
    customerAction:
      "The item needs to be assessed so Currys can confirm whether repair, exchange, or refund is appropriate.",
    operationalNote:
      "Used where the product may be faulty or covered by an extended warranty.",
  },
};

const entitlementInstructionsByEntitlement = {
  full_refund: {
    entitlement: "full_refund",
    title: "Full refund",
    customerMessage:
      "You should be eligible for a refund using the original payment method, subject to final checks.",
  },
  repair_assessment: {
    entitlement: "repair_assessment",
    title: "Repair assessment",
    customerMessage:
      "The item needs assessment before Currys confirms the final remedy.",
  },
  not_eligible: {
    entitlement: "not_eligible",
    title: "Not eligible",
    customerMessage: "This return is not eligible under the current policy rules.",
  },
};
