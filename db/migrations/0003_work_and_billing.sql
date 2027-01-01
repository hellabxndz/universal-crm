-- Phase 3: jobs, scheduling, estimates, invoices and payments.

-- -------------------------------------------------------------------- numbering
-- Customer-facing numbers (job 1001, invoice 1002). Taking one locks its row, so two people never get the same.

CREATE TABLE counters (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  kind      text NOT NULL CHECK (kind IN ('job', 'estimate', 'invoice')),
  value     integer NOT NULL CHECK (value > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, kind)
);

-- -------------------------------------------------------------- services and prices

CREATE TABLE catalog_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  kind        text NOT NULL DEFAULT 'service' CHECK (kind IN ('service', 'product')),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  description text CHECK (length(description) <= 2000),
  unit        text CHECK (length(unit) <= 20),
  price_cents bigint NOT NULL CHECK (price_cents BETWEEN 0 AND 1000000000),
  taxable     boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

-- ------------------------------------------------------------------------ estimates
-- Amounts are stored as they were shown to the customer. tax_rate is in thousandths of a percent (8875 is
-- 8.875%); a percentage discount or deposit is stored the same way, a fixed one in cents.

CREATE TABLE estimates (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  number           integer NOT NULL,
  -- The public address of the estimate. Whoever has it can read and answer this one estimate, nothing else.
  key              text NOT NULL UNIQUE CHECK (key ~ '^[A-Za-z0-9_-]{43}$'),
  customer_id      uuid,
  lead_id          uuid,
  title            text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  prepared_for     text NOT NULL CHECK (length(btrim(prepared_for)) BETWEEN 1 AND 600),
  notes            text CHECK (length(notes) <= 5000),
  terms            text CHECK (length(terms) <= 10000),
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'approved', 'declined')),
  -- Goes up with every edit. An approval names the revision the customer was looking at.
  revision         integer NOT NULL DEFAULT 1,
  valid_until      date NOT NULL,
  currency         text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  discount_kind    text CHECK (discount_kind IN ('percent', 'amount')),
  discount_value   bigint CHECK (discount_value >= 0),
  tax_name         text CHECK (length(tax_name) <= 60),
  tax_rate         integer NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 100000),
  deposit_kind     text CHECK (deposit_kind IN ('percent', 'amount')),
  deposit_value    bigint CHECK (deposit_value >= 0),
  subtotal_cents   bigint NOT NULL CHECK (subtotal_cents BETWEEN 0 AND 100000000000),
  discount_cents   bigint NOT NULL CHECK (discount_cents BETWEEN 0 AND subtotal_cents),
  tax_cents        bigint NOT NULL CHECK (tax_cents >= 0),
  total_cents      bigint NOT NULL CHECK (total_cents = subtotal_cents - discount_cents + tax_cents),
  deposit_cents    bigint NOT NULL CHECK (deposit_cents BETWEEN 0 AND total_cents),
  sent_at          timestamptz,
  decided_at       timestamptz,
  -- How the customer's answer arrived: on the estimate's own page, or told to a member of staff.
  decided_via      text CHECK (decided_via IN ('online', 'staff')),
  decided_by       uuid,
  decline_reason   text CHECK (length(decline_reason) <= 1000),
  signer_name      text CHECK (length(signer_name) <= 160),
  signature        text CHECK (length(signature) <= 20000 AND signature ~ '^[ML0-9 ]+$'),
  signer_ip        text,
  signer_agent     text CHECK (length(signer_agent) <= 300),
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, number),
  CHECK (customer_id IS NOT NULL OR lead_id IS NOT NULL),
  CHECK ((discount_kind IS NULL) = (discount_value IS NULL)),
  CHECK ((deposit_kind IS NULL) = (deposit_value IS NULL)),
  CHECK ((status IN ('approved', 'declined')) = (decided_at IS NOT NULL AND decided_via IS NOT NULL)),
  CHECK (status <> 'approved' OR signer_name IS NOT NULL),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lead_id) REFERENCES leads (tenant_id, id), -- see app.lead_gone
  FOREIGN KEY (tenant_id, decided_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (decided_by),
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by)
);
CREATE INDEX ON estimates (tenant_id, customer_id);
CREATE INDEX ON estimates (tenant_id, lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX ON estimates (tenant_id, status, created_at DESC);

CREATE TABLE estimate_lines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  estimate_id      uuid NOT NULL,
  position         integer NOT NULL,
  catalog_item_id  uuid,
  name             text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  description      text CHECK (length(description) <= 2000),
  unit             text CHECK (length(unit) <= 20),
  quantity         numeric(12, 3) NOT NULL CHECK (quantity > 0 AND quantity <= 1000000),
  unit_price_cents bigint NOT NULL CHECK (unit_price_cents BETWEEN 0 AND 1000000000),
  taxable          boolean NOT NULL,
  amount_cents     bigint NOT NULL CHECK (amount_cents = round(quantity * unit_price_cents)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, estimate_id) REFERENCES estimates (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES catalog_items (tenant_id, id) ON DELETE SET NULL (catalog_item_id)
);
CREATE INDEX ON estimate_lines (tenant_id, estimate_id);

-- ----------------------------------------------------------------------------- jobs

CREATE TABLE jobs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  number                integer NOT NULL,
  customer_id           uuid NOT NULL,
  address_id            uuid,
  estimate_id           uuid,
  title                 text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  scope                 text CHECK (length(scope) <= 10000),
  instructions          text CHECK (length(instructions) <= 5000),
  customer_instructions text CHECK (length(customer_instructions) <= 5000),
  estimated_minutes     integer CHECK (estimated_minutes BETWEEN 1 AND 100000),
  status                text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
  report                text CHECK (length(report) <= 10000),
  completed_at          timestamptz,
  completed_by          uuid,
  cancel_reason         text CHECK (length(cancel_reason) <= 1000),
  -- The customer's sign-off on the finished work, given in person.
  signer_name           text CHECK (length(signer_name) <= 160),
  signature             text CHECK (length(signature) <= 20000 AND signature ~ '^[ML0-9 ]+$'),
  signed_at             timestamptz,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, number),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL)),
  CHECK (signed_at IS NULL OR (signer_name IS NOT NULL AND status = 'completed')),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, address_id) REFERENCES customer_addresses (tenant_id, id) ON DELETE SET NULL (address_id),
  FOREIGN KEY (tenant_id, estimate_id) REFERENCES estimates (tenant_id, id) ON DELETE SET NULL (estimate_id),
  FOREIGN KEY (tenant_id, completed_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (completed_by),
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by)
);
CREATE INDEX ON jobs (tenant_id, customer_id);
CREATE INDEX ON jobs (tenant_id, status, created_at DESC);
CREATE INDEX ON jobs (tenant_id, estimate_id) WHERE estimate_id IS NOT NULL;

-- Time set aside on the calendar: a visit for a job, or a meeting with a customer or lead.
CREATE TABLE appointments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  job_id       uuid,
  customer_id  uuid,
  lead_id      uuid,
  title        text CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  notes        text CHECK (length(notes) <= 2000),
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  cancelled_at timestamptz,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '14 days'),
  CHECK (num_nonnulls(job_id, customer_id, lead_id) = 1),
  CHECK (job_id IS NOT NULL OR title IS NOT NULL),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lead_id) REFERENCES leads (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by)
);
CREATE INDEX ON appointments (tenant_id, starts_at) WHERE cancelled_at IS NULL;
CREATE INDEX ON appointments (tenant_id, job_id) WHERE job_id IS NOT NULL;
CREATE INDEX ON appointments (tenant_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX ON appointments (tenant_id, lead_id) WHERE lead_id IS NOT NULL;

CREATE TABLE appointment_people (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  appointment_id uuid NOT NULL,
  user_id        uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id, user_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id) ON DELETE CASCADE
);
CREATE INDEX ON appointment_people (tenant_id, user_id);

CREATE TABLE job_checklist_items (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  job_id    uuid NOT NULL,
  position  integer NOT NULL,
  label     text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 200),
  done_at   timestamptz,
  done_by   uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, done_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (done_by)
);
CREATE INDEX ON job_checklist_items (tenant_id, job_id);

-- Time worked. Open while ended_at is null; a person works on one job at a time.
CREATE TABLE job_time (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  job_id     uuid NOT NULL,
  user_id    uuid,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (ended_at >= started_at),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (user_id)
);
CREATE INDEX ON job_time (tenant_id, job_id);
CREATE UNIQUE INDEX job_time_one_running ON job_time (tenant_id, user_id) WHERE ended_at IS NULL;

ALTER TABLE files ADD COLUMN job_id uuid, ADD COLUMN phase text CHECK (phase IN ('before', 'after'));
ALTER TABLE files ADD FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id) ON DELETE SET NULL (job_id);
CREATE INDEX ON files (tenant_id, job_id) WHERE job_id IS NOT NULL;

ALTER TABLE timeline_entries ADD COLUMN job_id uuid;
ALTER TABLE timeline_entries ADD FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id) ON DELETE CASCADE;
ALTER TABLE timeline_entries DROP CONSTRAINT timeline_entries_check;
ALTER TABLE timeline_entries ADD CONSTRAINT timeline_entries_one_subject CHECK (num_nonnulls(customer_id, lead_id, job_id) = 1);
CREATE INDEX ON timeline_entries (tenant_id, job_id) WHERE job_id IS NOT NULL;

-- ------------------------------------------------------------------------- invoices

CREATE TABLE invoices (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  -- Given when the invoice is issued, so deleting a draft leaves no gap in the numbers.
  number         integer,
  key            text NOT NULL UNIQUE CHECK (key ~ '^[A-Za-z0-9_-]{43}$'),
  customer_id    uuid NOT NULL,
  job_id         uuid,
  estimate_id    uuid,
  title          text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  bill_to        text NOT NULL CHECK (length(btrim(bill_to)) BETWEEN 1 AND 600),
  notes          text CHECK (length(notes) <= 5000),
  terms          text CHECK (length(terms) <= 10000),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'void')),
  currency       text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  discount_kind  text CHECK (discount_kind IN ('percent', 'amount')),
  discount_value bigint CHECK (discount_value >= 0),
  tax_name       text CHECK (length(tax_name) <= 60),
  tax_rate       integer NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 100000),
  subtotal_cents bigint NOT NULL CHECK (subtotal_cents BETWEEN 0 AND 100000000000),
  discount_cents bigint NOT NULL CHECK (discount_cents BETWEEN 0 AND subtotal_cents),
  tax_cents      bigint NOT NULL CHECK (tax_cents >= 0),
  total_cents    bigint NOT NULL CHECK (total_cents = subtotal_cents - discount_cents + tax_cents),
  -- Kept by app.apply_payment from the payments themselves. Nothing else may change it.
  paid_cents     bigint NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  issued_on      date,
  issued_at      timestamptz,
  reminded_at    timestamptz,
  void_reason    text CHECK (length(void_reason) <= 1000),
  voided_at      timestamptz,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, number),
  CHECK ((status = 'draft') = (number IS NULL)),
  CHECK ((status = 'draft') = (issued_on IS NULL)),
  CHECK ((status = 'void') = (void_reason IS NOT NULL)),
  CHECK ((discount_kind IS NULL) = (discount_value IS NULL)),
  -- No cascade: a customer with issued invoices is archived, not erased (src/lib/customers/service.ts).
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id) ON DELETE SET NULL (job_id),
  FOREIGN KEY (tenant_id, estimate_id) REFERENCES estimates (tenant_id, id) ON DELETE SET NULL (estimate_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by)
);
CREATE INDEX ON invoices (tenant_id, customer_id);
CREATE INDEX ON invoices (tenant_id, status, issued_on DESC);
CREATE INDEX ON invoices (tenant_id, job_id) WHERE job_id IS NOT NULL;
-- An estimate is billed once; its deposit and balance are installments of that invoice.
CREATE UNIQUE INDEX invoices_one_per_estimate ON invoices (tenant_id, estimate_id) WHERE status <> 'void';

CREATE TABLE invoice_lines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  invoice_id       uuid NOT NULL,
  position         integer NOT NULL,
  catalog_item_id  uuid,
  name             text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  description      text CHECK (length(description) <= 2000),
  unit             text CHECK (length(unit) <= 20),
  quantity         numeric(12, 3) NOT NULL CHECK (quantity > 0 AND quantity <= 1000000),
  unit_price_cents bigint NOT NULL CHECK (unit_price_cents BETWEEN 0 AND 1000000000),
  taxable          boolean NOT NULL,
  amount_cents     bigint NOT NULL CHECK (amount_cents = round(quantity * unit_price_cents)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES catalog_items (tenant_id, id) ON DELETE SET NULL (catalog_item_id)
);
CREATE INDEX ON invoice_lines (tenant_id, invoice_id);

-- When the total falls due. Every invoice has at least one; they always add up to its total.
CREATE TABLE invoice_installments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  invoice_id   uuid NOT NULL,
  position     integer NOT NULL,
  label        text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
  due_on       date NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, invoice_id, position),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE payments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  invoice_id     uuid NOT NULL,
  amount_cents   bigint NOT NULL CHECK (amount_cents > 0),
  method         text NOT NULL CHECK (method IN ('cash', 'check', 'card', 'bank', 'other', 'online')),
  received_on    date NOT NULL,
  reference      text CHECK (length(reference) <= 120),
  recorded_by    uuid,
  -- Set only for payments confirmed by a signed message from the payment provider. Never card details.
  provider       text CHECK (provider IN ('stripe')),
  provider_ref   text,
  refunded_cents bigint NOT NULL DEFAULT 0 CHECK (refunded_cents BETWEEN 0 AND amount_cents),
  refund_note    text CHECK (length(refund_note) <= 1000),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (provider, provider_ref),
  CHECK ((method = 'online') = (provider IS NOT NULL AND provider_ref IS NOT NULL)),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id),
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (recorded_by)
);
CREATE INDEX ON payments (tenant_id, invoice_id);
CREATE INDEX ON payments (tenant_id, received_on);

-- The customer's own account at the payment provider. The agency never holds their money.
CREATE TABLE payment_accounts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL UNIQUE REFERENCES tenants ON DELETE CASCADE,
  provider     text NOT NULL DEFAULT 'stripe' CHECK (provider IN ('stripe')),
  account_ref  text NOT NULL UNIQUE,
  ready        boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

-- What happened to a job, estimate or invoice, for the timeline. Append-only. No actor means the customer
-- did it themselves, or the payment provider reported it.
CREATE TABLE work_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  job_id        uuid,
  estimate_id   uuid,
  invoice_id    uuid,
  kind          text NOT NULL CHECK (kind ~ '^(job|estimate|invoice)\.[a-z_]+$'),
  details       jsonb NOT NULL DEFAULT '{}',
  actor_user_id uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (num_nonnulls(job_id, estimate_id, invoice_id) = 1),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, estimate_id) REFERENCES estimates (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, actor_user_id) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (actor_user_id)
);
CREATE INDEX ON work_events (tenant_id, job_id) WHERE job_id IS NOT NULL;
CREATE INDEX ON work_events (tenant_id, estimate_id) WHERE estimate_id IS NOT NULL;
CREATE INDEX ON work_events (tenant_id, invoice_id) WHERE invoice_id IS NOT NULL;

-- --------------------------------------------------------------------------- access

DO $$
DECLARE
  everyone text[] := '{owner,admin,manager,sales,technician,receptionist}';
  office   text[] := '{owner,admin,manager,sales,receptionist}';
  sellers  text[] := '{owner,admin,manager,sales}';
  managers text[] := '{owner,admin,manager}';
  desk     text[] := '{owner,admin,manager,receptionist}';
  t        text;
BEGIN
  PERFORM app.protect_tenant_table('counters', office, office, '{}');
  PERFORM app.protect_tenant_table('catalog_items', office, managers, managers);
  PERFORM app.protect_tenant_table('estimates', office, sellers, sellers);
  PERFORM app.protect_tenant_table('estimate_lines', office, sellers, sellers);
  PERFORM app.protect_tenant_table('invoices', office, managers, managers);
  PERFORM app.protect_tenant_table('invoice_lines', office, managers, managers);
  PERFORM app.protect_tenant_table('invoice_installments', office, managers, managers);
  PERFORM app.protect_tenant_table('payments', office, desk, '{}');
  PERFORM app.protect_tenant_table('payment_accounts', office, '{owner}', '{owner}');
  PERFORM app.protect_tenant_table('jobs', office, office, managers);
  PERFORM app.protect_tenant_table('appointments', office, office, office);
  PERFORM app.protect_tenant_table('appointment_people', office, office, office);
  PERFORM app.protect_tenant_table('job_checklist_items', office, office, office);
  PERFORM app.protect_tenant_table('job_time', office, office, office);
  PERFORM app.protect_tenant_table('work_events', office, everyone, '{}');
  FOREACH t IN ARRAY ARRAY['payments', 'work_events'] LOOP EXECUTE format('DROP POLICY tenant_delete ON %I', t); EXECUTE format('REVOKE DELETE ON %I FROM os_app', t); END LOOP;
END $$;
DROP POLICY tenant_update ON work_events;
REVOKE UPDATE ON work_events, payments FROM os_app;
GRANT UPDATE (refunded_cents, refund_note) ON payments TO os_app;
-- A person can only record a payment in their own name, and can't claim the provider confirmed it.
ALTER POLICY tenant_insert ON payments WITH CHECK (
  tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) IN ('owner', 'admin', 'manager', 'receptionist')
  AND provider IS NULL AND recorded_by = app.user_id());
ALTER POLICY tenant_update ON payments
  USING (tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) IN ('owner', 'admin', 'manager') AND provider IS NULL)
  WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()));

-- ---------------------------------------------------------------------- technicians
-- A technician works from their own calendar. They reach a job, its customer, its address and its photos
-- only while a visit that isn't cancelled is assigned to them. They never see prices, leads or the
-- rest of the customer list.

CREATE FUNCTION app.my_appointments() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.id FROM public.appointments a JOIN public.appointment_people p ON p.tenant_id = a.tenant_id AND p.appointment_id = a.id
  WHERE a.tenant_id = app.tenant_id() AND p.user_id = app.user_id() AND a.cancelled_at IS NULL
$$;
CREATE FUNCTION app.my_jobs() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT a.job_id FROM public.appointments a WHERE a.tenant_id = app.tenant_id() AND a.job_id IS NOT NULL AND a.id IN (SELECT app.my_appointments())
$$;
CREATE FUNCTION app.my_customers() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT j.customer_id FROM public.jobs j WHERE j.tenant_id = app.tenant_id() AND j.id IN (SELECT app.my_jobs())
  UNION SELECT a.customer_id FROM public.appointments a WHERE a.tenant_id = app.tenant_id() AND a.customer_id IS NOT NULL AND a.id IN (SELECT app.my_appointments())
$$;

DO $$
DECLARE
  tech  text := '(SELECT app.member_role()) = ''technician'' AND ';
  reads text := 'tenant_id = (SELECT app.tenant_id()) AND ' || tech;
  write text := 'tenant_id = (SELECT app.writable_tenant_id()) AND ' || tech;
  r     record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('appointments', 'id IN (SELECT app.my_appointments())'),
    ('appointment_people', 'appointment_id IN (SELECT app.my_appointments())'),
    ('jobs', 'id IN (SELECT app.my_jobs())'),
    ('job_checklist_items', 'job_id IN (SELECT app.my_jobs())'),
    ('job_time', 'job_id IN (SELECT app.my_jobs())'),
    ('work_events', 'job_id IN (SELECT app.my_jobs())'),
    ('timeline_entries', 'job_id IN (SELECT app.my_jobs())'),
    ('files', 'job_id IN (SELECT app.my_jobs())'),
    ('customers', 'id IN (SELECT app.my_customers())'),
    ('customer_contacts', 'customer_id IN (SELECT app.my_customers())'),
    ('customer_addresses', 'customer_id IN (SELECT app.my_customers())')) v(tbl, mine)
  LOOP
    EXECUTE format('CREATE POLICY technician_read ON %I FOR SELECT TO os_app USING (%s)', r.tbl, reads || r.mine);
  END LOOP;
  EXECUTE format('CREATE POLICY technician_update ON jobs FOR UPDATE TO os_app USING (%1$s) WITH CHECK (%1$s)', write || 'id IN (SELECT app.my_jobs())');
  EXECUTE format('CREATE POLICY technician_update ON job_checklist_items FOR UPDATE TO os_app USING (%1$s) WITH CHECK (%1$s)', write || 'job_id IN (SELECT app.my_jobs())');
  EXECUTE format('CREATE POLICY technician_insert ON job_time FOR INSERT TO os_app WITH CHECK (%s)', write || 'job_id IN (SELECT app.my_jobs()) AND user_id = app.user_id()');
  EXECUTE format('CREATE POLICY technician_update ON job_time FOR UPDATE TO os_app USING (%1$s) WITH CHECK (%1$s)', write || 'job_id IN (SELECT app.my_jobs()) AND user_id = app.user_id()');
  EXECUTE format('CREATE POLICY technician_insert ON timeline_entries FOR INSERT TO os_app WITH CHECK (%s)', write || 'job_id IN (SELECT app.my_jobs()) AND author_id = app.user_id()');
  EXECUTE format('CREATE POLICY technician_delete ON timeline_entries FOR DELETE TO os_app USING (%s)', write || 'job_id IN (SELECT app.my_jobs()) AND author_id = app.user_id()');
  EXECUTE format('CREATE POLICY technician_insert ON files FOR INSERT TO os_app WITH CHECK (%s)', write || 'job_id IN (SELECT app.my_jobs()) AND customer_id IN (SELECT app.my_customers()) AND uploaded_by = app.user_id()');
  EXECUTE format('CREATE POLICY technician_update ON files FOR UPDATE TO os_app USING (%1$s) WITH CHECK (%1$s)', write || 'job_id IN (SELECT app.my_jobs()) AND uploaded_by = app.user_id()');
  EXECUTE format('CREATE POLICY technician_delete ON files FOR DELETE TO os_app USING (%s)', write || 'job_id IN (SELECT app.my_jobs()) AND uploaded_by = app.user_id()');
END $$;
-- protect_tenant_table let every role add events. A technician's must belong to one of their jobs, and
-- nobody can sign an event with someone else's name.
ALTER POLICY tenant_insert ON work_events WITH CHECK (
  tenant_id = (SELECT app.writable_tenant_id()) AND actor_user_id = app.user_id()
  AND ((SELECT app.member_role()) <> 'technician' OR job_id IN (SELECT app.my_jobs())));

-- Row-level security decides which rows; this decides which columns. Arguments are what may change.
CREATE FUNCTION app.limit_technician() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user = 'os_app' AND app.member_role() = 'technician' AND (to_jsonb(NEW) - TG_ARGV) <> (to_jsonb(OLD) - TG_ARGV) THEN
    RAISE EXCEPTION 'A technician cannot change that' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER limit_technician BEFORE UPDATE ON jobs FOR EACH ROW
  EXECUTE FUNCTION app.limit_technician('status', 'report', 'completed_at', 'completed_by', 'signer_name', 'signature', 'signed_at', 'updated_at');
CREATE TRIGGER limit_technician BEFORE UPDATE ON job_checklist_items FOR EACH ROW EXECUTE FUNCTION app.limit_technician('done_at', 'done_by');
CREATE TRIGGER limit_technician BEFORE UPDATE ON files FOR EACH ROW EXECUTE FUNCTION app.limit_technician('status', 'preview_type');

-- --------------------------------------------------------------- documents stay honest

-- What a customer approved or was billed can't be rewritten afterwards, by anyone.
CREATE FUNCTION app.freeze_document() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  content text[] := '{number,title,notes,terms,prepared_for,bill_to,currency,discount_kind,discount_value,tax_name,tax_rate,deposit_kind,deposit_value,subtotal_cents,discount_cents,tax_cents,total_cents,deposit_cents,issued_on,key,signer_name,signature,signer_ip,signer_agent,decided_at,decided_via}';
  changed text;
BEGIN
  SELECT n.key INTO changed FROM jsonb_each(to_jsonb(NEW)) n JOIN jsonb_each(to_jsonb(OLD)) o USING (key)
  WHERE n.key = ANY (content) AND n.value IS DISTINCT FROM o.value LIMIT 1;
  IF changed IS NOT NULL OR (OLD.status = 'approved' AND NEW.status <> 'approved') OR (OLD.status = 'issued' AND NEW.status = 'draft') OR (OLD.status = 'void' AND NEW.status <> 'void') THEN
    RAISE EXCEPTION 'This document is final (%)', coalesce(changed, 'status') USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER freeze_document BEFORE UPDATE ON estimates FOR EACH ROW WHEN (OLD.status = 'approved') EXECUTE FUNCTION app.freeze_document();
CREATE TRIGGER freeze_document BEFORE UPDATE ON invoices FOR EACH ROW WHEN (OLD.status <> 'draft') EXECUTE FUNCTION app.freeze_document();

CREATE FUNCTION app.freeze_lines() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  line   jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  before jsonb := to_jsonb(CASE WHEN TG_OP = 'INSERT' THEN NEW ELSE OLD END);
BEGIN
  -- Removing a service from the catalog unlinks it from old documents; the line's own text stays.
  IF TG_OP = 'UPDATE' AND (line - 'catalog_item_id') = (before - 'catalog_item_id') THEN RETURN NEW; END IF;
  -- When the whole document is being deleted it is already gone here, and its lines may go too.
  IF EXISTS (SELECT 1 FROM public.estimates e WHERE e.id IN ((line ->> 'estimate_id')::uuid, (before ->> 'estimate_id')::uuid) AND e.status = 'approved')
     OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.id IN ((line ->> 'invoice_id')::uuid, (before ->> 'invoice_id')::uuid) AND i.status <> 'draft') THEN
    RAISE EXCEPTION 'This document is final (lines)' USING ERRCODE = '23514';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER freeze_lines BEFORE INSERT OR UPDATE OR DELETE ON estimate_lines FOR EACH ROW EXECUTE FUNCTION app.freeze_lines();
CREATE TRIGGER freeze_lines BEFORE INSERT OR UPDATE OR DELETE ON invoice_lines FOR EACH ROW EXECUTE FUNCTION app.freeze_lines();
CREATE TRIGGER freeze_lines BEFORE INSERT OR UPDATE OR DELETE ON invoice_installments FOR EACH ROW EXECUTE FUNCTION app.freeze_lines();

-- An issued invoice's installments add up to its total, whatever wrote them.
CREATE FUNCTION app.check_installments() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (SELECT coalesce(sum(s.amount_cents), -1) FROM public.invoice_installments s WHERE s.tenant_id = NEW.tenant_id AND s.invoice_id = NEW.id) <> NEW.total_cents THEN
    RAISE EXCEPTION 'The installments do not add up to the total' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_installments BEFORE UPDATE ON invoices FOR EACH ROW WHEN (OLD.status = 'draft' AND NEW.status = 'issued') EXECUTE FUNCTION app.check_installments();

CREATE FUNCTION app.guard_paid() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user = 'os_app' THEN RAISE EXCEPTION 'The paid amount comes from payments' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_paid BEFORE UPDATE ON invoices FOR EACH ROW WHEN (OLD.paid_cents <> NEW.paid_cents) EXECUTE FUNCTION app.guard_paid();

-- The invoice is locked first, so two payments taken at the same moment can't both use the last of the balance.
-- Money the provider says has arrived is always recorded, even if it is too much.
CREATE FUNCTION app.apply_payment() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  inv public.invoices;
  paid bigint;
BEGIN
  SELECT * INTO inv FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id FOR UPDATE;
  SELECT coalesce(sum(p.amount_cents - p.refunded_cents), 0) INTO paid FROM public.payments p WHERE p.tenant_id = NEW.tenant_id AND p.invoice_id = NEW.invoice_id;
  IF TG_OP = 'INSERT' AND NEW.provider IS NULL AND (inv.status <> 'issued' OR paid > inv.total_cents) THEN
    RAISE EXCEPTION 'That is more than the invoice still needs' USING ERRCODE = '23514';
  END IF;
  UPDATE public.invoices SET paid_cents = paid, updated_at = now() WHERE tenant_id = NEW.tenant_id AND id = NEW.invoice_id;
  RETURN NEW;
END $$;
CREATE TRIGGER apply_payment AFTER INSERT OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION app.apply_payment();

-- An estimate made for a lead belongs to the customer that lead becomes, whoever links them.
CREATE FUNCTION app.lead_customer() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.estimates SET customer_id = NEW.customer_id WHERE tenant_id = NEW.tenant_id AND lead_id = NEW.id AND customer_id IS NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER lead_customer AFTER UPDATE OF customer_id ON leads FOR EACH ROW WHEN (NEW.customer_id IS NOT NULL) EXECUTE FUNCTION app.lead_customer();

-- Deleting a lead keeps the estimates a customer already has and removes the rest with it.
CREATE FUNCTION app.lead_gone() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.estimates WHERE tenant_id = OLD.tenant_id AND lead_id = OLD.id AND customer_id IS NULL;
  UPDATE public.estimates SET lead_id = NULL WHERE tenant_id = OLD.tenant_id AND lead_id = OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER lead_gone BEFORE DELETE ON leads FOR EACH ROW EXECUTE FUNCTION app.lead_gone();

-- ------------------------------------------------------------------- the customer's side
-- A customer has no account yet (phase 4). The long random key in the link they were sent is the only way
-- in, and these functions are all it can do. They return what the page shows and nothing else.

CREATE FUNCTION app.billing_settings(t uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- A workspace that has never stored a setup runs on the defaults, where billing is on.
  SELECT coalesce(c.document #> '{modules,billing,settings}', '{}') FROM public.tenant_settings s
  JOIN public.tenants w ON w.id = s.tenant_id AND w.status IN ('active', 'suspended')
  LEFT JOIN public.config_versions c ON c.tenant_id = s.tenant_id AND c.version = s.config_version
  WHERE s.tenant_id = t AND (s.config_version IS NULL OR c.document #>> '{modules,billing,enabled}' = 'true')
$$;

CREATE FUNCTION app.public_estimate(doc_key text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'tenantId', e.tenant_id, 'number', e.number, 'title', e.title, 'to', e.prepared_for, 'notes', e.notes, 'terms', e.terms, 'status', e.status, 'revision', e.revision,
    'validUntil', e.valid_until, 'expired', e.valid_until < (now() AT TIME ZONE s.timezone)::date, 'currency', e.currency, 'sentOn', (e.sent_at AT TIME ZONE s.timezone)::date,
    'subtotal', e.subtotal_cents, 'discount', e.discount_cents, 'tax', e.tax_cents, 'taxName', e.tax_name, 'taxRate', e.tax_rate, 'total', e.total_cents, 'deposit', e.deposit_cents,
    'decidedOn', (e.decided_at AT TIME ZONE s.timezone)::date, 'signer', e.signer_name, 'signature', e.signature,
    'letterhead', b.settings ->> 'letterhead', 'email', s.support_email, 'phone', s.support_phone,
    'lines', (SELECT jsonb_agg(jsonb_build_object('name', l.name, 'description', l.description, 'quantity', l.quantity, 'unit', l.unit, 'price', l.unit_price_cents, 'amount', l.amount_cents) ORDER BY l.position)
              FROM public.estimate_lines l WHERE l.tenant_id = e.tenant_id AND l.estimate_id = e.id))
  FROM public.estimates e JOIN public.tenant_settings s ON s.tenant_id = e.tenant_id CROSS JOIN LATERAL (SELECT app.billing_settings(e.tenant_id) AS settings) b
  WHERE e.key = doc_key AND e.status <> 'draft' AND b.settings IS NOT NULL
$$;

-- Returns 'ok', or why not: 'missing', 'changed' (they were looking at an older revision), 'closed' (already
-- answered) or 'expired'.
CREATE FUNCTION app.answer_estimate(doc_key text, seen_revision integer, approve boolean, p_name text, p_signature text, p_reason text, p_ip text, p_agent text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  e  public.estimates;
  tz text;
BEGIN
  SELECT d.* INTO e FROM public.estimates d JOIN public.tenants t ON t.id = d.tenant_id AND t.status = 'active'
  WHERE d.key = doc_key AND d.status <> 'draft' AND app.billing_settings(d.tenant_id) IS NOT NULL FOR UPDATE OF d;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF e.status <> 'sent' THEN RETURN 'closed'; END IF;
  IF e.revision <> seen_revision THEN RETURN 'changed'; END IF;
  SELECT s.timezone INTO tz FROM public.tenant_settings s WHERE s.tenant_id = e.tenant_id;
  IF approve AND e.valid_until < (now() AT TIME ZONE tz)::date THEN RETURN 'expired'; END IF;
  UPDATE public.estimates SET status = CASE WHEN approve THEN 'approved' ELSE 'declined' END, decided_at = now(), decided_via = 'online', signer_name = p_name,
    signature = CASE WHEN approve THEN p_signature END, decline_reason = CASE WHEN approve THEN NULL ELSE p_reason END, signer_ip = p_ip, signer_agent = left(p_agent, 300), updated_at = now()
  WHERE id = e.id;
  INSERT INTO public.work_events (tenant_id, estimate_id, kind, details)
  VALUES (e.tenant_id, e.id, CASE WHEN approve THEN 'estimate.approved' ELSE 'estimate.declined' END, jsonb_strip_nulls(jsonb_build_object('by', p_name, 'note', CASE WHEN approve THEN NULL ELSE p_reason END)));
  INSERT INTO public.audit_log (tenant_id, actor_kind, action, entity_type, entity_id, details, ip)
  VALUES (e.tenant_id, 'system', CASE WHEN approve THEN 'estimate.approved_online' ELSE 'estimate.declined_online' END, 'estimate', e.id::text, jsonb_build_object('number', e.number, 'by', p_name), p_ip);
  RETURN 'ok';
END $$;

CREATE FUNCTION app.public_invoice(doc_key text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'tenantId', i.tenant_id, 'id', i.id, 'number', i.number, 'title', i.title, 'to', i.bill_to, 'notes', i.notes, 'terms', i.terms, 'status', i.status, 'currency', i.currency, 'issuedOn', i.issued_on,
    'subtotal', i.subtotal_cents, 'discount', i.discount_cents, 'tax', i.tax_cents, 'taxName', i.tax_name, 'taxRate', i.tax_rate, 'total', i.total_cents, 'paid', i.paid_cents,
    'today', (now() AT TIME ZONE s.timezone)::date,
    'letterhead', b.settings ->> 'letterhead', 'howToPay', b.settings ->> 'paymentInstructions', 'email', s.support_email, 'phone', s.support_phone,
    'account', (SELECT a.account_ref FROM public.payment_accounts a JOIN public.tenants t ON t.id = a.tenant_id AND t.status = 'active' WHERE a.tenant_id = i.tenant_id AND a.ready),
    'lines', (SELECT jsonb_agg(jsonb_build_object('name', l.name, 'description', l.description, 'quantity', l.quantity, 'unit', l.unit, 'price', l.unit_price_cents, 'amount', l.amount_cents) ORDER BY l.position)
              FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id),
    'installments', (SELECT jsonb_agg(jsonb_build_object('label', n.label, 'dueOn', n.due_on, 'amount', n.amount_cents) ORDER BY n.position)
              FROM public.invoice_installments n WHERE n.tenant_id = i.tenant_id AND n.invoice_id = i.id),
    'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('on', p.received_on, 'method', p.method, 'amount', p.amount_cents, 'refunded', p.refunded_cents) ORDER BY p.received_on, p.created_at), '[]')
              FROM public.payments p WHERE p.tenant_id = i.tenant_id AND p.invoice_id = i.id))
  FROM public.invoices i JOIN public.tenant_settings s ON s.tenant_id = i.tenant_id CROSS JOIN LATERAL (SELECT app.billing_settings(i.tenant_id) AS settings) b
  WHERE i.key = doc_key AND i.status <> 'draft' AND b.settings IS NOT NULL
$$;

-- The next three are called only after the payment provider's signature on a message has been checked.
-- The provider account in the message decides the workspace; the invoice has to be one of its own.
CREATE FUNCTION app.record_provider_payment(p_account text, p_ref text, p_invoice uuid, p_amount bigint, p_currency text, p_at timestamptz) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  inv public.invoices;
  tz  text;
  pay uuid;
BEGIN
  SELECT i.* INTO inv FROM public.invoices i JOIN public.payment_accounts a ON a.tenant_id = i.tenant_id
  WHERE a.account_ref = p_account AND i.id = p_invoice AND i.status <> 'draft' FOR UPDATE OF i;
  IF NOT FOUND OR inv.currency <> upper(p_currency) THEN RETURN 'unknown'; END IF;
  SELECT s.timezone INTO tz FROM public.tenant_settings s WHERE s.tenant_id = inv.tenant_id;
  INSERT INTO public.payments (tenant_id, invoice_id, amount_cents, method, received_on, provider, provider_ref)
  VALUES (inv.tenant_id, inv.id, p_amount, 'online', (p_at AT TIME ZONE tz)::date, 'stripe', p_ref)
  ON CONFLICT (provider, provider_ref) DO NOTHING RETURNING id INTO pay;
  IF pay IS NULL THEN RETURN 'repeat'; END IF;
  INSERT INTO public.work_events (tenant_id, invoice_id, kind, details) VALUES (inv.tenant_id, inv.id, 'invoice.paid', jsonb_build_object('amount', p_amount, 'currency', inv.currency, 'method', 'online'));
  INSERT INTO public.audit_log (tenant_id, actor_kind, action, entity_type, entity_id, details)
  VALUES (inv.tenant_id, 'system', 'payment.confirmed', 'invoice', inv.id::text, jsonb_build_object('number', inv.number, 'amount', p_amount, 'currency', inv.currency));
  RETURN 'ok';
END $$;

CREATE FUNCTION app.record_provider_refund(p_account text, p_ref text, p_refunded bigint) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  pay public.payments;
  cur text;
  num integer;
BEGIN
  SELECT p.* INTO pay FROM public.payments p JOIN public.payment_accounts a ON a.tenant_id = p.tenant_id
  WHERE a.account_ref = p_account AND p.provider = 'stripe' AND p.provider_ref = p_ref FOR UPDATE OF p;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;
  -- The message carries the total refunded so far, so an old one arriving late changes nothing.
  IF p_refunded <= pay.refunded_cents THEN RETURN 'repeat'; END IF;
  UPDATE public.payments SET refunded_cents = least(p_refunded, amount_cents), refund_note = 'Refunded in Stripe' WHERE id = pay.id;
  SELECT i.currency, i.number INTO cur, num FROM public.invoices i WHERE i.id = pay.invoice_id;
  INSERT INTO public.work_events (tenant_id, invoice_id, kind, details) VALUES (pay.tenant_id, pay.invoice_id, 'invoice.refunded', jsonb_build_object('amount', p_refunded - pay.refunded_cents, 'currency', cur));
  INSERT INTO public.audit_log (tenant_id, actor_kind, action, entity_type, entity_id, details)
  VALUES (pay.tenant_id, 'system', 'payment.refund_confirmed', 'invoice', pay.invoice_id::text, jsonb_build_object('number', num, 'amount', p_refunded - pay.refunded_cents, 'currency', cur));
  RETURN 'ok';
END $$;

CREATE FUNCTION app.provider_account_status(p_account text, p_ready boolean) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.payment_accounts SET ready = p_ready, updated_at = now() WHERE account_ref = p_account AND ready <> p_ready
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_appointments(), app.my_jobs(), app.my_customers(), app.public_estimate(text), app.public_invoice(text),
  app.answer_estimate(text, integer, boolean, text, text, text, text, text), app.record_provider_payment(text, text, uuid, bigint, text, timestamptz),
  app.record_provider_refund(text, text, bigint), app.provider_account_status(text, boolean) TO os_app;
