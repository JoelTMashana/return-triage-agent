// COMMENT_LOCKED: Do not change this purpose/role comment unless the user explicitly asks.
// Purpose: Merge newly extracted return facts with facts remembered from earlier turns.
// Role in the brief: This file should support multi-turn agentic behaviour by allowing the
// triage graph to gather missing information over multiple customer messages before safely
// checking policy, route, entitlement, and next steps.

import type {
  ExtractedReturnFacts,
  PaymentMethod,
  ProductCategory,
  PurchaseChannel,
  ReturnReason,
  ReturnRoute,
} from "@/lib/types/returns";

export function mergeExtractedReturnFacts(
  previousFacts: ExtractedReturnFacts | undefined,
  latestFacts: ExtractedReturnFacts,
): ExtractedReturnFacts {
  if (!previousFacts) {
    return { ...latestFacts };
  }

  const merged: ExtractedReturnFacts = {
    productCategory: mergeRequiredFact(
      previousFacts.productCategory,
      latestFacts.productCategory,
    ),
    purchaseChannel: mergeRequiredFact(
      previousFacts.purchaseChannel,
      latestFacts.purchaseChannel,
    ),
    returnReason: mergeRequiredFact(
      previousFacts.returnReason,
      latestFacts.returnReason,
    ),
  };
  const paymentMethod = mergeOptionalFact(
    previousFacts.paymentMethod,
    latestFacts.paymentMethod,
  );
  const preferredRoute = mergeOptionalRouteFact(
    previousFacts.preferredRoute,
    latestFacts.preferredRoute,
  );

  if (paymentMethod) {
    merged.paymentMethod = paymentMethod;
  }

  if (preferredRoute) {
    merged.preferredRoute = preferredRoute;
  }

  mergePurchaseDateFacts(merged, previousFacts, latestFacts);
  mergeBooleanFact(
    merged,
    "hasExtendedWarranty",
    previousFacts.hasExtendedWarranty,
    latestFacts.hasExtendedWarranty,
  );
  mergeBooleanFact(
    merged,
    "isVulnerableCustomer",
    previousFacts.isVulnerableCustomer,
    latestFacts.isVulnerableCustomer,
  );
  mergeBooleanFact(
    merged,
    "isPromotionalPeriod",
    previousFacts.isPromotionalPeriod,
    latestFacts.isPromotionalPeriod,
  );

  return merged;
}

function mergeRequiredFact<
  T extends ProductCategory | PurchaseChannel | ReturnReason,
>(previousValue: T, latestValue: T): T {
  return latestValue !== "unknown" ? latestValue : previousValue;
}

function mergeOptionalFact(
  previousValue: PaymentMethod | undefined,
  latestValue: PaymentMethod | undefined,
) {
  if (latestValue && latestValue !== "unknown") {
    return latestValue;
  }

  if (previousValue && previousValue !== "unknown") {
    return previousValue;
  }

  return undefined;
}

function mergeOptionalRouteFact(
  previousValue: ReturnRoute | undefined,
  latestValue: ReturnRoute | undefined,
) {
  return latestValue ?? previousValue;
}

function mergePurchaseDateFacts(
  merged: ExtractedReturnFacts,
  previousFacts: ExtractedReturnFacts,
  latestFacts: ExtractedReturnFacts,
) {
  if (latestFacts.purchaseDateIssue) {
    merged.purchaseDateIssue = latestFacts.purchaseDateIssue;
    return;
  }

  if (latestFacts.purchaseDate) {
    merged.purchaseDate = latestFacts.purchaseDate;
    return;
  }

  if (previousFacts.purchaseDateIssue) {
    merged.purchaseDateIssue = previousFacts.purchaseDateIssue;
    return;
  }

  if (previousFacts.purchaseDate) {
    merged.purchaseDate = previousFacts.purchaseDate;
  }
}

function mergeBooleanFact(
  merged: ExtractedReturnFacts,
  field:
    | "hasExtendedWarranty"
    | "isVulnerableCustomer"
    | "isPromotionalPeriod",
  previousValue: boolean | undefined,
  latestValue: boolean | undefined,
) {
  if (previousValue || latestValue) {
    merged[field] = true;
  }
}
