import { redirect } from "next/navigation";
import { getMember, getSession } from "@/lib/auth/context";

export default async function Root() {
  if (await getMember()) redirect("/home");
  redirect((await getSession()) ? "/workspaces" : "/login");
}
