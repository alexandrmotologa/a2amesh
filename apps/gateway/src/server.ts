import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { verifyWebhookSignature } from "@a2amesh/auth";
import { FederationHub, type FederationConfig } from "@a2amesh/bridge";
import {
  A2A_ERROR_CODES,
  A2AProtocolError,
  FileTaskStore,
  InMemoryTaskStore,
  JsonRpcRequestSchema,
  makeJsonRpcError,
} from "@a2amesh/protocol";

export interface GatewayServerHandle {
  server: Server;
  hub: FederationHub;
  url: string;
  close: () => Promise<void>;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-A2A-Capability-Token, traceparent",
};

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...CORS_HEADERS,
    ...(extraHeaders ?? {}),
  });
  res.end(payload);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function startGatewayServer(options: {
  config: FederationConfig;
  port?: number;
  host?: string;
  storePath?: string;
}): Promise<GatewayServerHandle> {
  const host = options.host ?? "127.0.0.1";
  const store = options.storePath ? new FileTaskStore(options.storePath) : new InMemoryTaskStore();
  const hub = new FederationHub(options.config, store);
  const startedAt = Date.now();

  const server = createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? `${host}:${options.port ?? 8090}`}`);
    const pathname = reqUrl.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    if (req.method === "GET" && pathname === "/.well-known/agent.json") {
      const baseOrigin = `${reqUrl.protocol}//${reqUrl.host}`;
      const { card, compactJws } = await hub.buildSignedAgentCard(
        options.config.baseUrl.includes("0.0.0.0") ? baseOrigin : undefined
      );
      sendJson(
        res,
        200,
        card,
        compactJws ? { "X-A2A-Signature": compactJws } : undefined
      );
      return;
    }

    if (req.method === "GET" && pathname === "/health") {
      const skills = await hub.discoverAllSkills();
      sendJson(res, 200, {
        status: "ok",
        agent: options.config.agentName,
        version: options.config.version,
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
        skillsDiscovered: skills.length,
      });
      return;
    }

    if (req.method === "GET" && pathname === "/metrics") {
      const m = hub.getMetrics();
      if (req.headers.accept?.includes("application/json")) {
        sendJson(res, 200, m);
        return;
      }
      const lines = [
        "# TYPE a2amesh_requests_total counter",
        `a2amesh_requests_total ${m.requestsTotal}`,
        "# TYPE a2amesh_tasks_created_total counter",
        `a2amesh_tasks_created_total ${m.tasksCreated}`,
        "# TYPE a2amesh_tasks_completed_total counter",
        `a2amesh_tasks_completed_total ${m.tasksCompleted}`,
        "# TYPE a2amesh_tasks_input_required_total counter",
        `a2amesh_tasks_input_required_total ${m.tasksInputRequired}`,
        "# TYPE a2amesh_tasks_failed_total counter",
        `a2amesh_tasks_failed_total ${m.tasksFailed}`,
        "# TYPE a2amesh_tasks_canceled_total counter",
        `a2amesh_tasks_canceled_total ${m.tasksCanceled}`,
        "# TYPE a2amesh_invalid_transitions_blocked_total counter",
        `a2amesh_invalid_transitions_blocked_total ${m.invalidTransitionsBlocked}`,
      ];
      res.writeHead(200, {
        "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
        ...CORS_HEADERS,
      });
      res.end(`${lines.join("\n")}\n`);
      return;
    }

    if (req.method === "GET" && pathname === "/traces") {
      sendJson(res, 200, { traces: hub.getTraces(50) });
      return;
    }

    if (req.method === "POST" && (pathname === "/a2a" || pathname === "/api/a2a")) {
      const rawText = await readBody(req);
      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        sendJson(
          res,
          400,
          makeJsonRpcError(null, A2A_ERROR_CODES.PARSE_ERROR, "Invalid JSON payload")
        );
        return;
      }

      const rpcCheck = JsonRpcRequestSchema.safeParse(parsedBody);
      const authHeader =
        typeof req.headers.authorization === "string"
          ? req.headers.authorization
          : typeof req.headers["x-a2a-capability-token"] === "string"
            ? `Bearer ${req.headers["x-a2a-capability-token"]}`
            : undefined;
      const traceparent =
        typeof req.headers.traceparent === "string" ? req.headers.traceparent : undefined;

      if (rpcCheck.success && rpcCheck.data.method === "tasks/sendSubscribe") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          ...CORS_HEADERS,
        });

        try {
          for await (const frame of hub.streamTask(rpcCheck.data.params, {
            authorization: authHeader,
            traceparent,
            callbackBaseUrl: `${reqUrl.protocol}//${reqUrl.host}`,
          })) {
            const payload = JSON.stringify({
              jsonrpc: "2.0",
              id: rpcCheck.data.id ?? null,
              result: frame.event,
            });
            res.write(`event: ${frame.type}\ndata: ${payload}\n\n`);
          }
        } catch (error) {
          const code =
            error instanceof A2AProtocolError ? error.code : A2A_ERROR_CODES.INVALID_PARAMS;
          const message = error instanceof Error ? error.message : "SSE stream error";
          const errPayload = JSON.stringify(
            makeJsonRpcError(rpcCheck.data.id ?? null, code, message)
          );
          res.write(`event: error\ndata: ${errPayload}\n\n`);
        }
        res.end();
        return;
      }

      const rpcResponse = await hub.handleJsonRpc(parsedBody, {
        authorization: authHeader,
        traceparent,
        callbackBaseUrl: `${reqUrl.protocol}//${reqUrl.host}`,
      });
      sendJson(res, rpcResponse.error ? 400 : 200, rpcResponse);
      return;
    }

    if (req.method === "POST" && pathname.startsWith("/webhooks/n8n/")) {
      const taskId = decodeURIComponent(pathname.slice("/webhooks/n8n/".length));
      const rawText = await readBody(req);
      const sigHeader = req.headers["x-a2a-webhook-signature"];
      const webhookSecret = options.config.n8nWorkflows?.find((w) => w.webhookSecret)?.webhookSecret;

      if (webhookSecret && typeof sigHeader === "string") {
        const sigCheck = verifyWebhookSignature(rawText, sigHeader, webhookSecret);
        if (!sigCheck.valid) {
          sendJson(res, 401, { error: sigCheck.reason });
          return;
        }
      }

      try {
        const payload = JSON.parse(rawText) as {
          approvalDecision?: string;
          vatId?: string;
          approverEmail?: string;
        };
        const updated = await hub.handleN8nCallback(taskId, payload);
        sendJson(res, 200, updated);
      } catch (error) {
        const status = error instanceof A2AProtocolError ? 404 : 400;
        sendJson(res, status, {
          error: error instanceof Error ? error.message : "Failed to process n8n callback",
        });
      }
      return;
    }

    sendJson(res, 404, { error: `Route not found: ${req.method} ${pathname}` });
  });

  await new Promise<void>((resolve) => {
    server.listen(options.port ?? 8090, host, () => resolve());
  });

  const addr = server.address();
  const boundPort = typeof addr === "object" && addr ? addr.port : (options.port ?? 8090);
  const url = `http://${host}:${boundPort}`;
  options.config.baseUrl = url;

  return {
    server,
    hub,
    url,
    close: async () => {
      await hub.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
