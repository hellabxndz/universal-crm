"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ROLES, type Role } from "@/db/schema";
import { z } from "zod";
import { field, run, type ActionState } from "@/lib/action";
import { requireActor } from "@/lib/auth/context";
import { connectStripe, disconnectStripe } from "@/lib/billing/stripe";
import { restoreConfig, saveBilling, saveChecklists, savePipeline, savePortal, setModule, type BillingInput, type ChecklistInput, type PipelineInput, type PortalInput } from "@/lib/modules/config";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { enforceLimits } from "@/lib/rate-limit";
import { saveForm, setFormEnabled } from "@/lib/sales/forms";
import { removeLogo, setLogo, setRequireMfa, updateSettings } from "@/lib/workspace/settings";
import { changeRole, deactivate, invite, reactivate, revokeInvitation } from "@/lib/workspace/team";

const role = (fd: FormData): Role => z.enum(ROLES, "Choose a role.").parse(field(fd, "role"));
const uuid = (id: string) => z.uuid().parse(id);
const refresh = () => revalidatePath("/", "layout");

export async function invitePerson(_: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("team.manage");
    await enforceLimits([`invite:tenant:${actor.tenantId}`, 60, 3600]);
    const email = z.email("Enter a valid email.").parse(field(fd, "email").trim());
    const r = await invite(actor, { email, role: role(fd) });
    refresh();
    return r.emailed ? { message: `Invitation emailed to ${email}.` } : { message: `Send this link to ${email} yourself. It works once, for 7 days.`, link: r.url };
  });
}

export async function cancelInvitation(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await revokeInvitation(await requireActor("team.manage"), uuid(id));
    refresh();
  });
}

export async function saveRole(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await changeRole(await requireActor("team.manage"), uuid(id), role(fd));
    refresh();
  });
}

export async function setAccess(id: string, allow: boolean, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await (allow ? reactivate : deactivate)(await requireActor("team.manage"), uuid(id));
    refresh();
  });
}

export async function saveSettings(_: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("settings.manage");
    await updateSettings(actor, {
      displayName: field(fd, "displayName"), brandColor: field(fd, "brandColor"), timezone: field(fd, "timezone"),
      supportEmail: field(fd, "supportEmail"), supportPhone: field(fd, "supportPhone"),
    });
    refresh();
    return { message: "Saved." };
  });
}

export async function uploadLogo(_: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("settings.manage");
    const file = fd.get("logo");
    await setLogo(actor, file instanceof File ? Buffer.from(await file.arrayBuffer()) : Buffer.alloc(0));
    refresh();
    return { message: "Logo updated." };
  });
}

export async function deleteLogo(_: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await removeLogo(await requireActor("settings.manage"));
    refresh();
  });
}

export async function saveMfaRule(required: boolean, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    const actor = await requireActor("settings.security");
    await setRequireMfa(actor, required, actor.member.session.hasMfa);
    refresh();
  });
}

const Typed = z.array(z.object({ key: z.string().optional(), name: z.string() })).max(100);
const Pipeline = z.object({ stages: Typed, sources: Typed, lostReasons: Typed });

export async function savePipelineSetup(version: number, input: PipelineInput): Promise<ActionState> {
  return run(async () => {
    await savePipeline(await requireActor("config.manage"), Pipeline.parse(input), z.number().int().parse(version));
    refresh();
    return { message: "Saved." };
  });
}

const Checklists = z.array(z.object({ key: z.string().optional(), name: z.string().max(200), items: z.array(z.string().max(1000)).max(200) })).max(200);
export async function saveChecklistSetup(version: number, input: ChecklistInput): Promise<ActionState> {
  return run(async () => {
    await saveChecklists(await requireActor("config.manage"), Checklists.parse(input), z.number().int().parse(version));
    refresh();
    return { message: "Saved." };
  });
}

const long = z.string().max(20_000);
const Billing = z.object({
  taxRates: z.array(z.object({ key: z.string().optional(), name: z.string().max(200), rate: z.number("Enter every tax rate as a percentage, like 8.875.") })).max(100), usualTax: z.number().int().nullable(),
  estimateDays: z.number("Enter how many days estimates are valid."), invoiceDays: z.number("Enter how many days customers have to pay."), estimateTerms: long, invoiceTerms: long, letterhead: long, paymentInstructions: long,
});
export async function saveBillingSetup(version: number, input: BillingInput): Promise<ActionState> {
  return run(async () => {
    await saveBilling(await requireActor("config.manage"), Billing.parse(input), z.number().int().parse(version));
    refresh();
    return { message: "Saved." };
  });
}

const Portal = z.object({
  welcome: z.string().max(5000), noticeHours: z.number("Enter how much notice you need, in hours."), daysAhead: z.number("Enter how far ahead customers can book, in days."),
  visitTypes: z.array(z.object({ key: z.string().optional(), name: z.string().max(200), minutes: z.number() })).max(100),
});
export async function savePortalSetup(version: number, input: PortalInput): Promise<ActionState> {
  return run(async () => {
    await savePortal(await requireActor("config.manage"), Portal.parse(input), z.number().int().parse(version));
    refresh();
    return { message: "Saved." };
  });
}

/** Sends the owner to Stripe to open or finish their own account. */
export async function openStripe(_: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("payments.connect");
    redirect(await connectStripe(actor, actor.member.session.email, field(fd, "country")));
  });
}

export async function leaveStripe(_: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await disconnectStripe(await requireActor("payments.connect"));
    refresh();
  });
}

export async function switchFeature(module: string, on: boolean, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await setModule(await requireActor("config.manage"), z.enum(MODULE_KEYS).parse(module), on === true);
    refresh();
  });
}

export async function restoreSetup(version: number, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await restoreConfig(await requireActor("config.manage"), z.number().int().parse(version));
    refresh();
  });
}

export async function saveLeadForm(id: string | null, _: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("config.manage");
    await saveForm(actor, { name: field(fd, "name"), heading: field(fd, "heading"), source: field(fd, "source"), assignedTo: field(fd, "assignedTo") }, id ? uuid(id) : undefined);
    refresh();
  });
}

export async function switchLeadForm(id: string, on: boolean, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await setFormEnabled(await requireActor("config.manage"), uuid(id), on === true);
    refresh();
  });
}
