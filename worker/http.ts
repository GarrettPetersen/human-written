export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export async function readJson<T>(request: Request, maxBytes?: number): Promise<T> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new HttpError(415, "Expected an application/json request body.");
  }

  try {
    if (maxBytes !== undefined && request.body) {
      let bytes = 0;
      const bounded = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytes += chunk.byteLength;
          if (bytes > maxBytes) throw new HttpError(413, "The request body is too large.");
          controller.enqueue(chunk);
        },
      }));
      return (await new Response(bounded).json()) as T;
    }
    return (await request.json()) as T;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "The request body is not valid JSON.");
  }
}

export function methodNotAllowed(allowed: string[]): Response {
  return json(
    { error: "Method not allowed." },
    { status: 405, headers: { allow: allowed.join(", ") } },
  );
}
