// Types and validation shared by the API, the dashboard and the workers.

/** Body of `GET /health` on the API. */
export type HealthResponse = {
  status: "ok" | "degraded";
  /** Whether the API could reach PostgreSQL. */
  db: boolean;
  /** Whether Redis answered a PING within a second; "off" when REDIS_URL is not set (one instance, state in process). */
  redis: boolean | "off";
};

/** Body of every non-2xx API response. */
export type ApiError = { error: string; issues?: { path: string; message: string }[] };

export * from "./employee.ts";
export * from "./employee-templates.ts";
export * from "./variables.ts";
export * from "./workspace.ts";
export * from "./conversation.ts";
export * from "./knowledge.ts";
export * from "./customer.ts";
export * from "./tool.ts";
export * from "./voice.ts";
export * from "./numbers.ts";
export * from "./call-analytics.ts";
export * from "./call-list.ts";
export * from "./csv.ts";
export * from "./workflow.ts";
export * from "./calendar.ts";
export * from "./channel.ts";
export * from "./inbox.ts";
export * from "./evaluation.ts";
export * from "./improvement.ts";
export * from "./ai.ts";
export * from "./providers.ts";
export * from "./speech-test.ts";
export * from "./voices.ts";
export * from "./insights.ts";
export * from "./billing.ts";
export * from "./developer.ts";
export * from "./public-api.ts";
export * from "./dashboard.ts";
export * from "./marketplace.ts";
export * from "./platform.ts";
export * from "./paging.ts";
export * from "./status.ts";
export * from "./demo.ts";
export * from "./post-call.ts";
export * from "./demo-link.ts";
export * from "./opt-out.ts";
export * from "./whatsapp-insights.ts";
export * from "./broadcast.ts";
