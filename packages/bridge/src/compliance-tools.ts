import type { McpCallResult, McpToolDefinition } from "./types.js";

const EU_VAT_REGEX = /^[A-Z]{2}[A-Z0-9]{2,12}$/;

const SANCTIONED_ENTITIES = new Set([
  "shadow shell llc",
  "phantom holdings ltd",
  "crimson embargo corp",
]);

const HIGH_RISK_JURISDICTIONS = new Set(["KP", "IR", "SY"]);

export const COMPLIANCE_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "validate_vat_format",
    description:
      "Validate European VAT registration format, country prefix, and structural checksum readiness.",
    inputSchema: {
      type: "object",
      properties: {
        vatId: { type: "string", description: "EU VAT ID such as DE123456789" },
        country: { type: "string", description: "ISO 3166-1 alpha-2 country code" },
      },
      required: ["vatId"],
    },
  },
  {
    name: "check_vendor_sanctions",
    description:
      "Screen a vendor name and jurisdiction against sanctions lists and high-risk flags.",
    inputSchema: {
      type: "object",
      properties: {
        vendorName: { type: "string" },
        country: { type: "string" },
      },
      required: ["vendorName"],
    },
  },
  {
    name: "audit_contract_clauses",
    description:
      "Evaluate vendor contract value, DPA readiness, and GDPR processing requirements.",
    inputSchema: {
      type: "object",
      properties: {
        vendorName: { type: "string" },
        contractValueEur: { type: "number" },
        includesPersonalData: { type: "boolean" },
      },
      required: ["vendorName", "contractValueEur"],
    },
  },
];

export function executeComplianceMcpTool(
  name: string,
  args: Record<string, unknown>
): McpCallResult {
  if (name === "validate_vat_format") {
    const rawVat = String(args.vatId ?? "").trim().toUpperCase().replace(/[\s.-]/g, "");
    const country = String(args.country ?? rawVat.slice(0, 2)).toUpperCase();
    const formatValid = EU_VAT_REGEX.test(rawVat);
    const countryMatches = !args.country || rawVat.startsWith(country);

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            tool: "validate_vat_format",
            vatId: rawVat || null,
            country,
            valid: formatValid && countryMatches,
            reason: !rawVat
              ? "Missing VAT identifier"
              : !formatValid
                ? "VAT identifier does not match EU format"
                : !countryMatches
                  ? `VAT prefix does not match country ${country}`
                  : "VAT structure verified",
          }),
        },
      ],
      isError: false,
    };
  }

  if (name === "check_vendor_sanctions") {
    const vendorName = String(args.vendorName ?? "").trim();
    const country = String(args.country ?? "DE").trim().toUpperCase();
    const normalized = vendorName.toLowerCase();
    const entityMatch = SANCTIONED_ENTITIES.has(normalized);
    const jurisdictionFlag = HIGH_RISK_JURISDICTIONS.has(country);
    const cleared = vendorName.length > 0 && !entityMatch && !jurisdictionFlag;

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            tool: "check_vendor_sanctions",
            vendorName,
            country,
            cleared,
            riskLevel: entityMatch || jurisdictionFlag ? "high" : "low",
            findings: cleared
              ? []
              : [
                  ...(entityMatch ? ["Matched restricted entity list"] : []),
                  ...(jurisdictionFlag ? [`High-risk jurisdiction: ${country}`] : []),
                ],
          }),
        },
      ],
      isError: false,
    };
  }

  if (name === "audit_contract_clauses") {
    const vendorName = String(args.vendorName ?? "Unknown Vendor");
    const contractValueEur = Number(args.contractValueEur ?? 0);
    const includesPersonalData = Boolean(args.includesPersonalData ?? true);
    const requiredClauses = ["Standard Contractual Clauses", "Liability Cap Verification"];
    if (includesPersonalData) {
      requiredClauses.push("GDPR Article 28 Data Processing Addendum");
    }
    if (contractValueEur >= 10_000) {
      requiredClauses.push("Executive Finance Sign-Off");
    }

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            tool: "audit_contract_clauses",
            vendorName,
            contractValueEur,
            requiresExecutiveReview: contractValueEur >= 10_000,
            requiredClauses,
          }),
        },
      ],
      isError: false,
    };
  }

  return {
    content: [{ type: "text", text: `Unknown MCP tool: ${name}` }],
    isError: true,
  };
}
