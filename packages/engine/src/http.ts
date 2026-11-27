/** The two apps the engine keeps in step. */
export type AppName = "crm" | "boards";

export const APPS: readonly AppName[] = ["crm", "boards"];

export const APP_LABEL: Record<AppName, string> = { crm: "the CRM", boards: "the project board" };

export function otherApp(app: AppName): AppName {
  return app === "crm" ? "boards" : "crm";
}

export type Method = "GET" | "POST" | "PATCH" | "DELETE";

/** A request as it travels on the wire. Bodies are JSON text, as signatures cover the raw bytes. */
export interface HttpRequest {
  method: Method;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: string;
}

export interface HttpResponse {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}

/**
 * What a caller learns. A timeout says nothing about whether the request was applied: the app
 * may have done the work and lost the answer. `unreachable` means it was never received.
 */
export type HttpResult =
  | { kind: "response"; response: HttpResponse }
  | { kind: "timeout" }
  | { kind: "unreachable" };

export function json(
  status: number,
  body: unknown,
  headers?: Record<string, string>,
): HttpResponse {
  return {
    status,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  };
}

export function parseBody<T>(response: HttpResponse): T {
  return JSON.parse(response.body ?? "null") as T;
}
