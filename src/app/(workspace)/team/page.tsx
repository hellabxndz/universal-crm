import type { Metadata } from "next";
import Link from "next/link";
import { ConfirmForm, Field, Form, Select, Submit } from "@/components/form";
import { TeamTabs } from "@/components/people";
import { day, PageTitle, Section, Tag } from "@/components/shell";
import { ROLES } from "@/db/schema";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { can, canManageRole, ROLE_INFO } from "@/lib/permissions";
import { listOpenInvitations, listTeam } from "@/lib/workspace/team";
import { cancelInvitation, invitePerson, saveRole, setAccess } from "../actions";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const m = await requirePage("team.view");
  const manage = can(m.role, "team.manage") && m.status === "active";
  const [team, invitations] = [await listTeam(readerOf(m)), await listOpenInvitations(readerOf(m))];
  const person = allowed(m, "staff.manage");
  const roles = ROLES.filter((r) => canManageRole(m.role, r)).map((r) => [r, ROLE_INFO[r].label] as const);
  return (
    <>
      <PageTitle title="Team">Everyone who can sign in to {m.settings.displayName}.</PageTitle>
      <TeamTabs m={m} current="/team" />
      <div className="overflow-x-auto">
        <table className="table">
          <thead><tr><th>Name</th><th>Role</th><th className="max-sm:hidden">Joined</th>{manage && <th><span className="sr-only">Change</span></th>}</tr></thead>
          <tbody>
            {team.map((p) => {
              const editable = manage && p.userId !== m.session.userId && canManageRole(m.role, p.role);
              return (
                <tr key={p.id}>
                  <td>{person ? <Link href={`/team/${p.userId}`} className="link">{p.name}</Link> : <span className="font-semibold">{p.name}</span>}{p.userId === m.session.userId && <span className="text-soft"> (you)</span>}<span className="block text-sm break-all text-soft">{p.email}</span></td>
                  <td>{p.status === "active" ? ROLE_INFO[p.role].label : <Tag tone="quiet">No access</Tag>}</td>
                  <td className="whitespace-nowrap text-soft max-sm:hidden">{day(p.joinedAt, m.settings.timezone)}</td>
                  {manage && (
                    <td>
                      {editable && (
                        <div className="flex flex-wrap justify-end gap-2">
                          {p.status === "active" ? (
                            <>
                              <ConfirmForm small action={saveRole.bind(null, p.id)} trigger="Change role" title={`Change ${p.name}'s role`} body="The new role applies the next time they open a page." confirm="Save role">
                                <Select label="Role" name="role" defaultValue={p.role} options={roles} />
                              </ConfirmForm>
                              <ConfirmForm small danger action={setAccess.bind(null, p.id, false)} trigger="Remove access" title={`Remove ${p.name}'s access?`} body="They're locked out of this workspace right away. Their past work stays, and you can restore access later. Open work stays in their name until you hand it over from their page." confirm="Remove access" />
                            </>
                          ) : (
                            <ConfirmForm small action={setAccess.bind(null, p.id, true)} trigger="Restore access" title={`Restore ${p.name}'s access?`} body={`They come back as ${ROLE_INFO[p.role].label}, with the same password.`} confirm="Restore access" />
                          )}
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {manage && (
        <div className="mt-12">
          <Section title="Invite someone" hint="They choose their own password. Inviting the same email again replaces the earlier invitation.">
            <Form action={invitePerson} className="max-w-md space-y-5">
              <Field label="Email" name="email" type="email" required autoComplete="off" />
              <Select label="Role" name="role" defaultValue="sales" options={roles.map(([r, l]) => [r, `${l}: ${ROLE_INFO[r].description.toLowerCase()}`] as const)} />
              <Submit>Invite</Submit>
            </Form>
          </Section>
          {invitations.length > 0 && (
            <Section title="Waiting to join">
              <ul className="-mt-3">
                {invitations.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3">
                    <div><p className="font-semibold break-all">{i.email}</p><p className="text-sm text-soft">{ROLE_INFO[i.role].label}, expires {day(i.expiresAt, m.settings.timezone)}</p></div>
                    {canManageRole(m.role, i.role) && <ConfirmForm small action={cancelInvitation.bind(null, i.id)} trigger="Cancel" title={`Cancel the invitation for ${i.email}?`} body="Their link stops working. You can invite them again." confirm="Cancel invitation" />}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      )}
    </>
  );
}
