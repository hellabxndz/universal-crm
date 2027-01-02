import type { Metadata } from "next";
import { bookCustomer } from "../../jobs/actions";
import { CustomerPicker } from "@/components/customer-form";
import { PageTitle } from "@/components/shell";
import { VisitForm } from "@/components/work-client";
import { readerOf, requirePage } from "@/lib/auth/context";
import { plusDays, todayIn } from "@/lib/format";
import { listAssignable } from "@/lib/workspace/people";

export const metadata: Metadata = { title: "New appointment" };

export default async function NewAppointmentPage() {
  const m = await requirePage("jobs.edit");
  return (
    <>
      <PageTitle title="New appointment">For meetings, site visits and estimates. To plan work, book a visit from its job.</PageTitle>
      <div className="max-w-md">
        <VisitForm action={bookCustomer} needsTitle people={await listAssignable(readerOf(m), "jobs.view")} save="Book" values={{ title: "", notes: "", date: plusDays(todayIn(m.settings.timezone), 1), time: "09:00", minutes: 60, people: [m.session.userId] }}>
          <CustomerPicker label="Customer" name="customer" />
        </VisitForm>
      </div>
    </>
  );
}
