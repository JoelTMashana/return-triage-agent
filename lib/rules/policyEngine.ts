// COMMENT_LOCKED: Do not change this purpose/role comment unless the user explicitly asks.
// Purpose: Apply deterministic returns rules to the facts gathered by the agent.
// Role in the brief: This file should support requirement 2 by deciding eligibility,
// entitlement, exception handling, and processing route only after the required customer
// and order information is present.

import {
  categoryPolicies,
  exceptionPolicies,
  reasonPolicies,
  requiredInfoPolicy,
  returnWindowRules,
  storePaymentMethodReturnWindows,
} from "@/lib/rules/policyConfig";
import type {
  Entitlement,
  ExtractedReturnFacts,
  MissingInfoCheck,
  MissingInfoField,
  PolicyDecision,
  PurchaseChannel,
  ReturnRoute,
} from "@/lib/types/returns";

export interface PolicyEngineOptions {
  today?: Date;
}

type KnownPurchaseChannel = Exclude<PurchaseChannel, "unknown">;

export function checkMissingInfo(
  facts: ExtractedReturnFacts,
): MissingInfoCheck {
  const missingFields: MissingInfoField[] = requiredInfoPolicy.always.filter((field) =>
    isMissingField(facts, field),
  );
  const conditionalFields =
    (
      requiredInfoPolicy.byPurchaseChannel as Partial<
        Record<PurchaseChannel, MissingInfoField[]>
      >
    )[facts.purchaseChannel] ?? [];

  for (const field of conditionalFields) {
    if (isMissingField(facts, field) && !missingFields.includes(field)) {
      missingFields.push(field);
    }
  }

  return {
    canProceed: missingFields.length === 0,
    missingFields,
  };
}

export function evaluateReturnPolicy(
  facts: ExtractedReturnFacts,
  options: PolicyEngineOptions = {},
): PolicyDecision {
  const missingInfo = checkMissingInfo(facts);

  if (!missingInfo.canProceed) {
    return {
      eligible: false,
      entitlement: "unknown",
      route: "needs_more_info",
      reasons: [
        `More information is needed before a return decision can be made: ${missingInfo.missingFields.join(", ")}.`,
      ],
    };
  }

  const today = options.today ?? new Date();
  const ageInDays = getAgeInDays(facts.purchaseDate, today);

  if (ageInDays === null) {
    return {
      eligible: false,
      entitlement: "unknown",
      route: "needs_more_info",
      reasons: ["The purchase date could not be understood."],
    };
  }

  if (ageInDays < 0) {
    return {
      eligible: false,
      entitlement: "unknown",
      route: "needs_more_info",
      reasons: ["The purchase date appears to be in the future."],
    };
  }

  const purchaseChannel = facts.purchaseChannel as KnownPurchaseChannel;
  const categoryPolicy = categoryPolicies[facts.productCategory];
  const reasonPolicy = reasonPolicies[facts.returnReason];
  const returnWindow = getReturnWindow(facts, purchaseChannel);
  const windowDays =
    returnWindow.days +
    (facts.isPromotionalPeriod
      ? exceptionPolicies.promotionalPeriod.extraReturnWindowDays
      : 0);
  const isInsideReturnWindow = ageInDays <= windowDays;
  const reasons = [
    `${categoryPolicy.label} bought via ${purchaseChannel} has a ${windowDays}-day return window for this scenario.`,
    `The purchase is ${ageInDays} day${ageInDays === 1 ? "" : "s"} old.`,
  ];

  if (facts.paymentMethod === "bnpl" && purchaseChannel === "store") {
    reasons.push("In-store BNPL purchases use the 10-day return window.");
  }

  if (facts.isPromotionalPeriod) {
    reasons.push("A promotional period adds extra time to the return window.");
  }

  if (reasonPolicy.requiresReturnWindow && !isInsideReturnWindow) {
    return {
      eligible: false,
      entitlement: "not_eligible",
      route: "not_applicable",
      reasons: [
        ...reasons,
        "The return reason requires the item to be inside the return window, and this item is outside it.",
      ],
    };
  }

  let entitlement = resolveEntitlement(facts, isInsideReturnWindow);
  let route = resolveRoute(facts);

  if (facts.hasExtendedWarranty) {
    entitlement = exceptionPolicies.extendedWarranty.entitlement;
    route = exceptionPolicies.extendedWarranty.route;
    reasons.push("An extended warranty routes the case to repair assessment.");
  }

  if (facts.isVulnerableCustomer) {
    route = exceptionPolicies.vulnerableCustomer.route;
    reasons.push(exceptionPolicies.vulnerableCustomer.reason);
  }

  reasons.push(`The return reason is ${facts.returnReason}.`);

  return {
    eligible: true,
    entitlement,
    route,
    reasons,
  };
}

function isMissingField(
  facts: ExtractedReturnFacts,
  field: MissingInfoField,
): boolean {
  switch (field) {
    case "purchase_date":
      return !facts.purchaseDate;
    case "purchase_channel":
      return facts.purchaseChannel === "unknown";
    case "payment_method":
      return !facts.paymentMethod || facts.paymentMethod === "unknown";
    case "product_category":
      return facts.productCategory === "unknown";
    case "return_reason":
      return facts.returnReason === "unknown";
  }
}

function getReturnWindow(
  facts: ExtractedReturnFacts,
  purchaseChannel: KnownPurchaseChannel,
) {
  if (purchaseChannel === "store" && facts.paymentMethod === "bnpl") {
    return storePaymentMethodReturnWindows.bnpl;
  }

  return returnWindowRules[purchaseChannel][facts.productCategory];
}

function resolveEntitlement(
  facts: ExtractedReturnFacts,
  isInsideReturnWindow: boolean,
): Entitlement {
  const reasonPolicy = reasonPolicies[facts.returnReason];
  const returnWindowEntitlement =
    facts.purchaseChannel !== "unknown"
      ? returnWindowRules[facts.purchaseChannel][facts.productCategory]
          .entitlement
      : "unknown";

  if (
    isInsideReturnWindow &&
    (reasonPolicy.allowedEntitlements as readonly Entitlement[]).includes(
      returnWindowEntitlement,
    )
  ) {
    return returnWindowEntitlement;
  }

  return reasonPolicy.defaultEntitlement;
}

function resolveRoute(facts: ExtractedReturnFacts): ReturnRoute {
  const categoryPolicy = categoryPolicies[facts.productCategory];
  const reasonPolicy = reasonPolicies[facts.returnReason];
  const allowedRoutes = getAvailableReturnRoutes(facts);

  if (allowedRoutes.length === 0) {
    return categoryPolicy.defaultRoute;
  }

  if (
    facts.preferredRoute &&
    (allowedRoutes as readonly ReturnRoute[]).includes(facts.preferredRoute)
  ) {
    return facts.preferredRoute;
  }

  if ((allowedRoutes as readonly ReturnRoute[]).includes(reasonPolicy.defaultRoute)) {
    return reasonPolicy.defaultRoute;
  }

  if ((allowedRoutes as readonly ReturnRoute[]).includes(categoryPolicy.defaultRoute)) {
    return categoryPolicy.defaultRoute;
  }

  return allowedRoutes[0];
}

export function getAvailableReturnRoutes(
  facts: ExtractedReturnFacts,
): ReturnRoute[] {
  const categoryPolicy = categoryPolicies[facts.productCategory];
  const reasonPolicy = reasonPolicies[facts.returnReason];

  return categoryPolicy.allowedRoutes.filter((route) =>
    (reasonPolicy.allowedRoutes as readonly ReturnRoute[]).includes(route),
  );
}

function getAgeInDays(purchaseDate: string | undefined, today: Date) {
  if (!purchaseDate) {
    return null;
  }

  const parsedPurchaseDate = new Date(purchaseDate);

  if (Number.isNaN(parsedPurchaseDate.getTime())) {
    return null;
  }

  return Math.floor(
    (startOfUtcDay(today).getTime() - startOfUtcDay(parsedPurchaseDate).getTime()) /
      86_400_000,
  );
}

function startOfUtcDay(date: Date) {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}
