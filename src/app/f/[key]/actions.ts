"use server";

import { field, run, type ActionState } from "@/lib/action";
import { getClient } from "@/lib/auth/context";
import { submitForm } from "@/lib/sales/forms";

export async function sendRequest(key: string, _: ActionState, fd: FormData) {
  return run(async () => {
    // People never see this field. Automated senders fill it in, and get the same answer as anyone else.
    if (!field(fd, "website")) {
      await submitForm(key, { name: field(fd, "name"), email: field(fd, "email"), phone: field(fd, "phone"), address: field(fd, "address"), details: field(fd, "details") }, (await getClient()).ip);
    }
    return { message: "Thank you. We've received your request and will be in touch." };
  });
}
