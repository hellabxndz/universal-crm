import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertRestrictedRoles } = await import("./db");
  await assertRestrictedRoles();
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const { errorFields, log } = await import("./lib/log");
  // The route pattern, not the path: paths can hold one-time tokens.
  log("error", "request.failed", { method: request.method, route: context.routePath, ...errorFields(error) });
};
