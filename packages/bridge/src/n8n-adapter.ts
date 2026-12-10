import { signWebhookPayload } from "@a2amesh/auth";
import type { AgentSkill, Artifact, Message } from "@a2amesh/protocol";
import { PeerCircuitBreaker } from "./circuit-breaker.js";
import { executeComplianceMcpTool } from "./compliance-tools.js";
import type { N8nWorkflowTargetConfig } from "./types.js";

export interface N8nExecutionResult {
  outcome: "completed" | "input-required" | "failed";
  prompt?: string;
  requiredFields?: string[];
  pendingData?: Record<string, unknown>;
  artifact?: Artifact;
  summaryText: string;
}

function extractMessageData(message: Message): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const part of message.parts) {
    if (part.type === "data") {
      Object.assign(data, part.data);
    } else if (part.type === "text") {
      const trimmed = part.text.trim();
      if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
        try {
          Object.assign(data, JSON.parse(trimmed) as Record<string, unknown>);
          continue;
        } catch {
          // ignore
        }
      }
      data.rawText = trimmed;
      const vat = trimmed.match(/\b([A-Z]{2}[A-Z0-9]{4,12})\b/);
      if (vat && !data.vatId) data.vatId = vat[1];
      const eur = trimmed.match(/(\d[\d,._]*)\s*(?:EUR|eur)/);
      if (eur && !data.contractValueEur) {
        data.contractValueEur = Number(eur[1].replace(/[,_]/g, ""));
      }
    }
  }
  return data;
}

/**
 * Bridges n8n webhook workflows into A2A skills, mapping HITL pauses to A2A `input-required`.
 */
export class N8nA2ABridge {
  private readonly breakers = new Map<string, PeerCircuitBreaker>();
  private readonly workflows = new Map<string, N8nWorkflowTargetConfig>();

  constructor(configs: N8nWorkflowTargetConfig[]) {
    for (const wf of configs) {
      this.workflows.set(wf.id, wf);
      this.breakers.set(wf.id, new PeerCircuitBreaker());
    }
  }

  public listSkills(): AgentSkill[] {
    return Array.from(this.workflows.values()).map((wf) => ({
      id: `n8n:${wf.id}`,
      name: wf.name,
      description: wf.description,
      tags: ["n8n", "workflow", "hitl", ...(wf.tags ?? [])],
      inputModes: ["application/json", "text/plain"],
      outputModes: ["application/json", "text/plain"],
      ...(wf.requiredScopes?.length ? { requiredScopes: wf.requiredScopes } : {}),
    }));
  }

  public hasSkill(skillId: string): boolean {
    if (!skillId.startsWith("n8n:")) return false;
    return this.workflows.has(skillId.slice(4));
  }

  public async execute(options: {
    skillId: string;
    taskId: string;
    sessionId?: string;
    message: Message;
    priorPendingData?: Record<string, unknown>;
    callbackUrl?: string;
    traceParent?: string;
  }): Promise<N8nExecutionResult> {
    const workflowId = options.skillId.slice(4);
    const wf = this.workflows.get(workflowId);
    if (!wf) {
      return {
        outcome: "failed",
        summaryText: `Unknown n8n workflow '${workflowId}'`,
      };
    }

    const mergedInput: Record<string, unknown> = {
      ...(options.priorPendingData ?? {}),
      ...extractMessageData(options.message),
    };

    if (wf.webhookUrl) {
      return await this.invokeRemoteWebhook(wf, options.taskId, options.sessionId, mergedInput, options.callbackUrl, options.traceParent);
    }

    return this.evaluateLocalWorkflowPolicy(wf, options.taskId, mergedInput);
  }

  private async invokeRemoteWebhook(
    wf: N8nWorkflowTargetConfig,
    taskId: string,
    sessionId: string | undefined,
    input: Record<string, unknown>,
    callbackUrl?: string,
    traceParent?: string
  ): Promise<N8nExecutionResult> {
    const breaker = this.breakers.get(wf.id)!;
    if (!breaker.canExecute()) {
      return {
        outcome: "failed",
        summaryText: `Circuit breaker open for n8n workflow '${wf.id}'`,
      };
    }

    const url = input.approvalDecision && wf.resumeWebhookUrl ? wf.resumeWebhookUrl : wf.webhookUrl!;
    const body = JSON.stringify({
      taskId,
      sessionId,
      correlationId: `a2a-${taskId}`,
      callbackUrl,
      input,
    });

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(traceParent ? { traceparent: traceParent } : {}),
    };
    if (wf.webhookSecret) {
      headers["X-A2A-Webhook-Signature"] = signWebhookPayload(body, wf.webhookSecret);
    }

    try {
      const response = await fetch(url, { method: "POST", headers, body });
      if (!response.ok) {
        breaker.recordFailure();
        return {
          outcome: "failed",
          summaryText: `n8n webhook returned HTTP ${response.status}`,
        };
      }
      breaker.recordSuccess();
      const json = (await response.json()) as {
        status?: string;
        prompt?: string;
        requiredFields?: string[];
        pendingData?: Record<string, unknown>;
        result?: Record<string, unknown>;
        summary?: string;
      };

      if (json.status === "input-required") {
        return {
          outcome: "input-required",
          prompt: json.prompt ?? "Human approval required by n8n workflow.",
          requiredFields: json.requiredFields ?? ["approvalDecision"],
          pendingData: json.pendingData ?? input,
          summaryText: json.prompt ?? "Paused for human review in n8n workflow.",
        };
      }

      if (json.status === "failed") {
        return {
          outcome: "failed",
          summaryText: json.summary ?? "n8n workflow failed.",
        };
      }

      return {
        outcome: "completed",
        summaryText: json.summary ?? `n8n workflow '${wf.name}' completed.`,
        artifact: {
          name: `n8n-${wf.id}-result`,
          description: `Output artifact from n8n workflow '${wf.name}'`,
          parts: [{ type: "data", data: json.result ?? json }],
          lastChunk: true,
        },
      };
    } catch (error) {
      breaker.recordFailure();
      return {
        outcome: "failed",
        summaryText: error instanceof Error ? error.message : "Failed to reach n8n webhook",
      };
    }
  }

  /**
   * Executes deterministic vendor-onboarding and contract-approval policy rules
   * backed by the compliance MCP checks when no external n8n URL is configured.
   */
  private evaluateLocalWorkflowPolicy(
    wf: N8nWorkflowTargetConfig,
    taskId: string,
    input: Record<string, unknown>
  ): N8nExecutionResult {
    const vendorName = String(input.vendorName ?? "Nordic Cloud GmbH").trim();
    const country = String(input.country ?? "DE").trim().toUpperCase();
    const contractValueEur = Number(input.contractValueEur ?? 18500);
    const threshold = wf.approvalThresholdEur ?? 10000;
    const vatId = typeof input.vatId === "string" ? input.vatId.trim().toUpperCase() : "";
    const approvalDecision =
      typeof input.approvalDecision === "string" ? input.approvalDecision.toLowerCase() : "";
    const approverEmail = typeof input.approverEmail === "string" ? input.approverEmail.trim() : "";

    // Step 1: Run sanctions screening via compliance rules
    const sanctionsRes = executeComplianceMcpTool("check_vendor_sanctions", {
      vendorName,
      country,
    });
    const sanctionsPayload = JSON.parse(sanctionsRes.content[0].text ?? "{}") as {
      cleared: boolean;
      riskLevel: string;
      findings: string[];
    };

    if (!sanctionsPayload.cleared) {
      return {
        outcome: "failed",
        summaryText: `Vendor '${vendorName}' rejected by sanctions policy: ${sanctionsPayload.findings.join(", ")}`,
      };
    }

    // Step 2: Check whether contract value exceeds threshold or VAT ID is missing
    const needsApproval = contractValueEur >= threshold;
    const missingFields: string[] = [];
    if (!vatId) missingFields.push("vatId");
    if (needsApproval && !approvalDecision) missingFields.push("approvalDecision");

    if (missingFields.length > 0) {
      return {
        outcome: "input-required",
        prompt: `n8n approval gate paused task '${taskId}': vendor '${vendorName}' (${contractValueEur} EUR) requires ${missingFields.join(" and ")}.`,
        requiredFields: missingFields,
        pendingData: {
          vendorName,
          country,
          contractValueEur,
          vatId,
          thresholdEur: threshold,
        },
        summaryText: `Paused at n8n HITL gate waiting for: ${missingFields.join(", ")}`,
      };
    }

    // Step 3: Validate submitted VAT ID
    const vatRes = executeComplianceMcpTool("validate_vat_format", { vatId, country });
    const vatPayload = JSON.parse(vatRes.content[0].text ?? "{}") as {
      valid: boolean;
      reason: string;
      vatId: string;
    };

    if (!vatPayload.valid) {
      return {
        outcome: "input-required",
        prompt: `Submitted VAT ID '${vatId}' failed validation (${vatPayload.reason}). Provide a valid ${country} VAT ID.`,
        requiredFields: ["vatId"],
        pendingData: {
          vendorName,
          country,
          contractValueEur,
          approvalDecision,
          approverEmail,
        },
        summaryText: `VAT validation failed (${vatPayload.reason}); awaiting corrected vatId.`,
      };
    }

    if (needsApproval && approvalDecision === "rejected") {
      return {
        outcome: "failed",
        summaryText: `Vendor onboarding for '${vendorName}' was rejected during human approval.`,
      };
    }

    const clausesRes = executeComplianceMcpTool("audit_contract_clauses", {
      vendorName,
      contractValueEur,
      includesPersonalData: true,
    });
    const clausesPayload = JSON.parse(clausesRes.content[0].text ?? "{}") as {
      requiredClauses: string[];
    };

    return {
      outcome: "completed",
      summaryText: `Vendor '${vendorName}' approved and onboarded (VAT ${vatPayload.vatId}, ${contractValueEur} EUR).`,
      artifact: {
        name: "vendor-onboarding-certificate",
        description: "Verified vendor onboarding and compliance sign-off artifact",
        parts: [
          {
            type: "data",
            data: {
              taskId,
              workflowId: wf.id,
              vendorName,
              country,
              vatId: vatPayload.vatId,
              contractValueEur,
              approvalStatus: needsApproval ? approvalDecision || "approved" : "auto-approved",
              approverEmail: approverEmail || "finance-policy@a2amesh.local",
              sanctionsRisk: sanctionsPayload.riskLevel,
              requiredClauses: clausesPayload.requiredClauses,
              verifiedAt: new Date().toISOString(),
            },
          },
        ],
        lastChunk: true,
      },
    };
  }
}
