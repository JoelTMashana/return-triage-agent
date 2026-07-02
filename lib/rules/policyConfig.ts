// COMMENT_LOCKED: Do not change this purpose/role comment unless the user explicitly asks.
// Purpose: Hold configurable Currys returns policy values and decision thresholds.
// Role in the brief: This file should model business rules such as online return windows,
// software/media exceptions, faulty-item handling, store/postal/engineer routing, and
// special-case allowances like warranties or promotional periods.

import type {
  Entitlement,
  MissingInfoField,
  PaymentMethod,
  ProductCategory,
  PurchaseChannel,
  ReturnReason,
  ReturnRoute,
} from "@/lib/types/returns";

export interface ReturnWindowRule {
  days: number;
  entitlement: Entitlement;
}

export interface CategoryPolicy {
  label: string;
  defaultRoute: ReturnRoute;
  allowedRoutes: ReturnRoute[];
  onlineChangeOfMindWindowDays: number;
  storeChangeOfMindWindowDays: number;
}

export interface ReasonPolicy {
  defaultEntitlement: Entitlement;
  allowedEntitlements: Entitlement[];
  defaultRoute: ReturnRoute;
  allowedRoutes: ReturnRoute[];
  requiresReturnWindow: boolean;
}

export interface RequiredInfoPolicy {
  always: MissingInfoField[];
  byPurchaseChannel: Partial<Record<PurchaseChannel, MissingInfoField[]>>;
}

export const requiredInfoPolicy = {
  always: ["purchase_date", "purchase_channel", "product_category", "return_reason"],
  byPurchaseChannel: {
    store: ["payment_method"],
  },
} satisfies RequiredInfoPolicy;

export const returnWindowRules = {
  online: {
    standard: { days: 21, entitlement: "full_refund" },
    software_media: { days: 14, entitlement: "full_refund" },
    tv: { days: 21, entitlement: "full_refund" },
    laptop: { days: 21, entitlement: "full_refund" },
    mobile_phone: { days: 21, entitlement: "full_refund" },
    washing_machine: { days: 21, entitlement: "full_refund" },
    unknown: { days: 21, entitlement: "unknown" },
  },
  store: {
    standard: { days: 21, entitlement: "full_refund" },
    software_media: { days: 14, entitlement: "full_refund" },
    tv: { days: 21, entitlement: "full_refund" },
    laptop: { days: 21, entitlement: "full_refund" },
    mobile_phone: { days: 21, entitlement: "full_refund" },
    washing_machine: { days: 21, entitlement: "full_refund" },
    unknown: { days: 21, entitlement: "unknown" },
  },
} satisfies Record<
  Exclude<PurchaseChannel, "unknown">,
  Record<ProductCategory, ReturnWindowRule>
>;

export const storePaymentMethodReturnWindows = {
  default: { days: 21, entitlement: "full_refund" },
  bnpl: { days: 10, entitlement: "full_refund" },
} satisfies { default: ReturnWindowRule } & Partial<
  Record<Exclude<PaymentMethod, "unknown">, ReturnWindowRule>
>;

export const categoryPolicies = {
  standard: {
    label: "standard item",
    defaultRoute: "postal", // can be postal or in store return
    allowedRoutes: ["postal", "store", "collection"],
    onlineChangeOfMindWindowDays: 21,
    storeChangeOfMindWindowDays: 21,
  },
  software_media: {
    label: "software or media item",
    defaultRoute: "postal", // can be postal or in store return
    allowedRoutes: ["postal", "store", "collection"],
    onlineChangeOfMindWindowDays: 14,
    storeChangeOfMindWindowDays: 14,
  },
  tv: {
    label: "TV",
    defaultRoute: "postal", // can also be postal or in store return, repair assesment should happy if the user is out of the returns window for sure, but within they can decide to rapair, or do postal or in store
    allowedRoutes: ["postal", "store", "collection", "repair_assessment"],
    onlineChangeOfMindWindowDays: 21,
    storeChangeOfMindWindowDays: 21,
  },
  laptop: {
    label: "laptop",
    defaultRoute: "postal",  // can be postal or in store return
    allowedRoutes: ["postal", "store", "collection"],
    onlineChangeOfMindWindowDays: 21,
    storeChangeOfMindWindowDays: 21,
  },
  mobile_phone: {
    label: "mobile phone",
    defaultRoute: "postal", // can be postal or in store return
    allowedRoutes: ["postal", "store", "collection"],
    onlineChangeOfMindWindowDays: 21,
    storeChangeOfMindWindowDays: 21,
  },
  washing_machine: {
    label: "washing machine",
    defaultRoute: "engineer_callout",
    allowedRoutes: ["engineer_callout", "collection"],
    onlineChangeOfMindWindowDays: 21,
    storeChangeOfMindWindowDays: 21,
  },
  unknown: {
    label: "item",
    defaultRoute: "needs_more_info",
    allowedRoutes: ["needs_more_info"],
    onlineChangeOfMindWindowDays: 21,
    storeChangeOfMindWindowDays: 21,
  },
} satisfies Record<ProductCategory, CategoryPolicy>;

export const reasonPolicies = {
  change_of_mind: {
    defaultEntitlement: "full_refund",
    allowedEntitlements: ["full_refund", "exchange_only"],
    defaultRoute: "postal",
    allowedRoutes: ["postal", "store", "collection"],
    requiresReturnWindow: true,
  },
  faulty: {
    defaultEntitlement: "repair_assessment",
    allowedEntitlements: ["repair_assessment", "exchange_only", "full_refund"],
    defaultRoute: "repair_assessment",
    allowedRoutes: ["repair_assessment", "engineer_callout", "store", "collection"],
    requiresReturnWindow: false,
  },
  damaged_delivery: {
    defaultEntitlement: "exchange_only",
    allowedEntitlements: ["exchange_only", "full_refund"],
    defaultRoute: "postal",
    allowedRoutes: ["postal", "store", "collection"],
    requiresReturnWindow: false,
  },
  unknown: {
    defaultEntitlement: "unknown",
    allowedEntitlements: ["unknown"],
    defaultRoute: "needs_more_info",
    allowedRoutes: ["needs_more_info"],
    requiresReturnWindow: false,
  },
} satisfies Record<ReturnReason, ReasonPolicy>;

export const exceptionPolicies = {
  extendedWarranty: {
    entitlement: "repair_assessment",
    route: "repair_assessment",
  },
  vulnerableCustomer: {
    route: "collection",
    reason:
      "Customer may need an assisted collection rather than being expected to visit a store or post the item.",
  },
  promotionalPeriod: {
    extraReturnWindowDays: 14,
  },
} satisfies {
  extendedWarranty: {
    entitlement: Entitlement;
    route: ReturnRoute;
  };
  vulnerableCustomer: {
    route: ReturnRoute;
    reason: string;
  };
  promotionalPeriod: {
    extraReturnWindowDays: number;
  };
};
