/** MM-T15至23、T30及T37至43的闭合业务输入；身份、授权、原批准和执行事务不来自模型参数。 */
import { z } from "zod";
export declare const FinanceExplainInput: z.ZodObject<{
    enterpriseId: z.ZodString;
} & {
    section: z.ZodDefault<z.ZodEnum<["summary", "adjustments", "revenues", "allocations", "lines", "metrics", "metric_rows", "charges", "statements", "movements", "refunds", "issues", "quantities", "documents", "exceptions", "invoice_obligations"]>>;
    metric: z.ZodDefault<z.ZodNullable<z.ZodEnum<["orders_created", "orders_completed", "orders_in_transit", "orders_waiting", "duration_trend", "region_ranking", "order_map", "orders_trend", "latest_orders", "first_received_weight", "freight_publications", "route_adoptions", "online_deals", "regional_weight", "revenue", "receivables", "gross_margin", "net_profit", "revenue_share", "year_over_year", "taxes", "revenue_trend", "regional_revenue"]>>>;
    offset: z.ZodDefault<z.ZodNumber>;
    limit: z.ZodDefault<z.ZodNumber>;
    target: z.ZodEnum<["charge", "statement", "movement", "refund", "business", "report", "customer_business"]>;
    recordId: z.ZodNullable<z.ZodString>;
    customerId: z.ZodNullable<z.ZodString>;
    business: z.ZodNullable<z.ZodObject<{
        kind: z.ZodEnum<["transport", "service"]>;
        id: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        id: string;
        kind: "transport" | "service";
    }, {
        id: string;
        kind: "transport" | "service";
    }>>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string;
    offset: number;
    limit: number;
    customerId: string | null;
    business: {
        id: string;
        kind: "transport" | "service";
    } | null;
    target: "charge" | "business" | "movement" | "statement" | "refund" | "report" | "customer_business";
    recordId: string | null;
    metric: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue" | null;
    section: "issues" | "lines" | "allocations" | "adjustments" | "documents" | "charges" | "quantities" | "summary" | "exceptions" | "movements" | "revenues" | "refunds" | "metrics" | "statements" | "metric_rows" | "invoice_obligations";
}, {
    enterpriseId: string;
    customerId: string | null;
    business: {
        id: string;
        kind: "transport" | "service";
    } | null;
    target: "charge" | "business" | "movement" | "statement" | "refund" | "report" | "customer_business";
    recordId: string | null;
    offset?: number | undefined;
    limit?: number | undefined;
    metric?: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue" | null | undefined;
    section?: "issues" | "lines" | "allocations" | "adjustments" | "documents" | "charges" | "quantities" | "summary" | "exceptions" | "movements" | "revenues" | "refunds" | "metrics" | "statements" | "metric_rows" | "invoice_obligations" | undefined;
}>;
export declare const ReconciliationInput: z.ZodObject<{
    enterpriseId: z.ZodString;
} & {
    movementId: z.ZodString;
    chargeIds: z.ZodArray<z.ZodString, "many">;
    statementId: z.ZodNullable<z.ZodString>;
    replacesId: z.ZodNullable<z.ZodString>;
    evidence: z.ZodString;
} & {
    operationId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    evidence: string;
    enterpriseId: string;
    operationId: string;
    movementId: string;
    statementId: string | null;
    replacesId: string | null;
    chargeIds: string[];
}, {
    evidence: string;
    enterpriseId: string;
    operationId: string;
    movementId: string;
    statementId: string | null;
    replacesId: string | null;
    chargeIds: string[];
}>;
export declare const InvoiceCheckInput: z.ZodObject<{
    enterpriseId: z.ZodString;
} & {
    section: z.ZodDefault<z.ZodEnum<["summary", "lines", "matches", "allocations", "events", "corrections", "observations", "differences", "transcriptions"]>>;
    matchId: z.ZodDefault<z.ZodNullable<z.ZodString>>;
    offset: z.ZodDefault<z.ZodNumber>;
    limit: z.ZodDefault<z.ZodNumber>;
    target: z.ZodEnum<["quota", "red_quota", "request", "book", "customer_book", "customer_request"]>;
    recordId: z.ZodString;
    customerId: z.ZodNullable<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string;
    offset: number;
    limit: number;
    customerId: string | null;
    matchId: string | null;
    target: "book" | "request" | "quota" | "red_quota" | "customer_book" | "customer_request";
    recordId: string;
    section: "lines" | "allocations" | "observations" | "summary" | "differences" | "events" | "matches" | "corrections" | "transcriptions";
}, {
    enterpriseId: string;
    customerId: string | null;
    target: "book" | "request" | "quota" | "red_quota" | "customer_book" | "customer_request";
    recordId: string;
    offset?: number | undefined;
    limit?: number | undefined;
    matchId?: string | null | undefined;
    section?: "lines" | "allocations" | "observations" | "summary" | "differences" | "events" | "matches" | "corrections" | "transcriptions" | undefined;
}>;
export declare const InvoiceDraftInput: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
    enterpriseId: z.ZodString;
} & {
    kind: z.ZodLiteral<"business">;
    command: z.ZodObject<{
        operationId: z.ZodString;
        id: z.ZodOptional<z.ZodString>;
        expectedRevision: z.ZodNumber;
        colour: z.ZodEnum<["blue", "red"]>;
        lines: z.ZodArray<z.ZodObject<{
            chargeId: z.ZodString;
            amounts: z.ZodObject<{
                net: z.ZodString;
                tax: z.ZodString;
                gross: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                tax: string;
                net: string;
                gross: string;
            }, {
                tax: string;
                net: string;
                gross: string;
            }>;
            originalAllocationId: z.ZodNullable<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            originalAllocationId: string | null;
        }, {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            originalAllocationId: string | null;
        }>, "many">;
        evidence: z.ZodString;
        reissue: z.ZodOptional<z.ZodObject<{
            redBookId: z.ZodString;
            fact: z.ZodObject<{
                kind: z.ZodEnum<["match", "correction"]>;
                id: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                id: string;
                kind: "correction" | "match";
            }, {
                id: string;
                kind: "correction" | "match";
            }>;
        }, "strict", z.ZodTypeAny, {
            fact: {
                id: string;
                kind: "correction" | "match";
            };
            redBookId: string;
        }, {
            fact: {
                id: string;
                kind: "correction" | "match";
            };
            redBookId: string;
        }>>;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            originalAllocationId: string | null;
        }[];
        colour: "blue" | "red";
        id?: string | undefined;
        reissue?: {
            fact: {
                id: string;
                kind: "correction" | "match";
            };
            redBookId: string;
        } | undefined;
    }, {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            originalAllocationId: string | null;
        }[];
        colour: "blue" | "red";
        id?: string | undefined;
        reissue?: {
            fact: {
                id: string;
                kind: "correction" | "match";
            };
            redBookId: string;
        } | undefined;
    }>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string;
    kind: "business";
    command: {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            originalAllocationId: string | null;
        }[];
        colour: "blue" | "red";
        id?: string | undefined;
        reissue?: {
            fact: {
                id: string;
                kind: "correction" | "match";
            };
            redBookId: string;
        } | undefined;
    };
}, {
    enterpriseId: string;
    kind: "business";
    command: {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            originalAllocationId: string | null;
        }[];
        colour: "blue" | "red";
        id?: string | undefined;
        reissue?: {
            fact: {
                id: string;
                kind: "correction" | "match";
            };
            redBookId: string;
        } | undefined;
    };
}>, z.ZodObject<{
    enterpriseId: z.ZodString;
} & {
    kind: z.ZodLiteral<"correction">;
    command: z.ZodObject<{
        operationId: z.ZodString;
        id: z.ZodOptional<z.ZodString>;
        expectedRevision: z.ZodNumber;
        bookId: z.ZodString;
        lines: z.ZodArray<z.ZodObject<{
            chargeId: z.ZodString;
            documentLineId: z.ZodString;
            amounts: z.ZodObject<{
                net: z.ZodString;
                tax: z.ZodString;
                gross: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                tax: string;
                net: string;
                gross: string;
            }, {
                tax: string;
                net: string;
                gross: string;
            }>;
        }, "strict", z.ZodTypeAny, {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            documentLineId: string;
        }, {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            documentLineId: string;
        }>, "many">;
        evidence: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            documentLineId: string;
        }[];
        bookId: string;
        id?: string | undefined;
    }, {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            documentLineId: string;
        }[];
        bookId: string;
        id?: string | undefined;
    }>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string;
    kind: "correction";
    command: {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            documentLineId: string;
        }[];
        bookId: string;
        id?: string | undefined;
    };
}, {
    enterpriseId: string;
    kind: "correction";
    command: {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            documentLineId: string;
        }[];
        bookId: string;
        id?: string | undefined;
    };
}>, z.ZodObject<{
    enterpriseId: z.ZodString;
} & {
    kind: z.ZodLiteral<"customer">;
    customerId: z.ZodString;
    command: z.ZodObject<{
        operationId: z.ZodString;
        lines: z.ZodArray<z.ZodObject<{
            chargeId: z.ZodString;
            amounts: z.ZodObject<{
                net: z.ZodString;
                tax: z.ZodString;
                gross: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                tax: string;
                net: string;
                gross: string;
            }, {
                tax: string;
                net: string;
                gross: string;
            }>;
            selectionFingerprint: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            selectionFingerprint?: string | undefined;
        }, {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            selectionFingerprint?: string | undefined;
        }>, "many">;
        evidence: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        operationId: string;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            selectionFingerprint?: string | undefined;
        }[];
    }, {
        evidence: string;
        operationId: string;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            selectionFingerprint?: string | undefined;
        }[];
    }>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string;
    kind: "customer";
    customerId: string;
    command: {
        evidence: string;
        operationId: string;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            selectionFingerprint?: string | undefined;
        }[];
    };
}, {
    enterpriseId: string;
    kind: "customer";
    customerId: string;
    command: {
        evidence: string;
        operationId: string;
        lines: {
            amounts: {
                tax: string;
                net: string;
                gross: string;
            };
            chargeId: string;
            selectionFingerprint?: string | undefined;
        }[];
    };
}>]>;
export declare const RefundDraftInput: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
    enterpriseId: z.ZodString;
} & {
    kind: z.ZodLiteral<"enterprise">;
    command: z.ZodObject<{
        movementId: z.ZodString;
        accountId: z.ZodString;
        allocations: z.ZodArray<z.ZodObject<{
            allocationId: z.ZodString;
            amount: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            amount: string;
            allocationId: string;
        }, {
            amount: string;
            allocationId: string;
        }>, "many">;
        unallocatedAmount: z.ZodString;
        reason: z.ZodString;
        changeSourceId: z.ZodString;
        evidence: z.ZodString;
    } & {
        operationId: z.ZodString;
        id: z.ZodOptional<z.ZodString>;
        expectedRevision: z.ZodNumber;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        allocations: {
            amount: string;
            allocationId: string;
        }[];
        movementId: string;
        accountId: string;
        reason: string;
        unallocatedAmount: string;
        changeSourceId: string;
        id?: string | undefined;
    }, {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        allocations: {
            amount: string;
            allocationId: string;
        }[];
        movementId: string;
        accountId: string;
        reason: string;
        unallocatedAmount: string;
        changeSourceId: string;
        id?: string | undefined;
    }>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string;
    kind: "enterprise";
    command: {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        allocations: {
            amount: string;
            allocationId: string;
        }[];
        movementId: string;
        accountId: string;
        reason: string;
        unallocatedAmount: string;
        changeSourceId: string;
        id?: string | undefined;
    };
}, {
    enterpriseId: string;
    kind: "enterprise";
    command: {
        evidence: string;
        operationId: string;
        expectedRevision: number;
        allocations: {
            amount: string;
            allocationId: string;
        }[];
        movementId: string;
        accountId: string;
        reason: string;
        unallocatedAmount: string;
        changeSourceId: string;
        id?: string | undefined;
    };
}>, z.ZodObject<{
    enterpriseId: z.ZodString;
} & {
    kind: z.ZodLiteral<"customer">;
    customerId: z.ZodString;
    command: z.ZodObject<{
        operationId: z.ZodString;
        movementId: z.ZodString;
        allocations: z.ZodArray<z.ZodObject<{
            allocationId: z.ZodString;
            amount: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            amount: string;
            allocationId: string;
        }, {
            amount: string;
            allocationId: string;
        }>, "many">;
        unallocatedAmount: z.ZodString;
        changeSourceId: z.ZodString;
        reason: z.ZodString;
        evidence: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        operationId: string;
        allocations: {
            amount: string;
            allocationId: string;
        }[];
        movementId: string;
        reason: string;
        unallocatedAmount: string;
        changeSourceId: string;
    }, {
        evidence: string;
        operationId: string;
        allocations: {
            amount: string;
            allocationId: string;
        }[];
        movementId: string;
        reason: string;
        unallocatedAmount: string;
        changeSourceId: string;
    }>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string;
    kind: "customer";
    customerId: string;
    command: {
        evidence: string;
        operationId: string;
        allocations: {
            amount: string;
            allocationId: string;
        }[];
        movementId: string;
        reason: string;
        unallocatedAmount: string;
        changeSourceId: string;
    };
}, {
    enterpriseId: string;
    kind: "customer";
    customerId: string;
    command: {
        evidence: string;
        operationId: string;
        allocations: {
            amount: string;
            allocationId: string;
        }[];
        movementId: string;
        reason: string;
        unallocatedAmount: string;
        changeSourceId: string;
    };
}>]>;
export declare const OnboardingCheckInput: z.ZodObject<{
    enterpriseId: z.ZodString;
} & {
    offset: z.ZodDefault<z.ZodNumber>;
    limit: z.ZodDefault<z.ZodNumber>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string;
    offset: number;
    limit: number;
}, {
    enterpriseId: string;
    offset?: number | undefined;
    limit?: number | undefined;
}>;
export declare const SupervisionInput: z.ZodObject<{
    enterpriseId: z.ZodString;
} & {
    offset: z.ZodDefault<z.ZodNumber>;
    limit: z.ZodDefault<z.ZodNumber>;
    query: z.ZodObject<{
        from: z.ZodString;
        until: z.ZodString;
        timeZone: z.ZodString;
    } & {
        cutoff: z.ZodString;
        filter: z.ZodObject<{
            customerId: z.ZodOptional<z.ZodString>;
            routeId: z.ZodOptional<z.ZodString>;
            mode: z.ZodOptional<z.ZodEnum<["road", "rail", "water", "air", "transfer"]>>;
            region: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        }, {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        }>;
        comparison: z.ZodNullable<z.ZodObject<{
            from: z.ZodString;
            until: z.ZodString;
            timeZone: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            from: string;
            timeZone: string;
            until: string;
        }, {
            from: string;
            timeZone: string;
            until: string;
        }>>;
    }, "strict", z.ZodTypeAny, {
        filter: {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        };
        from: string;
        timeZone: string;
        cutoff: string;
        until: string;
        comparison: {
            from: string;
            timeZone: string;
            until: string;
        } | null;
    }, {
        filter: {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        };
        from: string;
        timeZone: string;
        cutoff: string;
        until: string;
        comparison: {
            from: string;
            timeZone: string;
            until: string;
        } | null;
    }>;
    metric: z.ZodEnum<["orders_created", "orders_completed", "orders_in_transit", "orders_waiting", "duration_trend", "region_ranking", "order_map", "orders_trend", "latest_orders", "first_received_weight", "freight_publications", "route_adoptions", "online_deals", "regional_weight", "revenue", "receivables", "gross_margin", "net_profit", "revenue_share", "year_over_year", "taxes", "revenue_trend", "regional_revenue"]>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string;
    offset: number;
    limit: number;
    query: {
        filter: {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        };
        from: string;
        timeZone: string;
        cutoff: string;
        until: string;
        comparison: {
            from: string;
            timeZone: string;
            until: string;
        } | null;
    };
    metric: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue";
}, {
    enterpriseId: string;
    query: {
        filter: {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        };
        from: string;
        timeZone: string;
        cutoff: string;
        until: string;
        comparison: {
            from: string;
            timeZone: string;
            until: string;
        } | null;
    };
    metric: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue";
    offset?: number | undefined;
    limit?: number | undefined;
}>;
export declare const OperationsAnalyzeInput: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
    dataset: z.ZodEnum<["enterprises", "customers", "relationships", "projects", "contracts", "waybills", "cargo", "exceptions", "charges", "movements", "refunds", "invoice_requests", "invoice_books", "payment_orders", "payment_allocations", "support", "integrations", "automation"]>;
    enterpriseId: z.ZodNullable<z.ZodString>;
    recordId: z.ZodDefault<z.ZodNullable<z.ZodString>>;
    enterpriseSearch: z.ZodOptional<z.ZodString>;
    offset: z.ZodDefault<z.ZodNumber>;
    limit: z.ZodDefault<z.ZodNumber>;
} & {
    kind: z.ZodLiteral<"records">;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string | null;
    kind: "records";
    offset: number;
    limit: number;
    recordId: string | null;
    dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
    enterpriseSearch?: string | undefined;
}, {
    enterpriseId: string | null;
    kind: "records";
    dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
    offset?: number | undefined;
    limit?: number | undefined;
    recordId?: string | null | undefined;
    enterpriseSearch?: string | undefined;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"statistics">;
    enterpriseId: z.ZodNullable<z.ZodString>;
    report: z.ZodObject<{
        from: z.ZodString;
        until: z.ZodString;
        timeZone: z.ZodString;
    } & {
        cutoff: z.ZodString;
        filter: z.ZodObject<{
            customerId: z.ZodOptional<z.ZodString>;
            routeId: z.ZodOptional<z.ZodString>;
            mode: z.ZodOptional<z.ZodEnum<["road", "rail", "water", "air", "transfer"]>>;
            region: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        }, {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        }>;
        comparison: z.ZodNullable<z.ZodObject<{
            from: z.ZodString;
            until: z.ZodString;
            timeZone: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            from: string;
            timeZone: string;
            until: string;
        }, {
            from: string;
            timeZone: string;
            until: string;
        }>>;
    }, "strict", z.ZodTypeAny, {
        filter: {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        };
        from: string;
        timeZone: string;
        cutoff: string;
        until: string;
        comparison: {
            from: string;
            timeZone: string;
            until: string;
        } | null;
    }, {
        filter: {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        };
        from: string;
        timeZone: string;
        cutoff: string;
        until: string;
        comparison: {
            from: string;
            timeZone: string;
            until: string;
        } | null;
    }>;
    metric: z.ZodEnum<["orders_created", "orders_completed", "orders_in_transit", "orders_waiting", "duration_trend", "region_ranking", "order_map", "orders_trend", "latest_orders", "first_received_weight", "freight_publications", "route_adoptions", "online_deals", "regional_weight", "revenue", "receivables", "gross_margin", "net_profit", "revenue_share", "year_over_year", "taxes", "revenue_trend", "regional_revenue"]>;
    section: z.ZodDefault<z.ZodEnum<["sources", "groups"]>>;
    offset: z.ZodDefault<z.ZodNumber>;
    limit: z.ZodDefault<z.ZodNumber>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string | null;
    kind: "statistics";
    offset: number;
    limit: number;
    report: {
        filter: {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        };
        from: string;
        timeZone: string;
        cutoff: string;
        until: string;
        comparison: {
            from: string;
            timeZone: string;
            until: string;
        } | null;
    };
    metric: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue";
    section: "sources" | "groups";
}, {
    enterpriseId: string | null;
    kind: "statistics";
    report: {
        filter: {
            mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
            region?: string | undefined;
            customerId?: string | undefined;
            routeId?: string | undefined;
        };
        from: string;
        timeZone: string;
        cutoff: string;
        until: string;
        comparison: {
            from: string;
            timeZone: string;
            until: string;
        } | null;
    };
    metric: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue";
    offset?: number | undefined;
    limit?: number | undefined;
    section?: "sources" | "groups" | undefined;
}>]>;
export declare const InvoiceSubmitInput: z.ZodObject<Omit<{
    operationId: z.ZodString;
    enterpriseId: z.ZodString;
    customerId: z.ZodNullable<z.ZodString>;
    requestId: z.ZodString;
    expectedRevision: z.ZodNumber;
    draftHash: z.ZodString;
    evidence: z.ZodString;
}, "draftHash">, "strict", z.ZodTypeAny, {
    evidence: string;
    enterpriseId: string;
    operationId: string;
    expectedRevision: number;
    requestId: string;
    customerId: string | null;
}, {
    evidence: string;
    enterpriseId: string;
    operationId: string;
    expectedRevision: number;
    requestId: string;
    customerId: string | null;
}>;
export declare const RefundSubmitInput: z.ZodObject<{
    operationId: z.ZodString;
    enterpriseId: z.ZodString;
    customerId: z.ZodNullable<z.ZodString>;
    refundId: z.ZodString;
    expectedRevision: z.ZodNumber;
    evidence: z.ZodString;
}, "strict", z.ZodTypeAny, {
    evidence: string;
    enterpriseId: string;
    operationId: string;
    expectedRevision: number;
    customerId: string | null;
    refundId: string;
}, {
    evidence: string;
    enterpriseId: string;
    operationId: string;
    expectedRevision: number;
    customerId: string | null;
    refundId: string;
}>;
export declare const SupervisionRequestInput: z.ZodObject<{
    operationId: z.ZodString;
    reference: z.ZodObject<{
        enterpriseId: z.ZodString;
        kind: z.ZodEnum<["order", "waybill", "trip", "freight", "capacity", "transfer", "performance", "charge", "revenue", "allocation", "cost", "invoice", "period"]>;
        id: z.ZodString;
        version: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        id: string;
        enterpriseId: string;
        kind: "trip" | "transfer" | "charge" | "waybill" | "order" | "capacity" | "cost" | "invoice" | "revenue" | "allocation" | "period" | "freight" | "performance";
        version: string;
    }, {
        id: string;
        enterpriseId: string;
        kind: "trip" | "transfer" | "charge" | "waybill" | "order" | "capacity" | "cost" | "invoice" | "revenue" | "allocation" | "period" | "freight" | "performance";
        version: string;
    }>;
    question: z.ZodString;
    evidence: z.ZodString;
} & {
    kind: z.ZodLiteral<"request">;
    enterpriseId: z.ZodString;
    dueAt: z.ZodString;
}, "strict", z.ZodTypeAny, {
    evidence: string;
    enterpriseId: string;
    operationId: string;
    kind: "request";
    dueAt: string;
    reference: {
        id: string;
        enterpriseId: string;
        kind: "trip" | "transfer" | "charge" | "waybill" | "order" | "capacity" | "cost" | "invoice" | "revenue" | "allocation" | "period" | "freight" | "performance";
        version: string;
    };
    question: string;
}, {
    evidence: string;
    enterpriseId: string;
    operationId: string;
    kind: "request";
    dueAt: string;
    reference: {
        id: string;
        enterpriseId: string;
        kind: "trip" | "transfer" | "charge" | "waybill" | "order" | "capacity" | "cost" | "invoice" | "revenue" | "allocation" | "period" | "freight" | "performance";
        version: string;
    };
    question: string;
}>;
export declare const SupervisionReviewInput: z.ZodObject<{
    operationId: z.ZodString;
    expectedRevision: z.ZodNumber;
    decision: z.ZodEnum<["supplement", "close"]>;
    text: z.ZodString;
    evidence: z.ZodString;
} & {
    kind: z.ZodLiteral<"review">;
    enterpriseId: z.ZodString;
    caseId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    evidence: string;
    enterpriseId: string;
    operationId: string;
    expectedRevision: number;
    kind: "review";
    decision: "close" | "supplement";
    text: string;
    caseId: string;
}, {
    evidence: string;
    enterpriseId: string;
    operationId: string;
    expectedRevision: number;
    kind: "review";
    decision: "close" | "supplement";
    text: string;
    caseId: string;
}>;
export declare const OperationsCaseDraftInput: z.ZodObject<{
    category: z.ZodEnum<["data_quality", "organization", "cooperation", "complaint"]>;
    title: z.ZodString;
    description: z.ZodString;
    evidence: z.ZodString;
    requirement: z.ZodString;
    sources: z.ZodArray<z.ZodObject<{
        enterpriseId: z.ZodString;
        dataset: z.ZodEnum<["enterprises", "customers", "relationships", "projects", "contracts", "waybills", "cargo", "exceptions", "charges", "movements", "refunds", "invoice_requests", "invoice_books", "payment_orders", "payment_allocations", "support", "integrations", "automation"]>;
        id: z.ZodString;
        revision: z.ZodNullable<z.ZodNumber>;
        sourceVersion: z.ZodNullable<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        id: string;
        revision: number | null;
        enterpriseId: string;
        sourceVersion: string | null;
        dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
    }, {
        id: string;
        revision: number | null;
        enterpriseId: string;
        sourceVersion: string | null;
        dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
    }>, "many">;
    responsibleEnterpriseId: z.ZodString;
    assigneeUserId: z.ZodString;
    dueAt: z.ZodString;
} & {
    operationId: z.ZodString;
    id: z.ZodOptional<z.ZodString>;
    expectedRevision: z.ZodNumber;
}, "strict", z.ZodTypeAny, {
    evidence: string;
    category: "organization" | "cooperation" | "complaint" | "data_quality";
    operationId: string;
    expectedRevision: number;
    title: string;
    dueAt: string;
    description: string;
    sources: {
        id: string;
        revision: number | null;
        enterpriseId: string;
        sourceVersion: string | null;
        dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
    }[];
    responsibleEnterpriseId: string;
    requirement: string;
    assigneeUserId: string;
    id?: string | undefined;
}, {
    evidence: string;
    category: "organization" | "cooperation" | "complaint" | "data_quality";
    operationId: string;
    expectedRevision: number;
    title: string;
    dueAt: string;
    description: string;
    sources: {
        id: string;
        revision: number | null;
        enterpriseId: string;
        sourceVersion: string | null;
        dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
    }[];
    responsibleEnterpriseId: string;
    requirement: string;
    assigneeUserId: string;
    id?: string | undefined;
}>;
export declare const OperationsCaseSubmitInput: z.ZodObject<{
    operationId: z.ZodString;
    enterpriseId: z.ZodString;
    draftId: z.ZodString;
    expectedRevision: z.ZodNumber;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string;
    operationId: string;
    expectedRevision: number;
    draftId: string;
}, {
    enterpriseId: string;
    operationId: string;
    expectedRevision: number;
    draftId: string;
}>;
export declare const FinanceSourceReference: z.ZodObject<{
    kind: z.ZodEnum<["enterprise", "order", "service", "support", "report", "notice", "content"]>;
    id: z.ZodString;
    revision: z.ZodNumber;
}, "strict", z.ZodTypeAny, {
    id: string;
    revision: number;
    kind: "enterprise" | "service" | "order" | "report" | "content" | "support" | "notice";
}, {
    id: string;
    revision: number;
    kind: "enterprise" | "service" | "order" | "report" | "content" | "support" | "notice";
}>;
/** 分类、受众、来源许可与有效期只取获权原内容版本；工具仅编辑文案，不用模型补齐发布依据。 */
export declare const ContentDraftInput: z.ZodDiscriminatedUnion<"category", [z.ZodObject<{
    operationId: z.ZodString;
    source: z.ZodObject<{
        id: z.ZodString;
        revision: z.ZodNumber;
    } & {
        kind: z.ZodLiteral<"content">;
    }, "strict", z.ZodTypeAny, {
        id: string;
        revision: number;
        kind: "content";
    }, {
        id: string;
        revision: number;
        kind: "content";
    }>;
    mode: z.ZodEnum<["new", "revise"]>;
    title: z.ZodString;
    summary: z.ZodString;
    text: z.ZodString;
    evidence: z.ZodString;
} & {
    category: z.ZodLiteral<"news">;
}, "strict", z.ZodTypeAny, {
    evidence: string;
    category: "news";
    operationId: string;
    mode: "revise" | "new";
    title: string;
    source: {
        id: string;
        revision: number;
        kind: "content";
    };
    summary: string;
    text: string;
}, {
    evidence: string;
    category: "news";
    operationId: string;
    mode: "revise" | "new";
    title: string;
    source: {
        id: string;
        revision: number;
        kind: "content";
    };
    summary: string;
    text: string;
}>, z.ZodObject<{
    operationId: z.ZodString;
    source: z.ZodObject<{
        id: z.ZodString;
        revision: z.ZodNumber;
    } & {
        kind: z.ZodLiteral<"content">;
    }, "strict", z.ZodTypeAny, {
        id: string;
        revision: number;
        kind: "content";
    }, {
        id: string;
        revision: number;
        kind: "content";
    }>;
    mode: z.ZodEnum<["new", "revise"]>;
    title: z.ZodString;
    summary: z.ZodString;
    text: z.ZodString;
    evidence: z.ZodString;
} & {
    category: z.ZodLiteral<"notice">;
}, "strict", z.ZodTypeAny, {
    evidence: string;
    category: "notice";
    operationId: string;
    mode: "revise" | "new";
    title: string;
    source: {
        id: string;
        revision: number;
        kind: "content";
    };
    summary: string;
    text: string;
}, {
    evidence: string;
    category: "notice";
    operationId: string;
    mode: "revise" | "new";
    title: string;
    source: {
        id: string;
        revision: number;
        kind: "content";
    };
    summary: string;
    text: string;
}>, z.ZodObject<{
    category: z.ZodLiteral<"support_reply">;
    operationId: z.ZodString;
    enterpriseId: z.ZodNullable<z.ZodString>;
    source: z.ZodObject<{
        id: z.ZodString;
        revision: z.ZodNumber;
    } & {
        kind: z.ZodLiteral<"support">;
    }, "strict", z.ZodTypeAny, {
        id: string;
        revision: number;
        kind: "support";
    }, {
        id: string;
        revision: number;
        kind: "support";
    }>;
    text: z.ZodString;
    evidence: z.ZodString;
    visibility: z.ZodEnum<["shared", "internal"]>;
}, "strict", z.ZodTypeAny, {
    evidence: string;
    category: "support_reply";
    enterpriseId: string | null;
    operationId: string;
    visibility: "internal" | "shared";
    source: {
        id: string;
        revision: number;
        kind: "support";
    };
    text: string;
}, {
    evidence: string;
    category: "support_reply";
    enterpriseId: string | null;
    operationId: string;
    visibility: "internal" | "shared";
    source: {
        id: string;
        revision: number;
        kind: "support";
    };
    text: string;
}>]>;
/** 原业务通知不允许模型以手写公告替换业务来源；公共来源沿原合同允许 enterpriseId=null。 */
export declare const NotificationDraftInput: z.ZodObject<{
    enterpriseId: z.ZodNullable<z.ZodString>;
    operationId: z.ZodString;
    expectedRevision: z.ZodNumber;
    channel: z.ZodEnum<["in_app", "email", "sms", "push"]>;
    correction: z.ZodNullable<z.ZodString>;
    templateId: z.ZodEnum<["multimodal.business-update", "multimodal.news", "multimodal.notice", "multimodal.report-ready"]>;
    draftId: z.ZodOptional<z.ZodString>;
    recipients: z.ZodOptional<z.ZodArray<z.ZodObject<{
        userId: z.ZodString;
        audience: z.ZodEnum<["operator", "client"]>;
    }, "strict", z.ZodTypeAny, {
        userId: string;
        audience: "client" | "operator";
    }, {
        userId: string;
        audience: "client" | "operator";
    }>, "many">>;
    recipientIds: z.ZodArray<z.ZodString, "many">;
    intent: z.ZodString;
} & {
    source: z.ZodObject<{
        kind: z.ZodEnum<["enterprise", "order", "service", "support", "report", "notice", "content"]>;
        id: z.ZodString;
        revision: z.ZodNumber;
    }, "strict", z.ZodTypeAny, {
        id: string;
        revision: number;
        kind: "enterprise" | "service" | "order" | "report" | "content" | "support" | "notice";
    }, {
        id: string;
        revision: number;
        kind: "enterprise" | "service" | "order" | "report" | "content" | "support" | "notice";
    }>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string | null;
    operationId: string;
    expectedRevision: number;
    source: {
        id: string;
        revision: number;
        kind: "enterprise" | "service" | "order" | "report" | "content" | "support" | "notice";
    };
    channel: "push" | "email" | "in_app" | "sms";
    correction: string | null;
    templateId: "multimodal.business-update" | "multimodal.news" | "multimodal.notice" | "multimodal.report-ready";
    recipientIds: string[];
    intent: string;
    draftId?: string | undefined;
    recipients?: {
        userId: string;
        audience: "client" | "operator";
    }[] | undefined;
}, {
    enterpriseId: string | null;
    operationId: string;
    expectedRevision: number;
    source: {
        id: string;
        revision: number;
        kind: "enterprise" | "service" | "order" | "report" | "content" | "support" | "notice";
    };
    channel: "push" | "email" | "in_app" | "sms";
    correction: string | null;
    templateId: "multimodal.business-update" | "multimodal.news" | "multimodal.notice" | "multimodal.report-ready";
    recipientIds: string[];
    intent: string;
    draftId?: string | undefined;
    recipients?: {
        userId: string;
        audience: "client" | "operator";
    }[] | undefined;
}>;
export declare const NotificationSendInput: z.ZodObject<{
    operationId: z.ZodString;
    expectedRevision: z.ZodNumber;
    previewHash: z.ZodString;
} & {
    draftId: z.ZodString;
    enterpriseId: z.ZodNullable<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    enterpriseId: string | null;
    operationId: string;
    expectedRevision: number;
    previewHash: string;
    draftId: string;
}, {
    enterpriseId: string | null;
    operationId: string;
    expectedRevision: number;
    previewHash: string;
    draftId: string;
}>;
export declare const FinanceDraftReference: z.ZodObject<{
    operationId: z.ZodString;
    recordId: z.ZodString;
    revision: z.ZodNumber;
    state: z.ZodLiteral<"draft">;
    sourceVersion: z.ZodString;
    receiptReference: z.ZodString;
}, "strict", z.ZodTypeAny, {
    state: "draft";
    revision: number;
    operationId: string;
    sourceVersion: string;
    recordId: string;
    receiptReference: string;
}, {
    state: "draft";
    revision: number;
    operationId: string;
    sourceVersion: string;
    recordId: string;
    receiptReference: string;
}>;
export declare const FinanceNotificationDraft: z.ZodObject<{
    operationId: z.ZodString;
    recordId: z.ZodString;
    revision: z.ZodNumber;
    state: z.ZodLiteral<"draft">;
    sourceVersion: z.ZodString;
    receiptReference: z.ZodString;
} & {
    preview: z.ZodObject<{
        lifecycle: z.ZodEnum<["draft", "pending_review", "returned", "reviewed"]>;
        preview: z.ZodObject<{
            enterpriseId: z.ZodNullable<z.ZodString>;
            draftId: z.ZodString;
            revision: z.ZodNumber;
            recipientIds: z.ZodArray<z.ZodString, "many">;
            templateId: z.ZodString;
            templateRevision: z.ZodNumber;
            channel: z.ZodEnum<["in_app", "email", "sms", "push"]>;
            title: z.ZodString;
            text: z.ZodString;
            sourceVersion: z.ZodString;
            channelStatus: z.ZodEnum<["available", "not_connected"]>;
            state: z.ZodLiteral<"reviewed">;
        }, "strict", z.ZodTypeAny, {
            state: "reviewed";
            revision: number;
            enterpriseId: string | null;
            title: string;
            channelStatus: "not_connected" | "available";
            sourceVersion: string;
            channel: "push" | "email" | "in_app" | "sms";
            text: string;
            templateId: string;
            draftId: string;
            recipientIds: string[];
            templateRevision: number;
        }, {
            state: "reviewed";
            revision: number;
            enterpriseId: string | null;
            title: string;
            channelStatus: "not_connected" | "available";
            sourceVersion: string;
            channel: "push" | "email" | "in_app" | "sms";
            text: string;
            templateId: string;
            draftId: string;
            recipientIds: string[];
            templateRevision: number;
        }>;
        previewHash: z.ZodString;
        recipients: z.ZodArray<z.ZodObject<{
            userId: z.ZodString;
            audience: z.ZodEnum<["operator", "client"]>;
        }, "strict", z.ZodTypeAny, {
            userId: string;
            audience: "client" | "operator";
        }, {
            userId: string;
            audience: "client" | "operator";
        }>, "many">;
        excludedRecipients: z.ZodDefault<z.ZodArray<z.ZodObject<{
            userId: z.ZodString;
            reason: z.ZodEnum<["not_authorized", "projection_mismatch", "not_subscribed", "channel_disabled", "category_not_subscribed"]>;
        }, "strict", z.ZodTypeAny, {
            userId: string;
            reason: "not_authorized" | "projection_mismatch" | "not_subscribed" | "channel_disabled" | "category_not_subscribed";
        }, {
            userId: string;
            reason: "not_authorized" | "projection_mismatch" | "not_subscribed" | "channel_disabled" | "category_not_subscribed";
        }>, "many">>;
        topic: z.ZodEnum<["quotation", "orders", "departure", "arrival", "handover", "delay", "delivery", "payment_due", "invoice", "support", "news"]>;
        category: z.ZodString;
        importance: z.ZodEnum<["normal", "important"]>;
        validFrom: z.ZodString;
        validUntil: z.ZodNullable<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        category: string;
        validFrom: string;
        validUntil: string | null;
        preview: {
            state: "reviewed";
            revision: number;
            enterpriseId: string | null;
            title: string;
            channelStatus: "not_connected" | "available";
            sourceVersion: string;
            channel: "push" | "email" | "in_app" | "sms";
            text: string;
            templateId: string;
            draftId: string;
            recipientIds: string[];
            templateRevision: number;
        };
        previewHash: string;
        lifecycle: "draft" | "returned" | "reviewed" | "pending_review";
        topic: "delivery" | "handover" | "invoice" | "support" | "orders" | "arrival" | "delay" | "quotation" | "departure" | "payment_due" | "news";
        importance: "normal" | "important";
        recipients: {
            userId: string;
            audience: "client" | "operator";
        }[];
        excludedRecipients: {
            userId: string;
            reason: "not_authorized" | "projection_mismatch" | "not_subscribed" | "channel_disabled" | "category_not_subscribed";
        }[];
    }, {
        category: string;
        validFrom: string;
        validUntil: string | null;
        preview: {
            state: "reviewed";
            revision: number;
            enterpriseId: string | null;
            title: string;
            channelStatus: "not_connected" | "available";
            sourceVersion: string;
            channel: "push" | "email" | "in_app" | "sms";
            text: string;
            templateId: string;
            draftId: string;
            recipientIds: string[];
            templateRevision: number;
        };
        previewHash: string;
        lifecycle: "draft" | "returned" | "reviewed" | "pending_review";
        topic: "delivery" | "handover" | "invoice" | "support" | "orders" | "arrival" | "delay" | "quotation" | "departure" | "payment_due" | "news";
        importance: "normal" | "important";
        recipients: {
            userId: string;
            audience: "client" | "operator";
        }[];
        excludedRecipients?: {
            userId: string;
            reason: "not_authorized" | "projection_mismatch" | "not_subscribed" | "channel_disabled" | "category_not_subscribed";
        }[] | undefined;
    }>;
}, "strict", z.ZodTypeAny, {
    state: "draft";
    revision: number;
    operationId: string;
    sourceVersion: string;
    preview: {
        category: string;
        validFrom: string;
        validUntil: string | null;
        preview: {
            state: "reviewed";
            revision: number;
            enterpriseId: string | null;
            title: string;
            channelStatus: "not_connected" | "available";
            sourceVersion: string;
            channel: "push" | "email" | "in_app" | "sms";
            text: string;
            templateId: string;
            draftId: string;
            recipientIds: string[];
            templateRevision: number;
        };
        previewHash: string;
        lifecycle: "draft" | "returned" | "reviewed" | "pending_review";
        topic: "delivery" | "handover" | "invoice" | "support" | "orders" | "arrival" | "delay" | "quotation" | "departure" | "payment_due" | "news";
        importance: "normal" | "important";
        recipients: {
            userId: string;
            audience: "client" | "operator";
        }[];
        excludedRecipients: {
            userId: string;
            reason: "not_authorized" | "projection_mismatch" | "not_subscribed" | "channel_disabled" | "category_not_subscribed";
        }[];
    };
    recordId: string;
    receiptReference: string;
}, {
    state: "draft";
    revision: number;
    operationId: string;
    sourceVersion: string;
    preview: {
        category: string;
        validFrom: string;
        validUntil: string | null;
        preview: {
            state: "reviewed";
            revision: number;
            enterpriseId: string | null;
            title: string;
            channelStatus: "not_connected" | "available";
            sourceVersion: string;
            channel: "push" | "email" | "in_app" | "sms";
            text: string;
            templateId: string;
            draftId: string;
            recipientIds: string[];
            templateRevision: number;
        };
        previewHash: string;
        lifecycle: "draft" | "returned" | "reviewed" | "pending_review";
        topic: "delivery" | "handover" | "invoice" | "support" | "orders" | "arrival" | "delay" | "quotation" | "departure" | "payment_due" | "news";
        importance: "normal" | "important";
        recipients: {
            userId: string;
            audience: "client" | "operator";
        }[];
        excludedRecipients?: {
            userId: string;
            reason: "not_authorized" | "projection_mismatch" | "not_subscribed" | "channel_disabled" | "category_not_subscribed";
        }[] | undefined;
    };
    recordId: string;
    receiptReference: string;
}>;
export declare const ReconciliationProposal: z.ZodObject<{
    operationId: z.ZodString;
    recordId: z.ZodString;
    revision: z.ZodNumber;
    state: z.ZodLiteral<"draft">;
    movementId: z.ZodString;
    movementRevision: z.ZodNumber;
    movementState: z.ZodEnum<["pending", "unknown", "confirmed", "rejected"]>;
    currency: z.ZodLiteral<"CNY">;
    availableAmount: z.ZodNullable<z.ZodString>;
    candidates: z.ZodArray<z.ZodObject<{
        chargeId: z.ZodString;
        chargeRevision: z.ZodNumber;
        business: z.ZodObject<{
            kind: z.ZodEnum<["transport", "service"]>;
            id: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            id: string;
            kind: "transport" | "service";
        }, {
            id: string;
            kind: "transport" | "service";
        }>;
        outstandingAmount: z.ZodString;
        proposedAmount: z.ZodString;
        statementAmount: z.ZodNullable<z.ZodString>;
        reason: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        chargeId: string;
        chargeRevision: number;
        business: {
            id: string;
            kind: "transport" | "service";
        };
        reason: string;
        outstandingAmount: string;
        proposedAmount: string;
        statementAmount: string | null;
    }, {
        chargeId: string;
        chargeRevision: number;
        business: {
            id: string;
            kind: "transport" | "service";
        };
        reason: string;
        outstandingAmount: string;
        proposedAmount: string;
        statementAmount: string | null;
    }>, "many">;
    unmatchedAmount: z.ZodNullable<z.ZodString>;
    sourceFingerprint: z.ZodString;
    sourceUpdatedAt: z.ZodString;
    receiptReference: z.ZodString;
    persisted: z.ZodLiteral<true>;
    humanAction: z.ZodLiteral<"核对到账及费用依据后到原财务页面办理">;
}, "strict", z.ZodTypeAny, {
    state: "draft";
    revision: number;
    operationId: string;
    currency: "CNY";
    movementState: "rejected" | "unknown" | "confirmed" | "pending";
    movementId: string;
    sourceFingerprint: string;
    sourceUpdatedAt: string;
    movementRevision: number;
    availableAmount: string | null;
    unmatchedAmount: string | null;
    candidates: {
        chargeId: string;
        chargeRevision: number;
        business: {
            id: string;
            kind: "transport" | "service";
        };
        reason: string;
        outstandingAmount: string;
        proposedAmount: string;
        statementAmount: string | null;
    }[];
    humanAction: "核对到账及费用依据后到原财务页面办理";
    recordId: string;
    receiptReference: string;
    persisted: true;
}, {
    state: "draft";
    revision: number;
    operationId: string;
    currency: "CNY";
    movementState: "rejected" | "unknown" | "confirmed" | "pending";
    movementId: string;
    sourceFingerprint: string;
    sourceUpdatedAt: string;
    movementRevision: number;
    availableAmount: string | null;
    unmatchedAmount: string | null;
    candidates: {
        chargeId: string;
        chargeRevision: number;
        business: {
            id: string;
            kind: "transport" | "service";
        };
        reason: string;
        outstandingAmount: string;
        proposedAmount: string;
        statementAmount: string | null;
    }[];
    humanAction: "核对到账及费用依据后到原财务页面办理";
    recordId: string;
    receiptReference: string;
    persisted: true;
}>;
export declare const FINANCE_SUPERVISION_TOOLS: readonly [{
    readonly task: "MM-T15";
    readonly code: "multimodal.finance.explain";
    readonly version: "1";
    readonly risk: "R0";
    readonly input: z.ZodObject<{
        enterpriseId: z.ZodString;
    } & {
        section: z.ZodDefault<z.ZodEnum<["summary", "adjustments", "revenues", "allocations", "lines", "metrics", "metric_rows", "charges", "statements", "movements", "refunds", "issues", "quantities", "documents", "exceptions", "invoice_obligations"]>>;
        metric: z.ZodDefault<z.ZodNullable<z.ZodEnum<["orders_created", "orders_completed", "orders_in_transit", "orders_waiting", "duration_trend", "region_ranking", "order_map", "orders_trend", "latest_orders", "first_received_weight", "freight_publications", "route_adoptions", "online_deals", "regional_weight", "revenue", "receivables", "gross_margin", "net_profit", "revenue_share", "year_over_year", "taxes", "revenue_trend", "regional_revenue"]>>>;
        offset: z.ZodDefault<z.ZodNumber>;
        limit: z.ZodDefault<z.ZodNumber>;
        target: z.ZodEnum<["charge", "statement", "movement", "refund", "business", "report", "customer_business"]>;
        recordId: z.ZodNullable<z.ZodString>;
        customerId: z.ZodNullable<z.ZodString>;
        business: z.ZodNullable<z.ZodObject<{
            kind: z.ZodEnum<["transport", "service"]>;
            id: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            id: string;
            kind: "transport" | "service";
        }, {
            id: string;
            kind: "transport" | "service";
        }>>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string;
        offset: number;
        limit: number;
        customerId: string | null;
        business: {
            id: string;
            kind: "transport" | "service";
        } | null;
        target: "charge" | "business" | "movement" | "statement" | "refund" | "report" | "customer_business";
        recordId: string | null;
        metric: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue" | null;
        section: "issues" | "lines" | "allocations" | "adjustments" | "documents" | "charges" | "quantities" | "summary" | "exceptions" | "movements" | "revenues" | "refunds" | "metrics" | "statements" | "metric_rows" | "invoice_obligations";
    }, {
        enterpriseId: string;
        customerId: string | null;
        business: {
            id: string;
            kind: "transport" | "service";
        } | null;
        target: "charge" | "business" | "movement" | "statement" | "refund" | "report" | "customer_business";
        recordId: string | null;
        offset?: number | undefined;
        limit?: number | undefined;
        metric?: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue" | null | undefined;
        section?: "issues" | "lines" | "allocations" | "adjustments" | "documents" | "charges" | "quantities" | "summary" | "exceptions" | "movements" | "revenues" | "refunds" | "metrics" | "statements" | "metric_rows" | "invoice_obligations" | undefined;
    }>;
    readonly sideEffect: "none";
    readonly manualPage: "settlements-enterprise";
}, {
    readonly task: "MM-T16";
    readonly code: "multimodal.reconciliation.propose";
    readonly version: "1";
    readonly risk: "R1";
    readonly input: z.ZodObject<{
        enterpriseId: z.ZodString;
    } & {
        movementId: z.ZodString;
        chargeIds: z.ZodArray<z.ZodString, "many">;
        statementId: z.ZodNullable<z.ZodString>;
        replacesId: z.ZodNullable<z.ZodString>;
        evidence: z.ZodString;
    } & {
        operationId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        enterpriseId: string;
        operationId: string;
        movementId: string;
        statementId: string | null;
        replacesId: string | null;
        chargeIds: string[];
    }, {
        evidence: string;
        enterpriseId: string;
        operationId: string;
        movementId: string;
        statementId: string | null;
        replacesId: string | null;
        chargeIds: string[];
    }>;
    readonly sideEffect: "draft_only";
    readonly manualPage: "settlement-form";
}, {
    readonly task: "MM-T17";
    readonly code: "multimodal.invoice.check";
    readonly version: "1";
    readonly risk: "R0";
    readonly input: z.ZodObject<{
        enterpriseId: z.ZodString;
    } & {
        section: z.ZodDefault<z.ZodEnum<["summary", "lines", "matches", "allocations", "events", "corrections", "observations", "differences", "transcriptions"]>>;
        matchId: z.ZodDefault<z.ZodNullable<z.ZodString>>;
        offset: z.ZodDefault<z.ZodNumber>;
        limit: z.ZodDefault<z.ZodNumber>;
        target: z.ZodEnum<["quota", "red_quota", "request", "book", "customer_book", "customer_request"]>;
        recordId: z.ZodString;
        customerId: z.ZodNullable<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string;
        offset: number;
        limit: number;
        customerId: string | null;
        matchId: string | null;
        target: "book" | "request" | "quota" | "red_quota" | "customer_book" | "customer_request";
        recordId: string;
        section: "lines" | "allocations" | "observations" | "summary" | "differences" | "events" | "matches" | "corrections" | "transcriptions";
    }, {
        enterpriseId: string;
        customerId: string | null;
        target: "book" | "request" | "quota" | "red_quota" | "customer_book" | "customer_request";
        recordId: string;
        offset?: number | undefined;
        limit?: number | undefined;
        matchId?: string | null | undefined;
        section?: "lines" | "allocations" | "observations" | "summary" | "differences" | "events" | "matches" | "corrections" | "transcriptions" | undefined;
    }>;
    readonly sideEffect: "none";
    readonly manualPage: "invoices-enterprise";
}, {
    readonly task: "MM-T18";
    readonly code: "multimodal.invoice.request.draft.save";
    readonly version: "1";
    readonly risk: "R1";
    readonly input: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        enterpriseId: z.ZodString;
    } & {
        kind: z.ZodLiteral<"business">;
        command: z.ZodObject<{
            operationId: z.ZodString;
            id: z.ZodOptional<z.ZodString>;
            expectedRevision: z.ZodNumber;
            colour: z.ZodEnum<["blue", "red"]>;
            lines: z.ZodArray<z.ZodObject<{
                chargeId: z.ZodString;
                amounts: z.ZodObject<{
                    net: z.ZodString;
                    tax: z.ZodString;
                    gross: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    tax: string;
                    net: string;
                    gross: string;
                }, {
                    tax: string;
                    net: string;
                    gross: string;
                }>;
                originalAllocationId: z.ZodNullable<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                originalAllocationId: string | null;
            }, {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                originalAllocationId: string | null;
            }>, "many">;
            evidence: z.ZodString;
            reissue: z.ZodOptional<z.ZodObject<{
                redBookId: z.ZodString;
                fact: z.ZodObject<{
                    kind: z.ZodEnum<["match", "correction"]>;
                    id: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    id: string;
                    kind: "correction" | "match";
                }, {
                    id: string;
                    kind: "correction" | "match";
                }>;
            }, "strict", z.ZodTypeAny, {
                fact: {
                    id: string;
                    kind: "correction" | "match";
                };
                redBookId: string;
            }, {
                fact: {
                    id: string;
                    kind: "correction" | "match";
                };
                redBookId: string;
            }>>;
        }, "strict", z.ZodTypeAny, {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                originalAllocationId: string | null;
            }[];
            colour: "blue" | "red";
            id?: string | undefined;
            reissue?: {
                fact: {
                    id: string;
                    kind: "correction" | "match";
                };
                redBookId: string;
            } | undefined;
        }, {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                originalAllocationId: string | null;
            }[];
            colour: "blue" | "red";
            id?: string | undefined;
            reissue?: {
                fact: {
                    id: string;
                    kind: "correction" | "match";
                };
                redBookId: string;
            } | undefined;
        }>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string;
        kind: "business";
        command: {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                originalAllocationId: string | null;
            }[];
            colour: "blue" | "red";
            id?: string | undefined;
            reissue?: {
                fact: {
                    id: string;
                    kind: "correction" | "match";
                };
                redBookId: string;
            } | undefined;
        };
    }, {
        enterpriseId: string;
        kind: "business";
        command: {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                originalAllocationId: string | null;
            }[];
            colour: "blue" | "red";
            id?: string | undefined;
            reissue?: {
                fact: {
                    id: string;
                    kind: "correction" | "match";
                };
                redBookId: string;
            } | undefined;
        };
    }>, z.ZodObject<{
        enterpriseId: z.ZodString;
    } & {
        kind: z.ZodLiteral<"correction">;
        command: z.ZodObject<{
            operationId: z.ZodString;
            id: z.ZodOptional<z.ZodString>;
            expectedRevision: z.ZodNumber;
            bookId: z.ZodString;
            lines: z.ZodArray<z.ZodObject<{
                chargeId: z.ZodString;
                documentLineId: z.ZodString;
                amounts: z.ZodObject<{
                    net: z.ZodString;
                    tax: z.ZodString;
                    gross: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    tax: string;
                    net: string;
                    gross: string;
                }, {
                    tax: string;
                    net: string;
                    gross: string;
                }>;
            }, "strict", z.ZodTypeAny, {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                documentLineId: string;
            }, {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                documentLineId: string;
            }>, "many">;
            evidence: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                documentLineId: string;
            }[];
            bookId: string;
            id?: string | undefined;
        }, {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                documentLineId: string;
            }[];
            bookId: string;
            id?: string | undefined;
        }>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string;
        kind: "correction";
        command: {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                documentLineId: string;
            }[];
            bookId: string;
            id?: string | undefined;
        };
    }, {
        enterpriseId: string;
        kind: "correction";
        command: {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                documentLineId: string;
            }[];
            bookId: string;
            id?: string | undefined;
        };
    }>, z.ZodObject<{
        enterpriseId: z.ZodString;
    } & {
        kind: z.ZodLiteral<"customer">;
        customerId: z.ZodString;
        command: z.ZodObject<{
            operationId: z.ZodString;
            lines: z.ZodArray<z.ZodObject<{
                chargeId: z.ZodString;
                amounts: z.ZodObject<{
                    net: z.ZodString;
                    tax: z.ZodString;
                    gross: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    tax: string;
                    net: string;
                    gross: string;
                }, {
                    tax: string;
                    net: string;
                    gross: string;
                }>;
                selectionFingerprint: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                selectionFingerprint?: string | undefined;
            }, {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                selectionFingerprint?: string | undefined;
            }>, "many">;
            evidence: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            evidence: string;
            operationId: string;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                selectionFingerprint?: string | undefined;
            }[];
        }, {
            evidence: string;
            operationId: string;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                selectionFingerprint?: string | undefined;
            }[];
        }>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string;
        kind: "customer";
        customerId: string;
        command: {
            evidence: string;
            operationId: string;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                selectionFingerprint?: string | undefined;
            }[];
        };
    }, {
        enterpriseId: string;
        kind: "customer";
        customerId: string;
        command: {
            evidence: string;
            operationId: string;
            lines: {
                amounts: {
                    tax: string;
                    net: string;
                    gross: string;
                };
                chargeId: string;
                selectionFingerprint?: string | undefined;
            }[];
        };
    }>]>;
    readonly sideEffect: "draft_only";
    readonly manualPage: "invoice-form";
}, {
    readonly task: "MM-T19";
    readonly code: "multimodal.refund.request.draft.save";
    readonly version: "1";
    readonly risk: "R1";
    readonly input: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        enterpriseId: z.ZodString;
    } & {
        kind: z.ZodLiteral<"enterprise">;
        command: z.ZodObject<{
            movementId: z.ZodString;
            accountId: z.ZodString;
            allocations: z.ZodArray<z.ZodObject<{
                allocationId: z.ZodString;
                amount: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                amount: string;
                allocationId: string;
            }, {
                amount: string;
                allocationId: string;
            }>, "many">;
            unallocatedAmount: z.ZodString;
            reason: z.ZodString;
            changeSourceId: z.ZodString;
            evidence: z.ZodString;
        } & {
            operationId: z.ZodString;
            id: z.ZodOptional<z.ZodString>;
            expectedRevision: z.ZodNumber;
        }, "strict", z.ZodTypeAny, {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            allocations: {
                amount: string;
                allocationId: string;
            }[];
            movementId: string;
            accountId: string;
            reason: string;
            unallocatedAmount: string;
            changeSourceId: string;
            id?: string | undefined;
        }, {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            allocations: {
                amount: string;
                allocationId: string;
            }[];
            movementId: string;
            accountId: string;
            reason: string;
            unallocatedAmount: string;
            changeSourceId: string;
            id?: string | undefined;
        }>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string;
        kind: "enterprise";
        command: {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            allocations: {
                amount: string;
                allocationId: string;
            }[];
            movementId: string;
            accountId: string;
            reason: string;
            unallocatedAmount: string;
            changeSourceId: string;
            id?: string | undefined;
        };
    }, {
        enterpriseId: string;
        kind: "enterprise";
        command: {
            evidence: string;
            operationId: string;
            expectedRevision: number;
            allocations: {
                amount: string;
                allocationId: string;
            }[];
            movementId: string;
            accountId: string;
            reason: string;
            unallocatedAmount: string;
            changeSourceId: string;
            id?: string | undefined;
        };
    }>, z.ZodObject<{
        enterpriseId: z.ZodString;
    } & {
        kind: z.ZodLiteral<"customer">;
        customerId: z.ZodString;
        command: z.ZodObject<{
            operationId: z.ZodString;
            movementId: z.ZodString;
            allocations: z.ZodArray<z.ZodObject<{
                allocationId: z.ZodString;
                amount: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                amount: string;
                allocationId: string;
            }, {
                amount: string;
                allocationId: string;
            }>, "many">;
            unallocatedAmount: z.ZodString;
            changeSourceId: z.ZodString;
            reason: z.ZodString;
            evidence: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            evidence: string;
            operationId: string;
            allocations: {
                amount: string;
                allocationId: string;
            }[];
            movementId: string;
            reason: string;
            unallocatedAmount: string;
            changeSourceId: string;
        }, {
            evidence: string;
            operationId: string;
            allocations: {
                amount: string;
                allocationId: string;
            }[];
            movementId: string;
            reason: string;
            unallocatedAmount: string;
            changeSourceId: string;
        }>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string;
        kind: "customer";
        customerId: string;
        command: {
            evidence: string;
            operationId: string;
            allocations: {
                amount: string;
                allocationId: string;
            }[];
            movementId: string;
            reason: string;
            unallocatedAmount: string;
            changeSourceId: string;
        };
    }, {
        enterpriseId: string;
        kind: "customer";
        customerId: string;
        command: {
            evidence: string;
            operationId: string;
            allocations: {
                amount: string;
                allocationId: string;
            }[];
            movementId: string;
            reason: string;
            unallocatedAmount: string;
            changeSourceId: string;
        };
    }>]>;
    readonly sideEffect: "draft_only";
    readonly manualPage: "settlement-form";
}, {
    readonly task: "MM-T20";
    readonly code: "multimodal.enterprise.onboarding.check";
    readonly version: "1";
    readonly risk: "R0";
    readonly input: z.ZodObject<{
        enterpriseId: z.ZodString;
    } & {
        offset: z.ZodDefault<z.ZodNumber>;
        limit: z.ZodDefault<z.ZodNumber>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string;
        offset: number;
        limit: number;
    }, {
        enterpriseId: string;
        offset?: number | undefined;
        limit?: number | undefined;
    }>;
    readonly sideEffect: "none";
    readonly manualPage: "detail";
}, {
    readonly task: "MM-T21";
    readonly code: "multimodal.supervision.analyze";
    readonly version: "1";
    readonly risk: "R0";
    readonly input: z.ZodObject<{
        enterpriseId: z.ZodString;
    } & {
        offset: z.ZodDefault<z.ZodNumber>;
        limit: z.ZodDefault<z.ZodNumber>;
        query: z.ZodObject<{
            from: z.ZodString;
            until: z.ZodString;
            timeZone: z.ZodString;
        } & {
            cutoff: z.ZodString;
            filter: z.ZodObject<{
                customerId: z.ZodOptional<z.ZodString>;
                routeId: z.ZodOptional<z.ZodString>;
                mode: z.ZodOptional<z.ZodEnum<["road", "rail", "water", "air", "transfer"]>>;
                region: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            }, {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            }>;
            comparison: z.ZodNullable<z.ZodObject<{
                from: z.ZodString;
                until: z.ZodString;
                timeZone: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                from: string;
                timeZone: string;
                until: string;
            }, {
                from: string;
                timeZone: string;
                until: string;
            }>>;
        }, "strict", z.ZodTypeAny, {
            filter: {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            };
            from: string;
            timeZone: string;
            cutoff: string;
            until: string;
            comparison: {
                from: string;
                timeZone: string;
                until: string;
            } | null;
        }, {
            filter: {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            };
            from: string;
            timeZone: string;
            cutoff: string;
            until: string;
            comparison: {
                from: string;
                timeZone: string;
                until: string;
            } | null;
        }>;
        metric: z.ZodEnum<["orders_created", "orders_completed", "orders_in_transit", "orders_waiting", "duration_trend", "region_ranking", "order_map", "orders_trend", "latest_orders", "first_received_weight", "freight_publications", "route_adoptions", "online_deals", "regional_weight", "revenue", "receivables", "gross_margin", "net_profit", "revenue_share", "year_over_year", "taxes", "revenue_trend", "regional_revenue"]>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string;
        offset: number;
        limit: number;
        query: {
            filter: {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            };
            from: string;
            timeZone: string;
            cutoff: string;
            until: string;
            comparison: {
                from: string;
                timeZone: string;
                until: string;
            } | null;
        };
        metric: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue";
    }, {
        enterpriseId: string;
        query: {
            filter: {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            };
            from: string;
            timeZone: string;
            cutoff: string;
            until: string;
            comparison: {
                from: string;
                timeZone: string;
                until: string;
            } | null;
        };
        metric: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue";
        offset?: number | undefined;
        limit?: number | undefined;
    }>;
    readonly sideEffect: "none";
    readonly manualPage: "reporting-workspace";
}, {
    readonly task: "MM-T22";
    readonly code: "multimodal.content.draft.save";
    readonly version: "1";
    readonly risk: "R1";
    readonly input: z.ZodDiscriminatedUnion<"category", [z.ZodObject<{
        operationId: z.ZodString;
        source: z.ZodObject<{
            id: z.ZodString;
            revision: z.ZodNumber;
        } & {
            kind: z.ZodLiteral<"content">;
        }, "strict", z.ZodTypeAny, {
            id: string;
            revision: number;
            kind: "content";
        }, {
            id: string;
            revision: number;
            kind: "content";
        }>;
        mode: z.ZodEnum<["new", "revise"]>;
        title: z.ZodString;
        summary: z.ZodString;
        text: z.ZodString;
        evidence: z.ZodString;
    } & {
        category: z.ZodLiteral<"news">;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        category: "news";
        operationId: string;
        mode: "revise" | "new";
        title: string;
        source: {
            id: string;
            revision: number;
            kind: "content";
        };
        summary: string;
        text: string;
    }, {
        evidence: string;
        category: "news";
        operationId: string;
        mode: "revise" | "new";
        title: string;
        source: {
            id: string;
            revision: number;
            kind: "content";
        };
        summary: string;
        text: string;
    }>, z.ZodObject<{
        operationId: z.ZodString;
        source: z.ZodObject<{
            id: z.ZodString;
            revision: z.ZodNumber;
        } & {
            kind: z.ZodLiteral<"content">;
        }, "strict", z.ZodTypeAny, {
            id: string;
            revision: number;
            kind: "content";
        }, {
            id: string;
            revision: number;
            kind: "content";
        }>;
        mode: z.ZodEnum<["new", "revise"]>;
        title: z.ZodString;
        summary: z.ZodString;
        text: z.ZodString;
        evidence: z.ZodString;
    } & {
        category: z.ZodLiteral<"notice">;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        category: "notice";
        operationId: string;
        mode: "revise" | "new";
        title: string;
        source: {
            id: string;
            revision: number;
            kind: "content";
        };
        summary: string;
        text: string;
    }, {
        evidence: string;
        category: "notice";
        operationId: string;
        mode: "revise" | "new";
        title: string;
        source: {
            id: string;
            revision: number;
            kind: "content";
        };
        summary: string;
        text: string;
    }>, z.ZodObject<{
        category: z.ZodLiteral<"support_reply">;
        operationId: z.ZodString;
        enterpriseId: z.ZodNullable<z.ZodString>;
        source: z.ZodObject<{
            id: z.ZodString;
            revision: z.ZodNumber;
        } & {
            kind: z.ZodLiteral<"support">;
        }, "strict", z.ZodTypeAny, {
            id: string;
            revision: number;
            kind: "support";
        }, {
            id: string;
            revision: number;
            kind: "support";
        }>;
        text: z.ZodString;
        evidence: z.ZodString;
        visibility: z.ZodEnum<["shared", "internal"]>;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        category: "support_reply";
        enterpriseId: string | null;
        operationId: string;
        visibility: "internal" | "shared";
        source: {
            id: string;
            revision: number;
            kind: "support";
        };
        text: string;
    }, {
        evidence: string;
        category: "support_reply";
        enterpriseId: string | null;
        operationId: string;
        visibility: "internal" | "shared";
        source: {
            id: string;
            revision: number;
            kind: "support";
        };
        text: string;
    }>]>;
    readonly sideEffect: "draft_only";
    readonly manualPage: "portal";
}, {
    readonly task: "MM-T23";
    readonly code: "multimodal.notification.draft.save";
    readonly version: "1";
    readonly risk: "R1";
    readonly input: z.ZodObject<{
        enterpriseId: z.ZodNullable<z.ZodString>;
        operationId: z.ZodString;
        expectedRevision: z.ZodNumber;
        channel: z.ZodEnum<["in_app", "email", "sms", "push"]>;
        correction: z.ZodNullable<z.ZodString>;
        templateId: z.ZodEnum<["multimodal.business-update", "multimodal.news", "multimodal.notice", "multimodal.report-ready"]>;
        draftId: z.ZodOptional<z.ZodString>;
        recipients: z.ZodOptional<z.ZodArray<z.ZodObject<{
            userId: z.ZodString;
            audience: z.ZodEnum<["operator", "client"]>;
        }, "strict", z.ZodTypeAny, {
            userId: string;
            audience: "client" | "operator";
        }, {
            userId: string;
            audience: "client" | "operator";
        }>, "many">>;
        recipientIds: z.ZodArray<z.ZodString, "many">;
        intent: z.ZodString;
    } & {
        source: z.ZodObject<{
            kind: z.ZodEnum<["enterprise", "order", "service", "support", "report", "notice", "content"]>;
            id: z.ZodString;
            revision: z.ZodNumber;
        }, "strict", z.ZodTypeAny, {
            id: string;
            revision: number;
            kind: "enterprise" | "service" | "order" | "report" | "content" | "support" | "notice";
        }, {
            id: string;
            revision: number;
            kind: "enterprise" | "service" | "order" | "report" | "content" | "support" | "notice";
        }>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string | null;
        operationId: string;
        expectedRevision: number;
        source: {
            id: string;
            revision: number;
            kind: "enterprise" | "service" | "order" | "report" | "content" | "support" | "notice";
        };
        channel: "push" | "email" | "in_app" | "sms";
        correction: string | null;
        templateId: "multimodal.business-update" | "multimodal.news" | "multimodal.notice" | "multimodal.report-ready";
        recipientIds: string[];
        intent: string;
        draftId?: string | undefined;
        recipients?: {
            userId: string;
            audience: "client" | "operator";
        }[] | undefined;
    }, {
        enterpriseId: string | null;
        operationId: string;
        expectedRevision: number;
        source: {
            id: string;
            revision: number;
            kind: "enterprise" | "service" | "order" | "report" | "content" | "support" | "notice";
        };
        channel: "push" | "email" | "in_app" | "sms";
        correction: string | null;
        templateId: "multimodal.business-update" | "multimodal.news" | "multimodal.notice" | "multimodal.report-ready";
        recipientIds: string[];
        intent: string;
        draftId?: string | undefined;
        recipients?: {
            userId: string;
            audience: "client" | "operator";
        }[] | undefined;
    }>;
    readonly sideEffect: "draft_only";
    readonly manualPage: "notification-publishing";
}, {
    readonly task: "MM-T30";
    readonly code: "multimodal.notification.send";
    readonly version: "1";
    readonly risk: "R2";
    readonly input: z.ZodObject<{
        operationId: z.ZodString;
        expectedRevision: z.ZodNumber;
        previewHash: z.ZodString;
    } & {
        draftId: z.ZodString;
        enterpriseId: z.ZodNullable<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string | null;
        operationId: string;
        expectedRevision: number;
        previewHash: string;
        draftId: string;
    }, {
        enterpriseId: string | null;
        operationId: string;
        expectedRevision: number;
        previewHash: string;
        draftId: string;
    }>;
    readonly sideEffect: "original_notification_delivery";
    readonly manualPage: "notification-publishing";
}, {
    readonly task: "MM-T37";
    readonly code: "multimodal.invoice.request.submit";
    readonly version: "1";
    readonly risk: "R2";
    readonly input: z.ZodObject<Omit<{
        operationId: z.ZodString;
        enterpriseId: z.ZodString;
        customerId: z.ZodNullable<z.ZodString>;
        requestId: z.ZodString;
        expectedRevision: z.ZodNumber;
        draftHash: z.ZodString;
        evidence: z.ZodString;
    }, "draftHash">, "strict", z.ZodTypeAny, {
        evidence: string;
        enterpriseId: string;
        operationId: string;
        expectedRevision: number;
        requestId: string;
        customerId: string | null;
    }, {
        evidence: string;
        enterpriseId: string;
        operationId: string;
        expectedRevision: number;
        requestId: string;
        customerId: string | null;
    }>;
    readonly sideEffect: "original_application_submission";
    readonly manualPage: "invoice-detail";
}, {
    readonly task: "MM-T38";
    readonly code: "multimodal.refund.request.submit";
    readonly version: "1";
    readonly risk: "R2";
    readonly input: z.ZodObject<{
        operationId: z.ZodString;
        enterpriseId: z.ZodString;
        customerId: z.ZodNullable<z.ZodString>;
        refundId: z.ZodString;
        expectedRevision: z.ZodNumber;
        evidence: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        enterpriseId: string;
        operationId: string;
        expectedRevision: number;
        customerId: string | null;
        refundId: string;
    }, {
        evidence: string;
        enterpriseId: string;
        operationId: string;
        expectedRevision: number;
        customerId: string | null;
        refundId: string;
    }>;
    readonly sideEffect: "original_application_submission";
    readonly manualPage: "settlement-refund-applications";
}, {
    readonly task: "MM-T39";
    readonly code: "multimodal.supervision.request.submit";
    readonly version: "1";
    readonly risk: "R2";
    readonly input: z.ZodObject<{
        operationId: z.ZodString;
        reference: z.ZodObject<{
            enterpriseId: z.ZodString;
            kind: z.ZodEnum<["order", "waybill", "trip", "freight", "capacity", "transfer", "performance", "charge", "revenue", "allocation", "cost", "invoice", "period"]>;
            id: z.ZodString;
            version: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            id: string;
            enterpriseId: string;
            kind: "trip" | "transfer" | "charge" | "waybill" | "order" | "capacity" | "cost" | "invoice" | "revenue" | "allocation" | "period" | "freight" | "performance";
            version: string;
        }, {
            id: string;
            enterpriseId: string;
            kind: "trip" | "transfer" | "charge" | "waybill" | "order" | "capacity" | "cost" | "invoice" | "revenue" | "allocation" | "period" | "freight" | "performance";
            version: string;
        }>;
        question: z.ZodString;
        evidence: z.ZodString;
    } & {
        kind: z.ZodLiteral<"request">;
        enterpriseId: z.ZodString;
        dueAt: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        enterpriseId: string;
        operationId: string;
        kind: "request";
        dueAt: string;
        reference: {
            id: string;
            enterpriseId: string;
            kind: "trip" | "transfer" | "charge" | "waybill" | "order" | "capacity" | "cost" | "invoice" | "revenue" | "allocation" | "period" | "freight" | "performance";
            version: string;
        };
        question: string;
    }, {
        evidence: string;
        enterpriseId: string;
        operationId: string;
        kind: "request";
        dueAt: string;
        reference: {
            id: string;
            enterpriseId: string;
            kind: "trip" | "transfer" | "charge" | "waybill" | "order" | "capacity" | "cost" | "invoice" | "revenue" | "allocation" | "period" | "freight" | "performance";
            version: string;
        };
        question: string;
    }>;
    readonly sideEffect: "original_supervision_case";
    readonly manualPage: "reporting-supervision-submission";
}, {
    readonly task: "MM-T40";
    readonly code: "multimodal.supervision.review.submit";
    readonly version: "1";
    readonly risk: "R2";
    readonly input: z.ZodObject<{
        operationId: z.ZodString;
        expectedRevision: z.ZodNumber;
        decision: z.ZodEnum<["supplement", "close"]>;
        text: z.ZodString;
        evidence: z.ZodString;
    } & {
        kind: z.ZodLiteral<"review">;
        enterpriseId: z.ZodString;
        caseId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        enterpriseId: string;
        operationId: string;
        expectedRevision: number;
        kind: "review";
        decision: "close" | "supplement";
        text: string;
        caseId: string;
    }, {
        evidence: string;
        enterpriseId: string;
        operationId: string;
        expectedRevision: number;
        kind: "review";
        decision: "close" | "supplement";
        text: string;
        caseId: string;
    }>;
    readonly sideEffect: "original_supervision_case";
    readonly manualPage: "reporting-supervision-submission";
}, {
    readonly task: "MM-T41";
    readonly code: "multimodal.operations.analyze";
    readonly version: "1";
    readonly risk: "R0";
    readonly input: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        dataset: z.ZodEnum<["enterprises", "customers", "relationships", "projects", "contracts", "waybills", "cargo", "exceptions", "charges", "movements", "refunds", "invoice_requests", "invoice_books", "payment_orders", "payment_allocations", "support", "integrations", "automation"]>;
        enterpriseId: z.ZodNullable<z.ZodString>;
        recordId: z.ZodDefault<z.ZodNullable<z.ZodString>>;
        enterpriseSearch: z.ZodOptional<z.ZodString>;
        offset: z.ZodDefault<z.ZodNumber>;
        limit: z.ZodDefault<z.ZodNumber>;
    } & {
        kind: z.ZodLiteral<"records">;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string | null;
        kind: "records";
        offset: number;
        limit: number;
        recordId: string | null;
        dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
        enterpriseSearch?: string | undefined;
    }, {
        enterpriseId: string | null;
        kind: "records";
        dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
        offset?: number | undefined;
        limit?: number | undefined;
        recordId?: string | null | undefined;
        enterpriseSearch?: string | undefined;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"statistics">;
        enterpriseId: z.ZodNullable<z.ZodString>;
        report: z.ZodObject<{
            from: z.ZodString;
            until: z.ZodString;
            timeZone: z.ZodString;
        } & {
            cutoff: z.ZodString;
            filter: z.ZodObject<{
                customerId: z.ZodOptional<z.ZodString>;
                routeId: z.ZodOptional<z.ZodString>;
                mode: z.ZodOptional<z.ZodEnum<["road", "rail", "water", "air", "transfer"]>>;
                region: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            }, {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            }>;
            comparison: z.ZodNullable<z.ZodObject<{
                from: z.ZodString;
                until: z.ZodString;
                timeZone: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                from: string;
                timeZone: string;
                until: string;
            }, {
                from: string;
                timeZone: string;
                until: string;
            }>>;
        }, "strict", z.ZodTypeAny, {
            filter: {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            };
            from: string;
            timeZone: string;
            cutoff: string;
            until: string;
            comparison: {
                from: string;
                timeZone: string;
                until: string;
            } | null;
        }, {
            filter: {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            };
            from: string;
            timeZone: string;
            cutoff: string;
            until: string;
            comparison: {
                from: string;
                timeZone: string;
                until: string;
            } | null;
        }>;
        metric: z.ZodEnum<["orders_created", "orders_completed", "orders_in_transit", "orders_waiting", "duration_trend", "region_ranking", "order_map", "orders_trend", "latest_orders", "first_received_weight", "freight_publications", "route_adoptions", "online_deals", "regional_weight", "revenue", "receivables", "gross_margin", "net_profit", "revenue_share", "year_over_year", "taxes", "revenue_trend", "regional_revenue"]>;
        section: z.ZodDefault<z.ZodEnum<["sources", "groups"]>>;
        offset: z.ZodDefault<z.ZodNumber>;
        limit: z.ZodDefault<z.ZodNumber>;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string | null;
        kind: "statistics";
        offset: number;
        limit: number;
        report: {
            filter: {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            };
            from: string;
            timeZone: string;
            cutoff: string;
            until: string;
            comparison: {
                from: string;
                timeZone: string;
                until: string;
            } | null;
        };
        metric: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue";
        section: "sources" | "groups";
    }, {
        enterpriseId: string | null;
        kind: "statistics";
        report: {
            filter: {
                mode?: "transfer" | "road" | "rail" | "water" | "air" | undefined;
                region?: string | undefined;
                customerId?: string | undefined;
                routeId?: string | undefined;
            };
            from: string;
            timeZone: string;
            cutoff: string;
            until: string;
            comparison: {
                from: string;
                timeZone: string;
                until: string;
            } | null;
        };
        metric: "revenue" | "taxes" | "orders_created" | "orders_completed" | "orders_in_transit" | "orders_waiting" | "duration_trend" | "region_ranking" | "order_map" | "orders_trend" | "latest_orders" | "first_received_weight" | "freight_publications" | "route_adoptions" | "online_deals" | "regional_weight" | "receivables" | "gross_margin" | "net_profit" | "revenue_share" | "year_over_year" | "revenue_trend" | "regional_revenue";
        offset?: number | undefined;
        limit?: number | undefined;
        section?: "sources" | "groups" | undefined;
    }>]>;
    readonly sideEffect: "none";
    readonly manualPage: "reporting-operations";
}, {
    readonly task: "MM-T42";
    readonly code: "multimodal.operations.case.draft.save";
    readonly version: "1";
    readonly risk: "R1";
    readonly input: z.ZodObject<{
        category: z.ZodEnum<["data_quality", "organization", "cooperation", "complaint"]>;
        title: z.ZodString;
        description: z.ZodString;
        evidence: z.ZodString;
        requirement: z.ZodString;
        sources: z.ZodArray<z.ZodObject<{
            enterpriseId: z.ZodString;
            dataset: z.ZodEnum<["enterprises", "customers", "relationships", "projects", "contracts", "waybills", "cargo", "exceptions", "charges", "movements", "refunds", "invoice_requests", "invoice_books", "payment_orders", "payment_allocations", "support", "integrations", "automation"]>;
            id: z.ZodString;
            revision: z.ZodNullable<z.ZodNumber>;
            sourceVersion: z.ZodNullable<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            id: string;
            revision: number | null;
            enterpriseId: string;
            sourceVersion: string | null;
            dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
        }, {
            id: string;
            revision: number | null;
            enterpriseId: string;
            sourceVersion: string | null;
            dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
        }>, "many">;
        responsibleEnterpriseId: z.ZodString;
        assigneeUserId: z.ZodString;
        dueAt: z.ZodString;
    } & {
        operationId: z.ZodString;
        id: z.ZodOptional<z.ZodString>;
        expectedRevision: z.ZodNumber;
    }, "strict", z.ZodTypeAny, {
        evidence: string;
        category: "organization" | "cooperation" | "complaint" | "data_quality";
        operationId: string;
        expectedRevision: number;
        title: string;
        dueAt: string;
        description: string;
        sources: {
            id: string;
            revision: number | null;
            enterpriseId: string;
            sourceVersion: string | null;
            dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
        }[];
        responsibleEnterpriseId: string;
        requirement: string;
        assigneeUserId: string;
        id?: string | undefined;
    }, {
        evidence: string;
        category: "organization" | "cooperation" | "complaint" | "data_quality";
        operationId: string;
        expectedRevision: number;
        title: string;
        dueAt: string;
        description: string;
        sources: {
            id: string;
            revision: number | null;
            enterpriseId: string;
            sourceVersion: string | null;
            dataset: "cargo" | "contracts" | "waybills" | "projects" | "charges" | "exceptions" | "movements" | "refunds" | "support" | "customers" | "automation" | "enterprises" | "relationships" | "invoice_requests" | "invoice_books" | "payment_orders" | "payment_allocations" | "integrations";
        }[];
        responsibleEnterpriseId: string;
        requirement: string;
        assigneeUserId: string;
        id?: string | undefined;
    }>;
    readonly sideEffect: "draft_only";
    readonly manualPage: "reporting-operations-case";
}, {
    readonly task: "MM-T43";
    readonly code: "multimodal.operations.case.submit";
    readonly version: "1";
    readonly risk: "R2";
    readonly input: z.ZodObject<{
        operationId: z.ZodString;
        enterpriseId: z.ZodString;
        draftId: z.ZodString;
        expectedRevision: z.ZodNumber;
    }, "strict", z.ZodTypeAny, {
        enterpriseId: string;
        operationId: string;
        expectedRevision: number;
        draftId: string;
    }, {
        enterpriseId: string;
        operationId: string;
        expectedRevision: number;
        draftId: string;
    }>;
    readonly sideEffect: "original_support_assignment";
    readonly manualPage: "reporting-operations-case";
}];
export type FinanceToolCode = typeof FINANCE_SUPERVISION_TOOLS[number]["code"];
