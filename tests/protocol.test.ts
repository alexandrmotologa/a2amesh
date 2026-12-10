import { describe, expect, it } from "vitest";
import {
  A2A_ERROR_CODES,
  A2AProtocolError,
  AgentCardSchema,
  SkillRouter,
  TaskStateMachine,
} from "@a2amesh/protocol";

describe("TaskStateMachine", () => {
  it("enforces deterministic transitions and traps invalid ones", () => {
    const initial = TaskStateMachine.createTask({
      id: "t-1",
      sessionId: "s-1",
      initialMessage: { role: "user", parts: [{ type: "text", text: "Hello" }] },
    });

    expect(initial.status.state).toBe("submitted");
    expect(initial.statusHistory).toHaveLength(1);

    const working = TaskStateMachine.transition(initial, "working");
    expect(working.status.state).toBe("working");

    const paused = TaskStateMachine.transition(working, "input-required", {
      message: { role: "agent", parts: [{ type: "text", text: "Provide VAT ID" }] },
    });
    expect(paused.status.state).toBe("input-required");

    const resumed = TaskStateMachine.transition(paused, "working");
    const completed = TaskStateMachine.transition(resumed, "completed");
    expect(completed.status.state).toBe("completed");
    expect(completed.statusHistory).toHaveLength(5);

    expect(() => TaskStateMachine.transition(completed, "working")).toThrowError(
      A2AProtocolError
    );
    try {
      TaskStateMachine.transition(completed, "working");
    } catch (err) {
      expect((err as A2AProtocolError).code).toBe(A2A_ERROR_CODES.INVALID_STATE_TRANSITION);
    }
  });

  it("appends and merges chunked artifacts", () => {
    let task = TaskStateMachine.createTask({
      id: "t-art",
      initialMessage: { role: "user", parts: [{ type: "text", text: "Run audit" }] },
    });
    task = TaskStateMachine.appendArtifact(task, {
      name: "report",
      index: 0,
      parts: [{ type: "text", text: "Part 1" }],
    });
    task = TaskStateMachine.appendArtifact(task, {
      name: "report",
      index: 0,
      append: true,
      lastChunk: true,
      parts: [{ type: "text", text: "Part 2" }],
    });

    expect(task.artifacts).toHaveLength(1);
    expect(task.artifacts![0].parts).toHaveLength(2);
    expect(task.artifacts![0].lastChunk).toBe(true);
  });
});

describe("SkillRouter", () => {
  const skills = [
    {
      id: "mcp:compliance:validate_vat_format",
      name: "Validate VAT Format",
      description: "Verify European VAT ID structure and country prefix.",
      tags: ["mcp", "vat", "tax", "compliance"],
      requiredScopes: ["compliance:read"],
    },
    {
      id: "n8n:vendor-onboarding",
      name: "Vendor Onboarding Approval",
      description: "Onboard new vendor contracts with human approval gate.",
      tags: ["n8n", "vendor", "onboarding", "contract"],
      requiredScopes: ["vendor:write"],
    },
  ];

  it("ranks skills via BM25 + tag overlap and penalizes missing scopes", () => {
    const router = new SkillRouter();
    const ranked = router.rank("validate european vat compliance", skills, ["compliance:read"]);
    expect(ranked[0].skill.id).toBe("mcp:compliance:validate_vat_format");
    expect(ranked[0].scopePenalty).toBe(0);
    expect(ranked[1].scopePenalty).toBe(5);
  });
});

describe("AgentCardSchema", () => {
  it("validates a canonical AgentCard", () => {
    const parsed = AgentCardSchema.safeParse({
      name: "a2amesh",
      description: "Gateway",
      url: "https://a2amesh.vercel.app/api/a2a",
      version: "0.1.0",
      capabilities: {
        streaming: true,
        pushNotifications: true,
        stateTransitionHistory: true,
      },
      skills: [
        {
          id: "mcp:compliance:validate_vat_format",
          name: "VAT Check",
          description: "Validates VAT ID",
          tags: ["vat"],
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});
