import { withApiRoutePolicy } from "@/lib/api-hardening/route-wrapper";
import { NextResponse } from "next/server";
import { CONTACT_EMAIL, SITE_NAME, SITE_URL } from "@/lib/constants";
import { API_ERROR_CODES, API_VERSION } from "@/lib/api-v1";
import { PRO_INSTITUTIONS_PER_MONTH, PRO_RANK_DEPTH } from "@/lib/api-v1-bulk-guard";
import { API_MONTHLY_CALLS_LABEL, API_PLANS_LABEL, BURST_CALLS_PER_MINUTE } from "@/lib/api-subscriber-access";
import { MIN_INSTITUTIONS_FOR_MEDIAN } from "@/lib/data-store/maturity";
import { PEER_GROUP_PARAMS } from "@/lib/peer-set-dimensions";

// The fee name pair (#1482, #1583), shared by fees[] and rate_fees[]. A completed name
// ("3 X 10" shown as "Safe Deposit Box 3 X 10") is the schedule's own name, so its flag is false.
const FEE_NAME =
  "The fee's name as the bank's schedule words it, made complete where the schedule's row leaves its heading out (a safe deposit box row reading \"3 X 10\" becomes \"Safe Deposit Box 3 X 10\"). When the stored name was cut off mid-line, the fee category's name stands in.";
const NAME_IS_CATEGORY_FALLBACK =
  "True when fee_name is the fee category's name standing in for a stored name that was cut off mid-line; false when fee_name is the schedule's own name, or that name made complete.";
const PAID_ACCESS = `Hamilton ${API_PLANS_LABEL} or a paid partner key`;
// dateTimeParam also accepts dates, minute precision, and times without a zone.
// A date-time format would incorrectly require an RFC 3339 timestamp from generated clients.
const UPDATED_SINCE_INPUT = {
  type: "string",
  pattern: "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d{1,6})?)?(?:Z|[+-]\\d{2}:\\d{2})?)?$",
  description: "ISO 8601 date or date-time, with optional seconds and timezone. Dates and times without a zone are UTC. Calendar-impossible dates and out-of-range times are rejected.",
};

const spec = {
  openapi: "3.0.3",
  info: {
    title: "Bank Fee Index API",
    version: API_VERSION,
    description:
      `Programmatic access to bank and credit union fee benchmarking data across thousands of U.S. financial institutions. Covers a curated catalog of consumer and commercial fee categories, sourced from published fee schedules, FDIC, and NCUA registries. Every request needs an API key. Hamilton subscribers on the ${API_PLANS_LABEL} make theirs on their account page; partner keys are issued by hand.`,
    contact: {
      name: SITE_NAME,
      email: CONTACT_EMAIL,
      url: "https://feeinsight.com/api-docs",
    },
    termsOfService: "https://feeinsight.com/terms",
  },
  servers: [
    {
      url: `${SITE_URL}/api/v1`,
      description: "Production",
    },
  ],
  security: [{ BearerAuth: [] }, { ApiKeyQuery: [] }],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: "http",
        scheme: "bearer",
        description:
          `Pass your API key as a Bearer token in the Authorization header. Hamilton subscribers on the ${API_PLANS_LABEL} make theirs on the account page; partner keys are issued by hand.`,
      },
      ApiKeyQuery: {
        type: "apiKey",
        in: "query",
        name: "api_key",
        description:
          "Pass your API key as a query parameter. Prefer the Authorization header: keys in URLs end up in logs and browser history.",
      },
    },
    schemas: {
      Attribution: {
        type: "object",
        description: "Credit line to display with the data.",
        properties: {
          text: { type: "string", example: "Source: Bank Fee Index, feeinsight.com" },
          url: { type: "string", example: "https://feeinsight.com" },
        },
      },
      Error: {
        type: "object",
        description: "Every error has a readable message and a stable machine code.",
        properties: {
          error: { type: "string", example: "state must be a two-letter code such as TX" },
          code: {
            type: "string",
            enum: [...API_ERROR_CODES],
          },
          upgrade_url: { type: "string", description: "Present on plan_required errors." },
          limit: {
            type: "integer",
            description: "Present on rate_limited errors (the monthly allowance) and burst_limited errors (calls a minute).",
          },
          reset: {
            type: "string",
            format: "date-time",
            description: "Present on rate_limited and burst_limited errors: when the month or the minute resets.",
          },
        },
        required: ["error", "code"],
      },
      FeeSummary: {
        type: "object",
        required: ["category", "display_name", "family", "tier", "median", "p25", "p75", "min", "max", "institution_count"],
        properties: {
          category: {
            type: "string",
            example: "overdraft",
          },
          display_name: {
            type: "string",
            example: "Overdraft (OD)",
          },
          family: {
            type: "string",
            nullable: true,
            example: "Overdraft & NSF",
          },
          tier: {
            type: "string",
            enum: ["spotlight", "core", "extended", "comprehensive"],
          },
          median: { type: "number", nullable: true, example: 35.0 },
          p25: { type: "number", nullable: true, example: 30.0 },
          p75: { type: "number", nullable: true, example: 36.0 },
          min: { type: "number", nullable: true, example: 5.0 },
          max: { type: "number", nullable: true, example: 40.0 },
          institution_count: { type: "integer", example: 842 },
        },
      },
      DimensionBreakdown: {
        type: "object",
        required: ["dimension_value", "count", "min_amount", "max_amount", "avg_amount", "median_amount"],
        properties: {
          dimension_value: { type: "string" },
          count: { type: "integer" },
          min_amount: { type: "number", nullable: true },
          max_amount: { type: "number", nullable: true },
          avg_amount: { type: "number", nullable: true },
          median_amount: { type: "number", nullable: true },
          p25_amount: { type: "number", nullable: true },
          p75_amount: { type: "number", nullable: true },
        },
      },
      FeeCategoryDetail: {
        type: "object",
        required: ["category", "summary", "by_charter_type", "by_asset_tier", "by_fed_district", "by_state"],
        properties: {
          category: { type: "string" },
          display_name: { type: "string" },
          family: { type: "string", nullable: true },
          tier: { type: "string" },
          summary: {
            type: "object",
            properties: {
              institution_count: { type: "integer" },
              observation_count: { type: "integer" },
            },
          },
          by_charter_type: {
            type: "array",
            items: { $ref: "#/components/schemas/DimensionBreakdown" },
            description:
              "Breakdown by charter type; dimension_value is Bank, Credit Union or Unknown.",
          },
          by_asset_tier: {
            type: "array",
            items: { $ref: "#/components/schemas/DimensionBreakdown" },
            description:
              "Breakdown by asset-size tier; dimension_value is the tier key or Unknown.",
          },
          by_fed_district: {
            type: "array",
            items: { $ref: "#/components/schemas/DimensionBreakdown" },
            description:
              "Breakdown by Federal Reserve district; dimension_value is District 1 through District 12.",
          },
          by_state: {
            type: "array",
            items: { $ref: "#/components/schemas/DimensionBreakdown" },
            description:
              "Breakdown by state code; at most the 15 states with the largest institution counts.",
          },
        },
      },
      IndexEntry: {
        type: "object",
        properties: {
          category: { type: "string", example: "monthly_maintenance" },
          display_name: {
            type: "string",
            example: "Monthly Maintenance",
          },
          family: { type: "string", nullable: true, example: "Account Maintenance" },
          tier: { type: "string" },
          median: { type: "number", nullable: true, example: 12.0 },
          p25: { type: "number", nullable: true, example: 8.0 },
          p75: { type: "number", nullable: true, example: 15.0 },
          min: { type: "number", nullable: true, example: 0.0 },
          max: { type: "number", nullable: true, example: 30.0 },
          institution_count: { type: "integer", example: 1205 },
          bank_count: { type: "integer", example: 710 },
          cu_count: { type: "integer", example: 495 },
          maturity: {
            type: "string",
            enum: ["strong", "provisional", "insufficient"],
          },
          unstated_audience_institution_count: {
            type: "integer",
            description:
              "Institutions in the sample with at least one fee whose schedule doesn't say whether it's personal or business; those fees count as personal. It counts every institution, while institution_count counts institutions that share one fee schedule once, so the two are not a ratio.",
          },
        },
      },
      InstitutionSummary: {
        type: "object",
        required: ["id", "name", "state", "city", "charter_type", "asset_size", "asset_tier", "fee_count"],
        properties: {
          id: { type: "integer", example: 123 },
          name: {
            type: "string",
            example: "First National Bank",
          },
          state: { type: "string", nullable: true, example: "NY" },
          city: { type: "string", nullable: true, example: "New York" },
          charter_type: {
            type: "string",
            nullable: true,
            enum: ["bank", "credit_union", null],
          },
          asset_size: { type: "number", nullable: true, example: 1200000, description: "Total assets in thousands of US dollars (1200000 = $1.2B)" },
          asset_tier: { type: "string", nullable: true, example: "community_large", description: "community_small, community_mid, community_large, regional, large_regional or super_regional" },
          fed_district: { type: "integer", nullable: true, example: 2, description: "Null in name-search results or when no district is on file; omitted in fee rankings." },
          fee_count: { type: "integer", example: 18 },
          fee_amount: { type: "number", nullable: true, description: "With fee_category only: the institution's lowest published amount for that fee, or null" },
        },
      },
      InstitutionDetail: {
        type: "object",
        required: ["id", "name", "fees", "rate_fees", "call_reports", "complaints"],
        properties: {
          id: { type: "integer" },
          name: { type: "string" },
          state: { type: "string", nullable: true },
          city: { type: "string", nullable: true },
          charter_type: { type: "string" },
          asset_size: { type: "number", nullable: true, description: "Total assets in thousands of US dollars." },
          asset_tier: { type: "string", nullable: true },
          fed_district: { type: "integer", nullable: true },
          updated_since: {
            type: "string",
            format: "date-time",
            description: "Present when updated_since was sent: fees and rate_fees then hold only fees published at or after it, and fee_count counts those.",
          },
          fee_count: { type: "integer" },
          fees: {
            type: "array",
            items: {
              type: "object",
              properties: {
                fee_name: { type: "string", example: "Overdraft Fee", description: FEE_NAME },
                name_is_category_fallback: { type: "boolean", description: NAME_IS_CATEGORY_FALLBACK },
                amount: { type: "number", nullable: true, example: 35.0 },
                frequency: {
                  type: "string",
                  nullable: true,
                  example: "per item",
                },
                conditions: {
                  type: "string",
                  nullable: true,
                  example: "Waived for balances over $5,000",
                },
                review_status: {
                  type: "string",
                  enum: ["approved"],
                  description: "Always approved: the API returns published fees only.",
                },
                category: { type: "string", nullable: true, example: "overdraft" },
                confidence: { type: "number", example: 0.97 },
                source_url: {
                  type: "string",
                  nullable: true,
                  description: "The institution's own fee schedule this fee was read from.",
                },
                published_at: { type: "string", format: "date-time", nullable: true },
              },
            },
          },
          rate_fees: {
            type: "array",
            description:
              "Fees stated as a rate of the transaction or balance rather than a dollar amount. Listed apart from fees and never included in dollar medians.",
            items: {
              type: "object",
              properties: {
                fee_name: { type: "string", example: "Foreign Transaction Fee", description: FEE_NAME },
                name_is_category_fallback: { type: "boolean", description: NAME_IS_CATEGORY_FALLBACK },
                category: { type: "string", nullable: true, example: "card_foreign_txn" },
                rate_percent: { type: "number", example: 3 },
                rate_min_amount: { type: "number", nullable: true, description: "Dollar floor, when the schedule states one." },
                rate_max_amount: { type: "number", nullable: true, description: "Dollar cap, when the schedule states one." },
                rate_basis: { type: "string", nullable: true, example: "transaction" },
                rate_terms: { type: "string", example: "3% of the transaction" },
                frequency: { type: "string", nullable: true },
                conditions: { type: "string", nullable: true },
                source_url: { type: "string", nullable: true },
                published_at: { type: "string", format: "date-time", nullable: true },
              },
            },
          },
          call_reports: {
            type: "array",
            description:
              "The latest quarters (8 by default; set quarters, up to 66) of FDIC (banks) or NCUA (credit unions) call report figures, newest first. Dollar amounts are whole dollars.",
            items: {
              type: "object",
              properties: {
                report_date: { type: "string", example: "2026-06-30" },
                source: { type: "string", enum: ["fdic", "ncua"] },
                total_assets: { type: "number", nullable: true },
                total_deposits: { type: "number", nullable: true },
                total_loans: { type: "number", nullable: true },
                service_charge_income: { type: "number", nullable: true },
                overdraft_revenue: { type: "number", nullable: true },
                other_noninterest_income: { type: "number", nullable: true },
                total_revenue: { type: "number", nullable: true },
                fee_income_ratio: { type: "number", nullable: true },
                net_interest_margin: { type: "number", nullable: true },
                efficiency_ratio: { type: "number", nullable: true },
                roa: { type: "number", nullable: true },
                roe: { type: "number", nullable: true },
                tier1_capital_ratio: { type: "number", nullable: true },
                branch_count: { type: "number", nullable: true },
                employee_count: { type: "number", nullable: true },
                member_count: { type: "number", nullable: true },
              },
            },
          },
          complaints: {
            type: "array",
            description: "CFPB consumer complaint totals by product.",
            items: {
              type: "object",
              properties: {
                product: { type: "string", example: "Checking or savings account" },
                complaint_count: { type: "integer" },
              },
            },
          },
          attribution: {
            type: "object",
            description: "Credit line to display with the data.",
            properties: {
              text: { type: "string", example: "Source: Bank Fee Index, feeinsight.com" },
              url: { type: "string", example: "https://feeinsight.com" },
            },
          },
        },
      },
      FeeRow: {
        type: "object",
        required: ["fee_id", "institution_id", "institution_name", "fee_name", "amount"],
        description: "One published dollar fee, as returned by view=fees.",
        properties: {
          fee_id: { type: "integer", description: "Stable id of the published fee. Match on it when the same row comes back again." },
          institution_id: { type: "integer" },
          institution_name: { type: "string" },
          state: { type: "string", nullable: true },
          charter_type: { type: "string", nullable: true },
          fee_name: { type: "string", description: FEE_NAME },
          name_is_category_fallback: { type: "boolean", description: NAME_IS_CATEGORY_FALLBACK },
          category: { type: "string", nullable: true, example: "overdraft" },
          amount: { type: "number", nullable: true, example: 35.0 },
          frequency: { type: "string", nullable: true },
          conditions: { type: "string", nullable: true },
          source_url: { type: "string", nullable: true },
          published_at: { type: "string", format: "date-time", nullable: true },
        },
      },
      BenchmarkGroup: {
        type: "object",
        required: ["median", "p25", "p75", "institutions"],
        properties: {
          median: { type: "number", nullable: true },
          p25: { type: "number", nullable: true },
          p75: { type: "number", nullable: true },
          institutions: { type: "integer" },
        },
      },
      BenchmarkRow: {
        type: "object",
        required: ["fee_category", "display_name", "family", "amount", "amount_low", "amount_high", "fees", "national", "state", "asset_peers", "local_market", "position", "source_url"],
        properties: {
          fee_category: { type: "string" },
          display_name: { type: "string" },
          family: { type: "string", nullable: true },
          amount: { type: "number", nullable: true, description: "Null when the institution states several different fees in the category; use amount_low, amount_high and fees." },
          amount_low: { type: "number" },
          amount_high: { type: "number" },
          fees: {
            type: "array",
            items: {
              type: "object",
              required: ["name", "amount"],
              properties: { name: { type: "string" }, amount: { type: "number" } },
            },
          },
          national: { $ref: "#/components/schemas/BenchmarkGroup" },
          state: { $ref: "#/components/schemas/BenchmarkGroup" },
          asset_peers: { $ref: "#/components/schemas/BenchmarkGroup" },
          local_market: {
            type: "object",
            required: ["median", "institutions"],
            properties: { median: { type: "number", nullable: true }, institutions: { type: "integer" } },
          },
          position: { type: "string", nullable: true, enum: ["lower", "typical", "higher", null], description: "Position against asset-size peers, or null when no comparison is available." },
          source_url: { type: "string", nullable: true },
        },
      },
      BenchmarkRateRow: {
        type: "object",
        required: ["fee_category", "display_name", "family", "rate_percent", "rate_terms", "national", "position", "source_url"],
        properties: {
          fee_category: { type: "string" },
          display_name: { type: "string" },
          family: { type: "string", nullable: true },
          rate_percent: { type: "number", description: "3 means 3%; compared only with rates for the same fee." },
          rate_terms: { type: "string" },
          national: { $ref: "#/components/schemas/BenchmarkGroup" },
          position: { type: "string", nullable: true, enum: ["lower", "typical", "higher", null] },
          source_url: { type: "string", nullable: true },
        },
      },
      InstitutionBenchmark: {
        type: "object",
        description: "view=benchmark: dollar fees against national, state, asset-size and local-market groups, with rate fees compared separately.",
        required: ["institution", "groups", "rows", "rate_rows", "attribution"],
        properties: {
          institution: {
            type: "object",
            required: ["id", "name", "state", "charter_type", "asset_tier"],
            properties: {
              id: { type: "integer" },
              name: { type: "string" },
              state: { type: "string", nullable: true },
              charter_type: { type: "string", nullable: true },
              asset_tier: { type: "string", nullable: true },
            },
          },
          groups: {
            type: "object",
            required: ["national", "state", "asset_peers", "local_market"],
            properties: {
              national: { type: "string" },
              state: { type: "string" },
              asset_peers: { type: "string" },
              local_market: { type: "string", nullable: true },
            },
          },
          rows: { type: "array", items: { $ref: "#/components/schemas/BenchmarkRow" } },
          rate_rows: { type: "array", items: { $ref: "#/components/schemas/BenchmarkRateRow" } },
          attribution: { $ref: "#/components/schemas/Attribution" },
        },
      },
      WatchFeeTie: {
        type: "object",
        required: ["fee_category", "display_name", "amount", "amount_low", "amount_high", "market_median", "market_count"],
        properties: {
          fee_category: { type: "string" },
          display_name: { type: "string" },
          amount: { type: "number", nullable: true },
          amount_low: { type: "number" },
          amount_high: { type: "number" },
          market_median: { type: "number", nullable: true },
          market_count: { type: "integer" },
        },
      },
      WatchRuleChange: {
        type: "object",
        required: ["source", "title", "kind", "stage", "agencies", "published_on", "comments_close_on", "effective_on", "url", "topics", "fees", "all_fees"],
        properties: {
          source: { type: "string", enum: ["federal_register", "congress_gov", "open_states"] },
          title: { type: "string" },
          kind: { type: "string" },
          stage: { type: "string", nullable: true },
          agencies: { type: "array", items: { type: "string" } },
          published_on: { type: "string", nullable: true },
          comments_close_on: { type: "string", nullable: true },
          effective_on: { type: "string", nullable: true },
          url: { type: "string", nullable: true },
          topics: { type: "array", items: { type: "string" } },
          fees: { type: "array", items: { $ref: "#/components/schemas/WatchFeeTie" } },
          all_fees: { type: "boolean" },
        },
      },
      InstitutionRegulatoryWatch: {
        type: "object",
        description: "view=regulatory_watch: public enforcement records for local competitors, fees of regulatory interest, and tracked rules. Source coverage and tracker flags describe availability.",
        required: ["id", "name", "state", "market", "peer_actions", "fee_focus", "agencies_loaded", "rule_changes", "rules_tracked", "as_of", "attribution"],
        properties: {
          id: { type: "integer" },
          name: { type: "string" },
          state: {
            type: "object",
            nullable: true,
            required: ["state_code", "state_name", "supervisor", "laws", "laws_reviewed", "bills", "bills_tracked"],
            properties: {
              state_code: { type: "string" },
              state_name: { type: "string" },
              supervisor: {
                type: "object",
                nullable: true,
                required: ["agency", "website"],
                properties: { agency: { type: "string" }, website: { type: "string", nullable: true } },
              },
              laws: {
                type: "array",
                items: {
                  type: "object",
                  required: ["id", "name", "citation", "summary", "url", "topic", "fees", "all_fees"],
                  properties: {
                    id: { type: "string" },
                    name: { type: "string" },
                    citation: { type: "string" },
                    summary: { type: "string" },
                    url: { type: "string", nullable: true },
                    topic: { type: "string" },
                    fees: { type: "array", items: { $ref: "#/components/schemas/WatchFeeTie" } },
                    all_fees: { type: "boolean" },
                  },
                },
              },
              laws_reviewed: { type: "boolean" },
              bills: { type: "array", items: { $ref: "#/components/schemas/WatchRuleChange" } },
              bills_tracked: { type: "boolean" },
            },
          },
          market: {
            type: "object",
            nullable: true,
            required: ["places", "peers_checked"],
            properties: { places: { type: "array", items: { type: "string" } }, peers_checked: { type: "integer" } },
          },
          peer_actions: {
            type: "array",
            items: {
              type: "object",
              required: ["peer_id", "peer_name", "agency", "party_name", "against_holding_company", "action_type", "subject", "consumer_law", "theme", "no_end_date_on_file", "start_date", "termination_date", "penalty_amount", "document_url"],
              properties: {
                peer_id: { type: "integer" },
                peer_name: { type: "string" },
                agency: { type: "string" },
                party_name: { type: "string" },
                against_holding_company: { type: "boolean" },
                action_type: { type: "string", nullable: true },
                subject: { type: "string", nullable: true },
                consumer_law: { type: "boolean" },
                theme: { type: "string", enum: ["consumer", "bsa_aml", "governance", "other"] },
                no_end_date_on_file: { type: "boolean" },
                start_date: { type: "string", nullable: true },
                termination_date: { type: "string", nullable: true },
                penalty_amount: { type: "number", nullable: true },
                document_url: { type: "string", nullable: true },
              },
            },
          },
          fee_focus: { type: "array", items: { $ref: "#/components/schemas/WatchFeeTie" } },
          agencies_loaded: { type: "array", items: { type: "string" } },
          rule_changes: { type: "array", items: { $ref: "#/components/schemas/WatchRuleChange" } },
          rules_tracked: { type: "boolean" },
          as_of: { type: "string", nullable: true },
          attribution: { $ref: "#/components/schemas/Attribution" },
        },
      },
      HamiltonPeerSet: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "scope", "workspace_institution_id", "is_default", "filters"],
        properties: {
          id: { type: "integer" },
          name: { type: "string" },
          scope: { type: "string", enum: ["personal", "workspace"] },
          workspace_institution_id: { type: "integer", nullable: true },
          is_default: { type: "boolean" },
          filters: {
            type: "object",
            additionalProperties: false,
            properties: {
              charter_type: { type: "string" },
              asset_tiers: { type: "array", items: { type: "string" } },
              fed_districts: { type: "array", items: { type: "integer" } },
              states: { type: "array", items: { type: "string" } },
              institution_ids: { type: "array", items: { type: "integer" } },
            },
          },
        },
      },
      HamiltonContext: {
        type: "object",
        additionalProperties: false,
        required: ["institution", "institution_source", "peer_sets", "active_peer_set_id", "note", "attribution"],
        description: "The authenticated key holder's saved Hamilton institution and authorized personal or workspace peer sets. No account identifiers, contact details or billing information are included.",
        properties: {
          institution: {
            type: "object",
            nullable: true,
            additionalProperties: false,
            required: ["id", "name"],
            properties: { id: { type: "integer" }, name: { type: "string" } },
          },
          institution_source: { type: "string", description: "The persisted source label for a saved institution, account for the current account fallback, or none when no institution is available." },
          peer_sets: { type: "array", items: { $ref: "#/components/schemas/HamiltonPeerSet" } },
          active_peer_set_id: { type: "integer", nullable: true, description: "The saved active peer set, or null when none is active." },
          note: { type: "string" },
          attribution: { $ref: "#/components/schemas/Attribution" },
        },
      },
      PeerComparisonContext: {
        type: "object",
        additionalProperties: false,
        required: ["institution_source", "peer_source", "saved_peer_set_id", "saved_peer_set_name"],
        properties: {
          institution_source: { type: "string", enum: ["explicit", "saved", "account", "none"] },
          peer_source: { type: "string", enum: ["explicit", "saved", "default"] },
          saved_peer_set_id: { type: "integer", nullable: true },
          saved_peer_set_name: { type: "string", nullable: true },
        },
      },
      UpdatedSinceInput: UPDATED_SINCE_INPUT,
      PeerCategory: {
        type: "object",
        description: `One fee category: the institution's dollar amount next to its peers. Median, percentiles and placement are null when fewer than ${MIN_INSTITUTIONS_FOR_MEDIAN} peers publish the fee.`,
        properties: {
          category: { type: "string", example: "overdraft" },
          display_name: { type: "string" },
          family: { type: "string", nullable: true },
          amount: {
            type: "number",
            nullable: true,
            description: "The price the institution's schedule states for the category, in dollars (the highest tier for overdraft). Null when it states several different fees in the category; amount_low, amount_high and fees then give them, and peers_lower, peers_same, peers_higher and percentile are null.",
          },
          amount_low: { type: "number", description: "The lowest of the institution's fees in the category, in dollars." },
          amount_high: { type: "number", description: "The highest of the institution's fees in the category, in dollars." },
          fees: {
            type: "array",
            description: "Each of the institution's fees in the category, lowest first.",
            items: { type: "object", properties: { name: { type: "string" }, amount: { type: "number" } } },
          },
          peer_count: { type: "integer", description: "Peers with a published dollar amount for this fee." },
          peer_median: { type: "number", nullable: true },
          peer_p25: { type: "number", nullable: true },
          peer_p75: { type: "number", nullable: true },
          peers_lower: { type: "integer", nullable: true, description: "Peers whose amount is below the institution's." },
          peers_same: { type: "integer", nullable: true, description: "Peers whose amount is the same, to the cent." },
          peers_higher: { type: "integer", nullable: true, description: "Peers whose amount is above the institution's." },
          percentile: {
            type: "integer",
            nullable: true,
            minimum: 0,
            maximum: 100,
            description: "The share of peers whose amount is lower, counting half of those with the same amount, from 0 to 100.",
          },
          maturity_tier: { type: "string", enum: ["strong", "provisional", "insufficient"] },
        },
      },
    },
    responses: {
      BadRequest: {
        description: "A query parameter is malformed or out of range (code invalid_parameter)",
        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
      },
      Unauthorized: {
        description:
          "No API key was sent (code api_key_required), or the key was turned away: unknown key or unavailable subscriber payer/holder account (invalid_api_key), revoked (key_revoked), its Hamilton subscription is not active (subscription_inactive), or its holder no longer has a seat on the plan (seat_removed). Subscriber keys require both payer and holder accounts to exist and be active; partner keys without subscriber-user lineage retain their issued access.",
        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
      },
      PlanRequired: {
        description: `The request needs ${PAID_ACCESS} (code plan_required)`,
        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
      },
      AccountContextRequired: {
        description: `The request needs ${PAID_ACCESS} (code plan_required). Saved account context also needs a subscriber-holder-linked key or a paid signed-in session; a generic partner key has no personal mapping (code account_context_required). A valid partner key never falls back to the browser's signed-in account.`,
        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
      },
      ContextUnavailable: {
        description: "Hamilton context could not be read (code context_unavailable), or usage tracking is temporarily down (code rate_limit_unavailable). Retry later; no partial account context is returned.",
        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
      },
      RateLimited: {
        description: `The monthly allowance is used up (code rate_limited), or the plan made more than ${BURST_CALLS_PER_MINUTE} calls this minute (code burst_limited; retry after the Retry-After seconds)`,
        headers: {
          "Retry-After": {
            description: "On burst_limited: whole seconds until the next minute starts.",
            schema: { type: "integer" },
          },
        },
        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
      },
      NotModified: {
        description:
          "The data has not changed since the ETag sent in If-None-Match. No body; the headers match a 200. The call still counts against the per-minute and monthly allowances.",
        headers: {
          ETag: { description: "Weak ETag of the unchanged body.", schema: { type: "string" } },
          "Cache-Control": { description: "private, max-age=300", schema: { type: "string" } },
        },
      },
      Unavailable: {
        description: "Usage tracking is temporarily down; retry after the Retry-After seconds (code rate_limit_unavailable). On /revenue, also when call report figures cannot be read (code data_unavailable)",
        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
      },
    },
    parameters: {
      AssetTierParam: {
        name: "asset_tier",
        in: "query",
        schema: { type: "string" },
        description:
          "Asset-size tier(s), comma-separated: community_small (under $300M), community_mid ($300M-$1B), community_large ($1B-$10B), regional ($10B-$50B), large_regional ($50B-$250B), super_regional (over $250B)",
        example: "community_small,community_mid",
      },
      FormatParam: {
        name: "format",
        in: "query",
        schema: { type: "string", enum: ["json", "csv"], default: "json" },
        description: `Set to "csv" for CSV download. Requires ${PAID_ACCESS}, or a signed-in Hamilton export session. On /institutions, CSV is offered for view=benchmark.`,
      },
    },
  },
  paths: {
    "/fees": {
      get: {
        operationId: "listFees",
        summary: "List fee categories",
        description:
          `Returns every fee category in the catalog with national median, P25/P75 percentiles, min/max, and institution counts. Pass \`category\` for one category's breakdown by charter type, asset tier, Fed district, and state (${PAID_ACCESS}).`,
        tags: ["Fees"],
        parameters: [
          {
            name: "category",
            in: "query",
            required: false,
            schema: { type: "string" },
            description:
              "Fee category slug (e.g., overdraft, nsf, monthly_maintenance). When set, returns that category's detail instead of the list.",
            example: "overdraft",
          },
          { $ref: "#/components/parameters/FormatParam" },
        ],
        responses: {
          "200": {
            description: "Fee category list, or one category's detail when `category` is set",
            content: {
              "application/json": {
                schema: {
                  oneOf: [
                    {
                      type: "object",
                      required: ["total", "data"],
                      properties: {
                        total: { type: "integer", example: 50 },
                        data: {
                          type: "array",
                          items: { $ref: "#/components/schemas/FeeSummary" },
                        },
                      },
                    },
                    { $ref: "#/components/schemas/FeeCategoryDetail" },
                  ],
                },
              },
              "text/csv": {
                schema: { type: "string" },
              },
            },
          },
          "304": { $ref: "#/components/responses/NotModified" },
          "400": { $ref: "#/components/responses/BadRequest" },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "403": { $ref: "#/components/responses/PlanRequired" },
          "429": { $ref: "#/components/responses/RateLimited" },
          "503": { $ref: "#/components/responses/Unavailable" },
          "404": {
            description: "Category not found",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Error" },
              },
            },
          },
        },
      },
    },
    "/index": {
      get: {
        operationId: "getFeeIndex",
        summary: "National & peer fee index",
        description:
          "Returns the national fee index. Covers the top 50 public fee types. Apply filters for peer benchmarking by state, charter type, Fed district or asset-size tier. Includes maturity indicators and bank/CU counts.",
        tags: ["Index"],
        parameters: [
          {
            name: "state",
            in: "query",
            schema: { type: "string" },
            description: "Two-letter state code (e.g., CA, TX, NY)",
            example: "CA",
          },
          {
            name: "charter",
            in: "query",
            schema: {
              type: "string",
              enum: ["bank", "credit_union"],
            },
            description: "Filter by charter type",
          },
          {
            name: "district",
            in: "query",
            schema: { type: "string" },
            description:
              "Fed district number(s), comma-separated (1-12). Example: 7 or 2,7,12",
            example: "7",
          },
          { $ref: "#/components/parameters/AssetTierParam" },
          { $ref: "#/components/parameters/FormatParam" },
        ],
        responses: {
          "200": {
            description: "Fee index entries",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    scope: {
                      type: "string",
                      enum: ["national", "filtered"],
                    },
                    filters: {
                      type: "object",
                      properties: {
                        state: {
                          type: "string",
                          nullable: true,
                        },
                        charter: {
                          type: "string",
                          nullable: true,
                        },
                        district: {
                          type: "string",
                          nullable: true,
                        },
                        asset_tier: {
                          type: "string",
                          nullable: true,
                        },
                      },
                    },
                    total: { type: "integer" },
                    data: {
                      type: "array",
                      items: {
                        $ref: "#/components/schemas/IndexEntry",
                      },
                    },
                  },
                },
              },
              "text/csv": {
                schema: { type: "string" },
              },
            },
          },
          "304": { $ref: "#/components/responses/NotModified" },
          "400": { $ref: "#/components/responses/BadRequest" },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "403": { $ref: "#/components/responses/PlanRequired" },
          "429": { $ref: "#/components/responses/RateLimited" },
          "503": { $ref: "#/components/responses/Unavailable" },
        },
      },
    },
    "/institutions": {
      get: {
        operationId: "listInstitutions",
        summary: "List institutions",
        description:
          `Paginated list of financial institutions. Filter by state, charter, asset_tier, city or has_fees; search by name with q; rank by one fee with fee_category and sort. Maximum 200 results per page. Pass \`id\` for one institution's profile with fees, call reports and complaints (${PAID_ACCESS}); add view=benchmark for its fees beside peer medians (also as CSV with format=csv; a category where it states several different fees has a null amount, with amount_low, amount_high and each fee by name) or view=regulatory_watch for local competitor enforcement records, fees of regulatory interest and tracked rule changes (a fee tie there likewise has a null amount, with amount_low and amount_high, when it states several different fees). view=fees lists published fees one row each and does not take q, fee_category, asset_tier, city or has_fees=true; a Hamilton key must pass id with it, and rows across every institution need an Enterprise key (code enterprise_required). A Hamilton key reads fees for up to ${PRO_INSTITUTIONS_PER_MONTH} different institutions a month (code institution_limit), and a fee_category ranking is national (no state, charter or q) and lists its first ${PRO_RANK_DEPTH} institutions.`,
        tags: ["Institutions"],
        parameters: [
          {
            name: "id",
            in: "query",
            required: false,
            schema: { type: "integer" },
            description: "Institution ID. When set, returns that institution's detail instead of the list.",
            example: 123,
          },
          {
            name: "state",
            in: "query",
            schema: { type: "string" },
            description: "Two-letter state code",
            example: "NY",
          },
          {
            name: "charter",
            in: "query",
            schema: {
              type: "string",
              enum: ["bank", "credit_union"],
            },
            description: "Filter by charter type",
          },
          {
            name: "has_fees",
            in: "query",
            schema: { type: "string", enum: ["true", "false"] },
            description: "Only institutions with at least one published fee (not applied with q)",
          },
          {
            name: "q",
            in: "query",
            schema: { type: "string", minLength: 2, maxLength: 100 },
            description:
              "Search by institution name, e.g. JPMorgan Chase. Institutions with published fees sort first; fed_district is null in name-search results.",
          },
          {
            name: "fee_category",
            in: "query",
            schema: { type: "string" },
            description:
              `Rank institutions by one fee (${PAID_ACCESS}), e.g. overdraft. Each row gains fee_amount: the institution's lowest published amount, or null when it has none (those sort last). Combines with state, charter and q.`,
            example: "overdraft",
          },
          {
            name: "sort",
            in: "query",
            schema: { type: "string", enum: ["highest", "lowest"], default: "highest" },
            description: "Ranking order with fee_category",
          },
          { $ref: "#/components/parameters/AssetTierParam" },
          {
            name: "city",
            in: "query",
            schema: { type: "string", maxLength: 80 },
            description: "Exact city name, case-insensitive (list only, not with q or fee_category)",
            example: "Austin",
          },
          {
            name: "quarters",
            in: "query",
            schema: { type: "integer", default: 8, minimum: 1, maximum: 66 },
            description: "With id: how many call report quarters to return, newest first (back to 2010)",
          },
          {
            name: "view",
            in: "query",
            schema: { type: "string", enum: ["detail", "benchmark", "regulatory_watch", "fees"], default: "detail" },
            description:
              `detail (default), benchmark and regulatory_watch need id. fees (${PAID_ACCESS}) lists published dollar fees one row each, oldest publish first and then by fee_id, optionally for one id, state or charter, and takes updated_since.`,
          },
          {
            name: "updated_since",
            in: "query",
            schema: { $ref: "#/components/schemas/UpdatedSinceInput" },
            description:
              "ISO 8601 date or date-time (a date, or a time with no zone, is read as UTC). With view=fees, only fees published at or after it. With id on the detail view, fees and rate_fees keep only those published at or after it. Rows published at exactly that time come back again, so match on fee_id. A fee taken down drops out rather than appearing as a change.",
            example: "2026-10-01T00:00:00Z",
          },
          {
            name: "page",
            in: "query",
            schema: {
              type: "integer",
              default: 1,
              minimum: 1,
            },
            description: "Page number",
          },
          {
            name: "limit",
            in: "query",
            schema: {
              type: "integer",
              default: 50,
              minimum: 1,
              maximum: 200,
            },
            description: "Results per page",
          },
          { $ref: "#/components/parameters/FormatParam" },
        ],
        responses: {
          "200": {
            description: "Paginated institution list, published fee rows, or institution detail, benchmark or regulatory watch according to id and view",
            content: {
              "text/csv": { schema: { type: "string" }, description: "view=benchmark with format=csv" },
              "application/json": {
                schema: {
                  oneOf: [
                    {
                      type: "object",
                      required: ["total", "page", "page_size", "pages", "has_more", "data"],
                      // The fee-row feed has the same pagination envelope, including when empty.
                      not: { required: ["view"] },
                      properties: {
                        total: { type: "integer" },
                        page: { type: "integer" },
                        page_size: { type: "integer" },
                        pages: { type: "integer" },
                        has_more: { type: "boolean", description: "True when a later page exists" },
                        data: {
                          type: "array",
                          items: {
                            $ref: "#/components/schemas/InstitutionSummary",
                          },
                        },
                      },
                    },
                    { $ref: "#/components/schemas/InstitutionDetail" },
                    { $ref: "#/components/schemas/InstitutionBenchmark" },
                    { $ref: "#/components/schemas/InstitutionRegulatoryWatch" },
                    {
                      type: "object",
                      description: "view=fees: published dollar fees, oldest publish first, then by fee_id",
                      required: ["view", "total", "page", "page_size", "pages", "has_more", "data"],
                      properties: {
                        view: { type: "string", enum: ["fees"] },
                        updated_since: { type: "string", format: "date-time", nullable: true },
                        note: { type: "string" },
                        total: { type: "integer" },
                        page: { type: "integer" },
                        page_size: { type: "integer" },
                        pages: { type: "integer" },
                        has_more: { type: "boolean" },
                        data: { type: "array", items: { $ref: "#/components/schemas/FeeRow" } },
                        attribution: { $ref: "#/components/schemas/Attribution" },
                      },
                    },
                  ],
                },
              },
            },
          },
          "304": { $ref: "#/components/responses/NotModified" },
          "400": { $ref: "#/components/responses/BadRequest" },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "403": { $ref: "#/components/responses/PlanRequired" },
          "429": { $ref: "#/components/responses/RateLimited" },
          "503": { $ref: "#/components/responses/Unavailable" },
          "404": {
            description: "Institution not found",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Error" },
              },
            },
          },
        },
      },
    },
    "/revenue": {
      get: {
        operationId: "getRevenueTrend",
        summary: "Market-wide fee revenue by quarter",
        description:
          `Call-report fee income in thousands of US dollars per quarter, newest first. Without source, the response keeps its original shape: one row per quarter (view=districts: per quarter and Fed district) whose service_charges, institutions, bank_service_charges and credit_union_service_charges are deprecated because they combine FDIC bank deposit service charges with NCUA broader credit-union fee income, two different measures. Use each row's by_regulator array instead, which gives each regulator's own figure, and financial_groups, which dates each regulator by its own newest filing. With source=fdic or source=ncua, data holds only that regulator's rows, each naming its source and measure. ${PAID_ACCESS}.`,
        tags: ["Revenue"],
        parameters: [
          {
            name: "view",
            in: "query",
            schema: { type: "string", enum: ["national", "districts"], default: "national" },
          },
          {
            name: "quarters",
            in: "query",
            schema: { type: "integer", default: 8, minimum: 1, maximum: 66 },
            description: "Quarters to return per regulator, back to 2010",
          },
          {
            name: "source",
            in: "query",
            schema: { type: "string", enum: ["fdic", "ncua"] },
            description: "One regulator only: data then holds only that regulator's source-qualified rows. Default: the original combined rows, each with by_regulator",
          },
        ],
        responses: {
          "200": {
            description: "Quarterly call-report fee income",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    view: { type: "string" },
                    units: { type: "string" },
                    financial_groups: {
                      type: "array",
                      description: "One entry per regulator (only the requested one with source), with its measure and its own newest quarter",
                      items: {
                        type: "object",
                        properties: {
                          source: { type: "string", enum: ["fdic", "ncua"] },
                          charter_type: { type: "string", enum: ["bank", "credit_union"] },
                          publisher: { type: "string" },
                          measure: { type: "string", enum: ["deposit_service_charge_income", "broad_credit_union_fee_income"] },
                          definition: { type: "string" },
                          unit: { type: "string", example: "thousands of dollars" },
                          period_basis: { type: "string", example: "standalone_quarter" },
                          source_period_basis: { type: "string", enum: ["standalone_quarter", "year_to_date"] },
                          status: { type: "string", enum: ["reported", "unavailable"] },
                          latest_quarter: { type: "string", nullable: true, example: "2026-Q1" },
                          latest_quarter_end: { type: "string", format: "date", nullable: true },
                          quarters_returned: { type: "integer" },
                        },
                      },
                    },
                    data: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          quarter: { type: "string", example: "2026-Q1" },
                          fed_district: { type: "integer", description: "districts view only" },
                          service_charges: {
                            type: "number",
                            description: "Thousands of dollars. Without source: deprecated, because it adds FDIC bank deposit service charges to NCUA broader credit-union fee income, two different measures; use by_regulator. With source: that regulator's measure only",
                          },
                          bank_service_charges: {
                            type: "number",
                            deprecated: true,
                            description: "Default national view only. Deprecated: FDIC bank deposit service charges, kept for compatibility; use by_regulator",
                          },
                          credit_union_service_charges: {
                            type: "number",
                            deprecated: true,
                            description: "Default national view only. Deprecated: NCUA broader credit-union fee income (not deposit service charges alone), kept for compatibility; use by_regulator",
                          },
                          institutions: {
                            type: "integer",
                            description: "Filers with positive income that quarter. Without source: deprecated, because it counts banks and credit unions together; use by_regulator",
                          },
                          yoy_change_pct: { type: "number", nullable: true, description: "national view only" },
                          by_regulator: {
                            type: "array",
                            description: "Default response only: each regulator's own figure for this row's quarter (and district). Never add these together",
                            items: {
                              type: "object",
                              properties: {
                                source: { type: "string", enum: ["fdic", "ncua"] },
                                charter_type: { type: "string", enum: ["bank", "credit_union"] },
                                measure: { type: "string", enum: ["deposit_service_charge_income", "broad_credit_union_fee_income"] },
                                quarter_end: { type: "string", format: "date", nullable: true, example: "2026-03-31" },
                                service_charges: { type: "number", description: "Thousands of dollars, this regulator's measure only" },
                                institutions: { type: "integer", description: "This regulator's filers with positive income that quarter" },
                              },
                            },
                          },
                          source: { type: "string", enum: ["fdic", "ncua"], description: "source requests only" },
                          charter_type: { type: "string", enum: ["bank", "credit_union"], description: "source requests only" },
                          measure: {
                            type: "string",
                            enum: ["deposit_service_charge_income", "broad_credit_union_fee_income"],
                            description: "source requests only",
                          },
                          quarter_end: { type: "string", format: "date", nullable: true, example: "2026-03-31", description: "source requests only" },
                        },
                      },
                    },
                    attribution: { $ref: "#/components/schemas/Attribution" },
                  },
                },
              },
            },
          },
          "304": { $ref: "#/components/responses/NotModified" },
          "400": { $ref: "#/components/responses/BadRequest" },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "403": { $ref: "#/components/responses/PlanRequired" },
          "429": { $ref: "#/components/responses/RateLimited" },
          "503": { $ref: "#/components/responses/Unavailable" },
        },
      },
    },
    "/fee-changes": {
      get: {
        operationId: "getFeeChanges",
        summary: "Detected fee changes",
        description:
          `Fee changes our monitoring detected when an institution's published schedule changed between reads, newest first, at most 200. Coverage is still small and growing. ${PAID_ACCESS}.`,
        tags: ["Fees"],
        parameters: [
          {
            name: "days",
            in: "query",
            schema: { type: "integer", default: 90, minimum: 1, maximum: 365 },
          },
          {
            name: "category",
            in: "query",
            schema: { type: "string" },
            description: "Fee category key, e.g. overdraft",
          },
        ],
        responses: {
          "200": {
            description: "Detected fee changes",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    days: { type: "integer" },
                    category: { type: "string", nullable: true },
                    note: { type: "string" },
                    count: { type: "integer" },
                    data: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          institution_id: { type: "integer" },
                          institution_name: { type: "string" },
                          category: { type: "string" },
                          display_name: { type: "string" },
                          previous_amount: { type: "number", nullable: true },
                          new_amount: { type: "number", nullable: true },
                          change: { type: "string" },
                          detected_at: { type: "string", format: "date-time" },
                        },
                      },
                    },
                    attribution: { $ref: "#/components/schemas/Attribution" },
                  },
                },
              },
            },
          },
          "304": { $ref: "#/components/responses/NotModified" },
          "400": { $ref: "#/components/responses/BadRequest" },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "403": { $ref: "#/components/responses/PlanRequired" },
          "429": { $ref: "#/components/responses/RateLimited" },
          "503": { $ref: "#/components/responses/Unavailable" },
        },
      },
    },
    "/branches": {
      get: {
        operationId: "getBranches",
        summary: "Branch locations",
        description:
          `Bank branches from the FDIC Summary of Deposits (latest survey year, with deposits) and credit union branches from NCUA (no deposits; coordinates added over time), with address and latitude/longitude. Give institution_id for one institution, or state (optionally with city or zip) for an area. ${PAID_ACCESS}.`,
        tags: ["Branches"],
        parameters: [
          { name: "institution_id", in: "query", schema: { type: "integer", minimum: 1 } },
          { name: "state", in: "query", schema: { type: "string", pattern: "^[A-Za-z]{2}$" } },
          { name: "city", in: "query", schema: { type: "string", maxLength: 80 }, description: "Exact city name, with state" },
          { name: "zip", in: "query", schema: { type: "string", pattern: "^\\d{5}$" }, description: "Five-digit ZIP, with state" },
          { name: "page", in: "query", schema: { type: "integer", default: 1, minimum: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 100, minimum: 1, maximum: 500 } },
        ],
        responses: {
          "200": {
            description: "Branches, largest deposits first",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    sod_year: { type: "integer", nullable: true },
                    note: { type: "string" },
                    total: { type: "integer" },
                    page: { type: "integer" },
                    page_size: { type: "integer" },
                    pages: { type: "integer" },
                    has_more: { type: "boolean" },
                    data: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          source: { type: "string", enum: ["fdic_sod", "ncua"] },
                          institution_id: { type: "integer", nullable: true },
                          institution_name: { type: "string", nullable: true },
                          branch_name: { type: "string", nullable: true },
                          is_main_office: { type: "boolean" },
                          address: { type: "string", nullable: true },
                          city: { type: "string", nullable: true },
                          state: { type: "string", nullable: true },
                          zip: { type: "string", nullable: true },
                          county_fips: { type: "integer", nullable: true },
                          county_name: { type: "string", nullable: true },
                          msa_name: { type: "string", nullable: true },
                          latitude: { type: "number", nullable: true },
                          longitude: { type: "number", nullable: true },
                          deposits: { type: "number", nullable: true, description: "Whole US dollars; null for credit unions" },
                        },
                      },
                    },
                    attribution: { $ref: "#/components/schemas/Attribution" },
                  },
                },
              },
            },
          },
          "304": { $ref: "#/components/responses/NotModified" },
          "400": { $ref: "#/components/responses/BadRequest" },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "403": { $ref: "#/components/responses/PlanRequired" },
          "429": { $ref: "#/components/responses/RateLimited" },
          "503": { $ref: "#/components/responses/Unavailable" },
        },
      },
    },
    "/market": {
      get: {
        operationId: "getLocalMarket",
        summary: "Local market competitors",
        description:
          `Who competes in an institution's local market: the counties holding most of its deposits (or its headquarters city's counties for credit unions), with each competitor's deposits there and deposit share. Credit unions have no deposit figure, so their share is null. ${PAID_ACCESS}.`,
        tags: ["Branches"],
        parameters: [{ name: "institution_id", in: "query", required: true, schema: { type: "integer", minimum: 1 } }],
        responses: {
          "200": {
            description: "Market members, largest deposits first",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    institution_id: { type: "integer" },
                    basis: { type: "string", enum: ["branch_counties", "hq_city"] },
                    places: { type: "array", items: { type: "string" } },
                    sod_year: { type: "integer" },
                    note: { type: "string" },
                    competitor_count: { type: "integer" },
                    total_market_deposits: { type: "number" },
                    data: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          institution_id: { type: "integer" },
                          name: { type: "string" },
                          city: { type: "string", nullable: true },
                          state: { type: "string", nullable: true },
                          charter_type: { type: "string", nullable: true },
                          is_subject: { type: "boolean" },
                          market_deposits: { type: "number", nullable: true },
                          deposit_share_pct: { type: "number", nullable: true },
                        },
                      },
                    },
                    attribution: { $ref: "#/components/schemas/Attribution" },
                  },
                },
              },
            },
          },
          "304": { $ref: "#/components/responses/NotModified" },
          "400": { $ref: "#/components/responses/BadRequest" },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "403": { $ref: "#/components/responses/PlanRequired" },
          "404": {
            description: "No local market on file for that institution (code not_found)",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
          },
          "429": { $ref: "#/components/responses/RateLimited" },
          "503": { $ref: "#/components/responses/Unavailable" },
        },
      },
    },
    "/hamilton-context": {
      get: {
        operationId: "getHamiltonContext",
        summary: "Saved Hamilton institution and peer sets",
        description: `Returns the subscriber key holder's saved institution, the current account institution when no saved institution is available, and authorized personal or workspace peer sets. Requires a subscriber-holder-linked key on the Hamilton ${API_PLANS_LABEL}, or a paid signed-in session. Generic partner keys return 403 account_context_required because they have no personal account mapping. No query parameters. Responses are private and never cached.`,
        tags: ["Institutions"],
        parameters: [],
        responses: {
          "200": {
            description: "The authenticated holder's saved Hamilton defaults; institution and active_peer_set_id may be null.",
            headers: {
              "Cache-Control": { schema: { type: "string", enum: ["private, no-store"] }, description: "Personal account context must not be stored or reused from a cache." },
            },
            content: { "application/json": { schema: { $ref: "#/components/schemas/HamiltonContext" } } },
          },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "403": { $ref: "#/components/responses/AccountContextRequired" },
          "429": { $ref: "#/components/responses/RateLimited" },
          "503": { $ref: "#/components/responses/ContextUnavailable" },
        },
      },
    },
    "/peers": {
      get: {
        operationId: "getPeerComparison",
        summary: "Fees against peers",
        description:
          `For each fee category where an institution publishes a dollar amount: its amount, the peers' median and 25th to 75th percentiles, how many peers publish the fee, and the institution's percentile among them. With a subscriber-holder-linked key or a paid signed-in session, omitted institution and peer defaults may come from saved Hamilton context. Explicit peer_ids or peer-group parameters bypass saved peer defaults. A selected saved_peer_set_id must be authorized for the holder and cannot be combined with explicit peers or peer-group parameters. Set use_saved_context=false to disable automatic institution and peer defaults; an explicit authorized saved_peer_set_id remains available. Without saved peers, peers default to the institution's charter type, asset-size tier and Fed district. Only given peer-group parameters apply, and same means the institution's own value. The response context records each selection's source; peer_group.basis remains chosen, defined or default, and its label names the saved group when one is used. One value per institution, from sourced consumer-facing rows; median, percentiles and placement are left out when fewer than ${MIN_INSTITUTIONS_FOR_MEDIAN} peers publish the fee. Fees stated as a rate are listed in rate_fees and never compared with dollar amounts. ${PAID_ACCESS}.`,
        tags: ["Institutions"],
        parameters: [
          { name: "institution_id", in: "query", schema: { type: "integer", minimum: 1 }, description: "Institution ID. May be omitted when saved Hamilton or current account context supplies an institution; otherwise returns 400 invalid_parameter." },
          { name: "saved_peer_set_id", in: "query", schema: { type: "integer", minimum: 1 }, description: "An authorized saved personal or workspace peer set. Cannot be combined with peer_ids or peer-group parameters. A missing or unauthorized saved set returns 404 not_found. A saved set built on the wider Hamilton dimensions (asset-size range, regulator, credit union charter, holding company) is stated and compared as its exact member institutions (filters.institution_ids); when none currently meet them, the comparison returns 404 not_found rather than a wider group. Generic partner keys return 403 account_context_required." },
          { name: "use_saved_context", in: "query", schema: { type: "boolean", default: true }, description: "Use saved institution and active peer defaults when no explicit value is provided. false disables automatic defaults; it does not block an explicitly requested authorized saved_peer_set_id." },
          {
            name: "peer_ids",
            in: "query",
            schema: { type: "string", pattern: "^\\d+(,\\d+)*$" },
            description: "Up to 25 institution ids, comma-separated, to compare against instead of the default peers.",
            example: "12,48,301",
          },
          ...PEER_GROUP_PARAMS.map((p) => ({ name: p.name, in: "query", schema: { type: "string" }, description: p.description, example: p.example })),
        ],
        responses: {
          "200": {
            description: "The institution's fees against its peers",
            headers: {
              "Cache-Control": { schema: { type: "string", enum: ["private, max-age=300", "private, no-store"] }, description: "Saved-context comparisons use private, no-store. Fully explicit/default comparisons can use the normal private data cache." },
              ETag: { schema: { type: "string" }, description: "Only on cacheable comparisons; omitted when saved context is enabled for a mapped holder or an explicit saved set is used." },
            },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["institution", "peer_group", "min_peers", "categories", "rate_fees", "context", "note", "attribution"],
                  properties: {
                    institution: {
                      type: "object",
                      properties: {
                        id: { type: "integer" },
                        name: { type: "string" },
                        state: { type: "string", nullable: true },
                        charter_type: { type: "string", nullable: true },
                        asset_tier: { type: "string", nullable: true },
                        fed_district: { type: "integer", nullable: true },
                      },
                    },
                    peer_group: {
                      type: "object",
                      properties: {
                        basis: { type: "string", enum: ["default", "chosen", "defined"] },
                        label: { type: "string", example: "Banks with $300M to $1B in assets in the Dallas Fed district" },
                        definition: {
                          type: "object",
                          nullable: true,
                          description: "The dimensions the group was built from, with same filled in. Null when peer_ids named the group.",
                          additionalProperties: true,
                        },
                        market: {
                          type: "object",
                          nullable: true,
                          properties: { code: { type: "integer" }, name: { type: "string" } },
                        },
                        peer_ids: { type: "array", nullable: true, items: { type: "integer" } },
                        peers_with_fees: { type: "integer", description: "Peers with at least one published dollar fee in the compared categories." },
                      },
                    },
                    min_peers: { type: "integer", example: MIN_INSTITUTIONS_FOR_MEDIAN },
                    categories: { type: "array", items: { $ref: "#/components/schemas/PeerCategory" } },
                    rate_fees: {
                      type: "array",
                      description: "The institution's fees stated as a rate, listed apart and not compared.",
                      items: {
                        type: "object",
                        properties: {
                          category: { type: "string", nullable: true },
                          display_name: { type: "string", nullable: true },
                          fee_name: { type: "string" },
                          rate_percent: { type: "number" },
                          rate_min_amount: { type: "number", nullable: true },
                          rate_max_amount: { type: "number", nullable: true },
                          rate_basis: { type: "string", nullable: true },
                          rate_terms: { type: "string" },
                          source_url: { type: "string", nullable: true },
                        },
                      },
                    },
                    context: { $ref: "#/components/schemas/PeerComparisonContext" },
                    note: { type: "string" },
                    attribution: { $ref: "#/components/schemas/Attribution" },
                  },
                },
              },
            },
          },
          "304": { $ref: "#/components/responses/NotModified" },
          "400": { $ref: "#/components/responses/BadRequest" },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "403": { $ref: "#/components/responses/AccountContextRequired" },
          "404": {
            description: "Institution not found, or the saved peer set is missing or not authorized for this holder (code not_found). Missing and unauthorized saved sets return the same error.",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
          },
          "429": { $ref: "#/components/responses/RateLimited" },
          "503": { $ref: "#/components/responses/ContextUnavailable" },
        },
      },
    },
    "/rate-fees": {
      get: {
        operationId: "listRateFees",
        summary: "Fees stated as a rate",
        description:
          `Published fees each institution states as a percentage (for example 3% of the transaction), from its own fee schedule, with any dollar minimum or maximum. Kept apart from dollar fees and never included in dollar medians. Ordered by publish date, then id. ${PAID_ACCESS}. A Hamilton key must pass institution_id and counts toward its ${PRO_INSTITUTIONS_PER_MONTH} institutions a month; rows across every institution need an Enterprise key (code enterprise_required).`,
        tags: ["Fees"],
        parameters: [
          { name: "institution_id", in: "query", schema: { type: "integer", minimum: 1 } },
          { name: "state", in: "query", schema: { type: "string", pattern: "^[A-Za-z]{2}$" } },
          { name: "category", in: "query", schema: { type: "string" }, example: "card_foreign_txn" },
          { name: "charter", in: "query", schema: { type: "string", enum: ["bank", "credit_union"] } },
          {
            name: "updated_since",
            in: "query",
            schema: { $ref: "#/components/schemas/UpdatedSinceInput" },
            description: "ISO 8601 date or date-time; dates and times without a zone are UTC. Only fees published at or after it.",
          },
          { name: "page", in: "query", schema: { type: "integer", default: 1, minimum: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 100, minimum: 1, maximum: 500 } },
        ],
        responses: {
          "200": {
            description: "Rate fees, oldest publish first",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    note: { type: "string" },
                    updated_since: { type: "string", format: "date-time", nullable: true },
                    total: { type: "integer" },
                    page: { type: "integer" },
                    page_size: { type: "integer" },
                    pages: { type: "integer" },
                    has_more: { type: "boolean" },
                    data: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          id: { type: "integer" },
                          institution_id: { type: "integer" },
                          institution_name: { type: "string" },
                          state: { type: "string", nullable: true },
                          charter_type: { type: "string", nullable: true },
                          fee_name: { type: "string", description: FEE_NAME },
                          name_is_category_fallback: { type: "boolean", description: NAME_IS_CATEGORY_FALLBACK },
                          category: { type: "string", nullable: true },
                          display_name: { type: "string", nullable: true },
                          rate_percent: { type: "number", example: 3, description: "The rate in percent: 3 means 3%." },
                          rate_min_amount: { type: "number", nullable: true, description: "Dollar floor, when the schedule states one." },
                          rate_max_amount: { type: "number", nullable: true, description: "Dollar cap, when the schedule states one." },
                          rate_basis: { type: "string", nullable: true, example: "transaction" },
                          rate_terms: { type: "string", example: "3% of the transaction" },
                          frequency: { type: "string", nullable: true },
                          conditions: { type: "string", nullable: true },
                          source_url: { type: "string", nullable: true },
                          published_at: { type: "string", format: "date-time", nullable: true },
                        },
                      },
                    },
                    attribution: { $ref: "#/components/schemas/Attribution" },
                  },
                },
              },
            },
          },
          "304": { $ref: "#/components/responses/NotModified" },
          "400": { $ref: "#/components/responses/BadRequest" },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "403": { $ref: "#/components/responses/PlanRequired" },
          "429": { $ref: "#/components/responses/RateLimited" },
          "503": { $ref: "#/components/responses/Unavailable" },
        },
      },
    },
  },
  tags: [
    {
      name: "Fees",
      description:
        "Fee category data -- national medians, percentiles, and segmented breakdowns.",
    },
    {
      name: "Index",
      description:
        "National and peer fee index -- the benchmark for U.S. financial institution fees.",
    },
    {
      name: "Institutions",
      description:
        "Institution profiles and their individual fee schedules.",
    },
    {
      name: "Revenue",
      description: "Market-wide deposit service-charge income from FDIC and NCUA call reports.",
    },
    {
      name: "Branches",
      description: "Bank and credit union branch locations, and local market competitors.",
    },
  ],
  "x-rateLimit": {
    description: `One monthly allowance per plan, shared by every key on it and across all endpoints: Hamilton subscriber keys on the ${API_PLANS_LABEL} get ${API_MONTHLY_CALLS_LABEL} calls a month. Partner keys issued with an unlimited allowance omit X-RateLimit-Limit and X-RateLimit-Remaining. There are no self-serve free keys. Each plan can also make at most ${BURST_CALLS_PER_MINUTE} calls a minute (unlimited partner keys exempt); past that, calls return 429 burst_limited with a Retry-After header in seconds, and a refused call does not use monthly allowance.`,
    headers: {
      "X-RateLimit-Limit": "Maximum requests allowed in the current monthly window",
      "X-RateLimit-Remaining": "Requests remaining in the current monthly window",
      "X-RateLimit-Reset": "ISO 8601 UTC time when the monthly window resets",
      "Retry-After": "On 429 burst_limited: seconds until the next minute. On 503 rate_limit_unavailable: seconds to wait before retrying.",
    },
  },
  "x-caching": {
    description:
      "Successful JSON and CSV data responses carry Cache-Control: private, max-age=300 and a weak ETag. Send the ETag back in If-None-Match to get 304 Not Modified with no body when the data has not changed. A 304 still counts against the per-minute and monthly allowances. /hamilton-context and personalized /peers responses instead use Cache-Control: private, no-store with no ETag or 304. On /peers this applies when saved context is enabled for a mapped holder or an explicit saved set is used. Errors are not cached.",
  },
};

async function handleGET() {
  return NextResponse.json(spec, {
    headers: {
      "Cache-Control": "public, max-age=3600",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export const GET = withApiRoutePolicy("api.v1.openapi", "GET", handleGET);
