// COMMENT_LOCKED: Do not change this purpose/role comment unless the user explicitly asks.
// Purpose: Define shared TypeScript types for return requests, extracted facts, missing
// information prompts, policy decisions, tool results, and customer responses.
// Role in the brief: This file should keep the triage pipeline consistent across the UI,
// API route, agent orchestration, policy engine, and mocked tools.

export type PurchaseChannel = "online" | "store" | "unknown";

export type PaymentMethod = "card" | "cash" | "bnpl" | "unknown";

export type ReturnReason =
  | "change_of_mind"
  | "faulty"
  | "damaged_delivery"
  | "unknown";

export type ProductCategory =
  | "standard"
  | "software_media"
  | "tv"
  | "laptop"
  | "mobile_phone"
  | "washing_machine"
  | "unknown";

export type ReturnRoute =
  | "store"
  | "postal"
  | "collection"
  | "engineer_callout"
  | "repair_assessment"
  | "not_applicable"
  | "needs_more_info";

export type Entitlement =
  | "full_refund"
  | "exchange_only"
  | "repair_assessment"
  | "not_eligible"
  | "unknown";

export type MissingInfoField =
  | "purchase_date"
  | "purchase_channel"
  | "payment_method"
  | "product_category"
  | "return_reason";

export type PurchaseDateIssue = "invalid_date";

export interface ReturnRequest {
  input: string;
}

export interface ExtractedReturnFacts {
  productCategory: ProductCategory;
  purchaseChannel: PurchaseChannel;
  returnReason: ReturnReason;
  paymentMethod?: PaymentMethod;
  purchaseDate?: string;
  purchaseDateIssue?: PurchaseDateIssue;
  preferredRoute?: ReturnRoute;
  hasExtendedWarranty?: boolean;
  isVulnerableCustomer?: boolean;
  isPromotionalPeriod?: boolean;
}

export interface MissingInfoCheck {
  canProceed: boolean;
  missingFields: MissingInfoField[];
}

export interface PolicyDecision {
  eligible: boolean;
  entitlement: Entitlement;
  route: ReturnRoute;
  reasons: string[];
}

export interface ReturnRouteOption {
  route: ReturnRoute;
  title: string;
}

export interface ReturnRouteChoice {
  requiresChoice: boolean;
  options: ReturnRouteOption[];
  selectedRoute?: ReturnRoute;
  reason: string;
}

export interface TriageResponse {
  status: "needs_more_info" | "needs_route_choice" | "decided";
  message: string;
  missingInfo?: MissingInfoCheck;
  routeChoice?: ReturnRouteChoice;
  decision?: PolicyDecision;
}
