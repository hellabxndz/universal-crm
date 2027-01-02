"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { field, run, type ActionState } from "@/lib/action";
import { getClient } from "@/lib/auth/context";
import { answerEstimate } from "@/lib/billing/public";

export async function answer(key: string, revision: number, approve: boolean, _: ActionState, fd: FormData) {
  return run(async () => {
    try {
      await answerEstimate(key, approve === true, { revision: z.number().parse(revision), name: field(fd, "name"), signature: field(fd, "signature"), reason: field(fd, "reason") }, await getClient());
    } finally {
      // Also after a refusal, so a newer version of the estimate shows up under the explanation.
      revalidatePath(`/e/${key}`);
    }
  });
}
