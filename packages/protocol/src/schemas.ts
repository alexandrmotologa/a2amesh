import { z } from "zod";

export const A2A_ERROR_CODES = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  TASK_NOT_FOUND: -32001,
  TASK_NOT_CANCELABLE: -32002,
  PUSH_NOTIFICATION_NOT_SUPPORTED: -32003,
  UNSUPPORTED_OPERATION: -32004,
  INVALID_STATE_TRANSITION: -32005,
  UNAUTHORIZED_SCOPE: -32006,
} as const;

export const TaskStateSchema = z.enum([
  "submitted",
  "working",
  "input-required",
  "completed",
  "failed",
  "canceled",
]);
export type TaskState = z.infer<typeof TaskStateSchema>;

export const TextPartSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
  metadata: z.record(z.unknown()).optional(),
});

export const FileContentSchema = z
  .object({
    name: z.string().optional(),
    mimeType: z.string().optional(),
    bytes: z.string().optional(),
    uri: z.string().url().optional(),
  })
  .refine((val) => Boolean(val.bytes || val.uri), {
    message: "FilePart requires either bytes or uri",
  });

export const FilePartSchema = z.object({
  type: z.literal("file"),
  file: FileContentSchema,
  metadata: z.record(z.unknown()).optional(),
});

export const DataPartSchema = z.object({
  type: z.literal("data"),
  data: z.record(z.unknown()),
  metadata: z.record(z.unknown()).optional(),
});

export const PartSchema = z.discriminatedUnion("type", [
  TextPartSchema,
  FilePartSchema,
  DataPartSchema,
]);
export type Part = z.infer<typeof PartSchema>;

export const MessageSchema = z.object({
  role: z.enum(["user", "agent"]),
  parts: z.array(PartSchema).min(1),
  metadata: z.record(z.unknown()).optional(),
});
export type Message = z.infer<typeof MessageSchema>;

export const ArtifactSchema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  parts: z.array(PartSchema).min(1),
  index: z.number().int().nonnegative().optional(),
  append: z.boolean().optional(),
  lastChunk: z.boolean().optional(),
  metadata: z.record(z.unknown()).optional(),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

export const TaskStatusSchema = z.object({
  state: TaskStateSchema,
  message: MessageSchema.optional(),
  timestamp: z.string().datetime(),
});
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1).optional(),
  status: TaskStatusSchema,
  statusHistory: z.array(TaskStatusSchema).optional(),
  artifacts: z.array(ArtifactSchema).optional(),
  history: z.array(MessageSchema).optional(),
  metadata: z.record(z.unknown()).optional(),
});
export type Task = z.infer<typeof TaskSchema>;

export const AgentProviderSchema = z.object({
  organization: z.string().min(1),
  url: z.string().url().optional(),
});

export const AgentCapabilitiesSchema = z.object({
  streaming: z.boolean().default(false),
  pushNotifications: z.boolean().default(false),
  stateTransitionHistory: z.boolean().default(false),
});
export type AgentCapabilities = z.infer<typeof AgentCapabilitiesSchema>;

export const AgentAuthenticationSchema = z.object({
  schemes: z.array(z.string().min(1)).min(1),
  credentials: z.string().optional(),
});

export const AgentSkillSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  tags: z.array(z.string()).default([]),
  examples: z.array(z.string()).optional(),
  inputModes: z.array(z.string()).optional(),
  outputModes: z.array(z.string()).optional(),
  requiredScopes: z.array(z.string()).optional(),
});
export type AgentSkill = z.infer<typeof AgentSkillSchema>;

export const AgentCardSignatureSchema = z.object({
  protected: z.string().min(1),
  signature: z.string().min(1),
  header: z.record(z.unknown()).optional(),
});
export type AgentCardSignature = z.infer<typeof AgentCardSignatureSchema>;

export const AgentCardSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  url: z.string().url(),
  version: z.string().min(1),
  provider: AgentProviderSchema.optional(),
  documentationUrl: z.string().url().optional(),
  capabilities: AgentCapabilitiesSchema,
  authentication: AgentAuthenticationSchema.optional(),
  defaultInputModes: z.array(z.string()).min(1).default(["text/plain", "application/json"]),
  defaultOutputModes: z.array(z.string()).min(1).default(["text/plain", "application/json"]),
  skills: z.array(AgentSkillSchema).min(1),
  signatures: z.array(AgentCardSignatureSchema).optional(),
});
export type AgentCard = z.infer<typeof AgentCardSchema>;

export const PushNotificationConfigSchema = z.object({
  url: z.string().url(),
  token: z.string().optional(),
  authentication: AgentAuthenticationSchema.optional(),
});
export type PushNotificationConfig = z.infer<typeof PushNotificationConfigSchema>;

export const TaskPushNotificationConfigSchema = z.object({
  id: z.string().min(1),
  pushNotificationConfig: PushNotificationConfigSchema,
});
export type TaskPushNotificationConfig = z.infer<typeof TaskPushNotificationConfigSchema>;

export const TaskSendParamsSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1).optional(),
  message: MessageSchema,
  acceptedOutputModes: z.array(z.string()).optional(),
  pushNotification: PushNotificationConfigSchema.optional(),
  historyLength: z.number().int().nonnegative().optional(),
  metadata: z.record(z.unknown()).optional(),
});
export type TaskSendParams = z.infer<typeof TaskSendParamsSchema>;

export const TaskGetParamsSchema = z.object({
  id: z.string().min(1),
  historyLength: z.number().int().nonnegative().optional(),
  metadata: z.record(z.unknown()).optional(),
});
export type TaskGetParams = z.infer<typeof TaskGetParamsSchema>;

export const TaskCancelParamsSchema = z.object({
  id: z.string().min(1),
  metadata: z.record(z.unknown()).optional(),
});
export type TaskCancelParams = z.infer<typeof TaskCancelParamsSchema>;

export const TaskStatusUpdateEventSchema = z.object({
  id: z.string().min(1),
  status: TaskStatusSchema,
  final: z.boolean().default(false),
  metadata: z.record(z.unknown()).optional(),
});
export type TaskStatusUpdateEvent = z.infer<typeof TaskStatusUpdateEventSchema>;

export const TaskArtifactUpdateEventSchema = z.object({
  id: z.string().min(1),
  artifact: ArtifactSchema,
  metadata: z.record(z.unknown()).optional(),
});
export type TaskArtifactUpdateEvent = z.infer<typeof TaskArtifactUpdateEventSchema>;

export const JsonRpcIdSchema = z.union([z.string(), z.number(), z.null()]);
export type JsonRpcId = z.infer<typeof JsonRpcIdSchema>;

export const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema.optional(),
  method: z.string().min(1),
  params: z.unknown().optional(),
});
export type JsonRpcRequest = z.infer<typeof JsonRpcRequestSchema>;

export const JsonRpcErrorObjectSchema = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z.unknown().optional(),
});
export type JsonRpcErrorObject = z.infer<typeof JsonRpcErrorObjectSchema>;

export const JsonRpcResponseSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema,
  result: z.unknown().optional(),
  error: JsonRpcErrorObjectSchema.optional(),
});
export type JsonRpcResponse = z.infer<typeof JsonRpcResponseSchema>;

export function makeJsonRpcSuccess(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    result,
  };
}

export function makeJsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown
): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  };
}
