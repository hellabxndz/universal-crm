"use server";

import { redirect } from "next/navigation";
import { run, type ActionState } from "@/lib/action";
import { requireSession } from "@/lib/auth/context";
import { chooseWorkspace } from "@/lib/auth/service";

export async function openWorkspace(tenantId: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await chooseWorkspace(await requireSession(), tenantId);
    redirect("/home");
  });
}
