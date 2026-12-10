import { NextResponse } from "next/server";
import {
  A2A_ERROR_CODES,
  A2AProtocolError,
  JsonRpcRequestSchema,
  makeJsonRpcError,
} from "@a2amesh/protocol";
import { CORS_HEADERS, getFederationHub, resolveRequestOrigin } from "../../../lib/federation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      makeJsonRpcError(null, A2A_ERROR_CODES.PARSE_ERROR, "Invalid JSON payload"),
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const hub = getFederationHub();
  const origin = resolveRequestOrigin(request);
  const authorization =
    request.headers.get("authorization") ??
    (request.headers.get("x-a2a-capability-token")
      ? `Bearer ${request.headers.get("x-a2a-capability-token")}`
      : undefined);
  const traceparent = request.headers.get("traceparent") ?? undefined;

  const rpcCheck = JsonRpcRequestSchema.safeParse(rawBody);
  if (rpcCheck.success && rpcCheck.data.method === "tasks/sendSubscribe") {
    const encoder = new TextEncoder();
    const rpcId = rpcCheck.data.id ?? null;

    const stream = new ReadableStream({
      async start(controller) {
        try {
          for await (const frame of hub.streamTask(rpcCheck.data.params, {
            authorization,
            traceparent,
            callbackBaseUrl: origin,
          })) {
            const payload = JSON.stringify({
              jsonrpc: "2.0",
              id: rpcId,
              result: frame.event,
            });
            controller.enqueue(encoder.encode(`event: ${frame.type}\ndata: ${payload}\n\n`));
          }
        } catch (error) {
          const code =
            error instanceof A2AProtocolError ? error.code : A2A_ERROR_CODES.INVALID_PARAMS;
          const message = error instanceof Error ? error.message : "SSE stream error";
          const errPayload = JSON.stringify(makeJsonRpcError(rpcId, code, message));
          controller.enqueue(encoder.encode(`event: error\ndata: ${errPayload}\n\n`));
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  }

  const rpcResponse = await hub.handleJsonRpc(rawBody, {
    authorization,
    traceparent,
    callbackBaseUrl: origin,
  });

  return NextResponse.json(rpcResponse, {
    status: rpcResponse.error ? 400 : 200,
    headers: CORS_HEADERS,
  });
}
