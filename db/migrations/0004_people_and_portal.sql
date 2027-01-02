-- Phase 4: working hours, time off, tasks, and the portal a business's own customers sign in to.
--
-- Adds a fourth runtime role, os_portal, used only for requests from those customers. It can read a few
-- columns of one customer's own records, and change something only through the functions at the end.

-- ------------------------------------------------------------------------------- people

CREATE TABLE staff_profiles (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  user_id        uuid NOT NULL,
  title          text CHECK (length(title) <= 120),
  phone          text CHECK (length(phone) <= 40),
  started_on     date,
  -- Customers may book this person from the portal, in their working hours.
  takes_bookings boolean NOT NULL DEFAULT false,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id) ON DELETE CASCADE
);

-- A usual week, in the workspace's time zone. No rows means the hours aren't set, not that they never work.
CREATE TABLE work_hours (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  user_id   uuid NOT NULL,
  weekday   smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- 1 is Monday
  starts    time NOT NULL,
  ends      time NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, user_id, weekday),
  CHECK (ends > starts),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id) ON DELETE CASCADE
);

CREATE TABLE time_off (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  starts_on     date NOT NULL,
  ends_on       date NOT NULL,
  note          text CHECK (length(note) <= 1000),
  status        text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'declined', 'cancelled')),
  decided_by    uuid,
  decided_at    timestamptz,
  decision_note text CHECK (length(decision_note) <= 1000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (ends_on >= starts_on AND ends_on <= starts_on + 366),
  CHECK (status NOT IN ('approved', 'declined') OR decided_at IS NOT NULL),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (decided_by)
);
CREATE INDEX ON time_off (tenant_id, user_id, starts_on);
CREATE INDEX ON time_off (tenant_id, ends_on) WHERE status IN ('requested', 'approved');

-- Work that isn't about one customer or lead; those have follow_ups.
CREATE TABLE tasks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  title        text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  details      text CHECK (length(details) <= 5000),
  due_on       date,
  assigned_to  uuid,
  completed_at timestamptz,
  completed_by uuid,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, assigned_to) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (assigned_to),
  FOREIGN KEY (tenant_id, completed_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (completed_by),
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by)
);
CREATE INDEX ON tasks (tenant_id, assigned_to, due_on) WHERE completed_at IS NULL;
CREATE INDEX ON audit_log (tenant_id, actor_user_id, id DESC);

-- ------------------------------------------------------------------- the customer portal

-- Someone at a customer who may sign in. An email opens one customer's portal per workspace.
CREATE TABLE portal_accounts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_id  uuid NOT NULL,
  email        text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  revoked_at   timestamptz,
  last_seen_at timestamptz,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, email),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by)
);
CREATE INDEX ON portal_accounts (tenant_id, customer_id);

-- One-time sign-in links. Only hashes are kept, and no runtime role can read those.
CREATE TABLE portal_links (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  account_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL CHECK (expires_at <= created_at + interval '8 days'),
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, account_id) REFERENCES portal_accounts (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ON portal_links (tenant_id, account_id);

CREATE TABLE portal_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  account_id   uuid NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, account_id) REFERENCES portal_accounts (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ON portal_sessions (tenant_id, account_id);

CREATE TABLE service_requests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  account_id  uuid,
  details     text NOT NULL CHECK (length(btrim(details)) BETWEEN 1 AND 5000),
  address_id  uuid,
  new_address text CHECK (length(new_address) <= 400),
  preferred   text CHECK (length(preferred) <= 300),
  status      text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'declined')),
  reply       text CHECK (length(reply) <= 5000),
  job_id      uuid,
  handled_by  uuid,
  handled_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((status = 'new') = (handled_at IS NULL)),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, account_id) REFERENCES portal_accounts (tenant_id, id) ON DELETE SET NULL (account_id),
  FOREIGN KEY (tenant_id, address_id) REFERENCES customer_addresses (tenant_id, id) ON DELETE SET NULL (address_id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id) ON DELETE SET NULL (job_id),
  FOREIGN KEY (tenant_id, handled_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (handled_by)
);
CREATE INDEX ON service_requests (tenant_id, status, created_at);
CREATE INDEX ON service_requests (tenant_id, customer_id);

-- One conversation per customer. from_customer says which side wrote it, even after the author is gone.
CREATE TABLE portal_messages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_id   uuid NOT NULL,
  from_customer boolean NOT NULL,
  account_id    uuid,
  author_id     uuid,
  body          text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 5000),
  read_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (CASE WHEN from_customer THEN author_id IS NULL ELSE account_id IS NULL END),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, account_id) REFERENCES portal_accounts (tenant_id, id) ON DELETE SET NULL (account_id),
  FOREIGN KEY (tenant_id, author_id) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (author_id)
);
CREATE INDEX ON portal_messages (tenant_id, customer_id, created_at);
CREATE INDEX ON portal_messages (tenant_id, created_at) WHERE from_customer AND read_at IS NULL;

-- A document sent to a customer to sign in the portal: text typed here, or a file with its fingerprint.
CREATE TABLE agreements (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_id    uuid NOT NULL,
  title          text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  body           text CHECK (length(body) <= 50000),
  file_id        uuid,
  file_sha256    text CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  status         text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'signed', 'declined', 'cancelled')),
  decided_at     timestamptz,
  account_id     uuid,
  signer_name    text CHECK (length(signer_name) <= 160),
  signer_email   text,
  signature      text CHECK (length(signature) <= 20000 AND signature ~ '^[ML0-9 ]+$'),
  signer_ip      text,
  signer_agent   text CHECK (length(signer_agent) <= 300),
  decline_reason text CHECK (length(decline_reason) <= 1000),
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (num_nonnulls(nullif(btrim(body), ''), file_id) = 1),
  CHECK ((file_id IS NULL) = (file_sha256 IS NULL)),
  CHECK ((status = 'sent') = (decided_at IS NULL)),
  CHECK (status NOT IN ('signed', 'declined') OR (signer_name IS NOT NULL AND signer_email IS NOT NULL)),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  -- No action: a file someone was asked to sign stays as long as the request does.
  FOREIGN KEY (tenant_id, file_id) REFERENCES files (tenant_id, id),
  FOREIGN KEY (tenant_id, account_id) REFERENCES portal_accounts (tenant_id, id) ON DELETE SET NULL (account_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by)
);
CREATE INDEX ON agreements (tenant_id, customer_id);
CREATE INDEX ON agreements (tenant_id, file_id) WHERE file_id IS NOT NULL;

-- Set when staff show a file to the customer. Everything else stays internal.
ALTER TABLE files ADD COLUMN shared_at timestamptz;
-- Set when the customer booked the visit themselves.
ALTER TABLE appointments ADD COLUMN portal_account_id uuid;
ALTER TABLE appointments ADD FOREIGN KEY (tenant_id, portal_account_id) REFERENCES portal_accounts (tenant_id, id) ON DELETE SET NULL (portal_account_id);
CREATE INDEX ON appointments (tenant_id, starts_at) WHERE portal_account_id IS NOT NULL;

ALTER TABLE audit_log DROP CONSTRAINT audit_log_actor_kind_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_actor_kind_check CHECK (actor_kind IN ('member', 'agency', 'system', 'customer'));

-- ------------------------------------------------------------------------ access for staff

DO $$
DECLARE
  everyone text[] := '{owner,admin,manager,sales,technician,receptionist}';
  office   text[] := '{owner,admin,manager,sales,receptionist}';
  sellers  text[] := '{owner,admin,manager,sales}';
  managers text[] := '{owner,admin,manager}';
BEGIN
  PERFORM app.protect_tenant_table('staff_profiles', managers, managers, '{}');
  PERFORM app.protect_tenant_table('work_hours', office, managers, managers);
  PERFORM app.protect_tenant_table('time_off', managers, managers, '{}');
  PERFORM app.protect_tenant_table('tasks', everyone, everyone, everyone);
  PERFORM app.protect_tenant_table('portal_accounts', office, office, '{}');
  PERFORM app.protect_tenant_table('portal_links', office, office, '{}');
  PERFORM app.protect_tenant_table('service_requests', office, office, '{}');
  PERFORM app.protect_tenant_table('portal_messages', office, office, '{}');
  PERFORM app.protect_tenant_table('agreements', office, sellers, '{}');
END $$;

-- Everyone sees their own.
CREATE POLICY own_read ON staff_profiles FOR SELECT TO os_app USING (tenant_id = (SELECT app.tenant_id()) AND user_id = app.user_id());
CREATE POLICY own_read ON work_hours FOR SELECT TO os_app USING (tenant_id = (SELECT app.tenant_id()) AND user_id = app.user_id());
CREATE POLICY own_read ON time_off FOR SELECT TO os_app USING (tenant_id = (SELECT app.tenant_id()) AND user_id = app.user_id());
REVOKE DELETE ON staff_profiles, time_off FROM os_app;

-- Asking is for oneself and starts undecided. Nobody but an owner settles their own time off.
ALTER POLICY tenant_insert ON time_off WITH CHECK (
  tenant_id = (SELECT app.writable_tenant_id())
  AND CASE WHEN user_id = app.user_id() AND (SELECT app.member_role()) <> 'owner' THEN status = 'requested' AND decided_by IS NULL
           ELSE (SELECT app.member_role()) IN ('owner', 'admin', 'manager') AND (status = 'requested' OR decided_by = app.user_id()) END);
CREATE POLICY own_update ON time_off FOR UPDATE TO os_app
  USING (tenant_id = (SELECT app.writable_tenant_id()) AND user_id = app.user_id())
  WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()) AND user_id = app.user_id());
CREATE FUNCTION app.guard_time_off() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  settles text[] := '{status,decided_by,decided_at,decision_note}';
BEGIN
  IF current_user <> 'os_app' THEN RETURN NEW; END IF;
  IF (to_jsonb(NEW) - settles) <> (to_jsonb(OLD) - settles) THEN
    RAISE EXCEPTION 'Time off is cancelled and asked for again, not rewritten' USING ERRCODE = '42501';
  END IF;
  IF OLD.user_id = app.user_id() AND app.member_role() <> 'owner' AND (NEW.status <> 'cancelled' OR (NEW.decided_by, NEW.decided_at, NEW.decision_note) IS DISTINCT FROM (OLD.decided_by, OLD.decided_at, OLD.decision_note)) THEN
    RAISE EXCEPTION 'Someone else has to decide this' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_time_off BEFORE UPDATE ON time_off FOR EACH ROW EXECUTE FUNCTION app.guard_time_off();

-- Who is away, for anyone who books people. Says nothing about why.
CREATE FUNCTION app.people_off(p_from date, p_to date) RETURNS TABLE (user_id uuid, starts_on date, ends_on date)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT o.user_id, o.starts_on, o.ends_on FROM public.time_off o
  WHERE o.tenant_id = app.tenant_id() AND o.status = 'approved' AND o.starts_on <= p_to AND o.ends_on >= p_from
    AND (app.member_role() <> 'technician' OR o.user_id = app.user_id())
$$;

-- A task is between the person who gave it and the person who has it. Managers see them all.
ALTER POLICY tenant_read ON tasks USING (tenant_id = (SELECT app.tenant_id())
  AND ((SELECT app.member_role()) IN ('owner', 'admin', 'manager') OR assigned_to = app.user_id() OR created_by = app.user_id()));
ALTER POLICY tenant_insert ON tasks WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()) AND created_by = app.user_id());
ALTER POLICY tenant_update ON tasks
  USING (tenant_id = (SELECT app.writable_tenant_id()) AND ((SELECT app.member_role()) IN ('owner', 'admin', 'manager') OR assigned_to = app.user_id() OR created_by = app.user_id()))
  WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()));
ALTER POLICY tenant_delete ON tasks
  USING (tenant_id = (SELECT app.writable_tenant_id()) AND ((SELECT app.member_role()) IN ('owner', 'admin', 'manager') OR created_by = app.user_id()));
CREATE FUNCTION app.guard_task() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user = 'os_app' AND (NEW.created_by IS DISTINCT FROM OLD.created_by
     OR (app.member_role() NOT IN ('owner', 'admin', 'manager') AND OLD.created_by IS DISTINCT FROM app.user_id()
         AND (to_jsonb(NEW) - '{completed_at,completed_by}'::text[]) <> (to_jsonb(OLD) - '{completed_at,completed_by}'::text[]))) THEN
    RAISE EXCEPTION 'Only the person who gave this task or a manager can change it' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_task BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION app.guard_task();

-- Staff hand out access and links, and never see a link's hash or a customer's session.
REVOKE ALL ON portal_accounts, portal_links, service_requests, portal_messages, agreements FROM os_app;
GRANT SELECT, INSERT, UPDATE (customer_id, name, revoked_at, created_by) ON portal_accounts TO os_app;
GRANT INSERT, SELECT (id, tenant_id, account_id, expires_at, used_at, created_at) ON portal_links TO os_app;
GRANT SELECT, UPDATE (customer_id, status, reply, job_id, handled_by, handled_at) ON service_requests TO os_app;
GRANT SELECT, INSERT, UPDATE (customer_id, read_at) ON portal_messages TO os_app;
GRANT SELECT, INSERT, UPDATE (customer_id, status, decided_at) ON agreements TO os_app;
DROP POLICY tenant_delete ON portal_accounts;
DROP POLICY tenant_delete ON portal_links;
DROP POLICY tenant_update ON portal_links;
DROP POLICY tenant_insert ON service_requests;
DROP POLICY tenant_delete ON service_requests;
DROP POLICY tenant_delete ON portal_messages;
DROP POLICY tenant_delete ON agreements;
DROP POLICY tenant_delete ON staff_profiles;
DROP POLICY tenant_delete ON time_off;
ALTER TABLE portal_sessions ENABLE ROW LEVEL SECURITY;
ALTER POLICY tenant_insert ON portal_messages WITH CHECK (
  tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) <> 'technician' AND NOT from_customer AND author_id = app.user_id());
ALTER POLICY tenant_insert ON agreements WITH CHECK (
  tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) IN ('owner', 'admin', 'manager', 'sales') AND status = 'sent' AND created_by = app.user_id());

-- Only the customer signs or declines, in app.portal_sign. What they were shown never changes.
CREATE FUNCTION app.guard_agreement() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (NEW.title, NEW.body, NEW.file_id, NEW.file_sha256, NEW.created_at) IS DISTINCT FROM (OLD.title, OLD.body, OLD.file_id, OLD.file_sha256, OLD.created_at)
     OR (OLD.status <> 'sent' AND (NEW.status, NEW.decided_at, NEW.signer_name, NEW.signer_email, NEW.signature, NEW.signer_ip, NEW.signer_agent, NEW.decline_reason)
         IS DISTINCT FROM (OLD.status, OLD.decided_at, OLD.signer_name, OLD.signer_email, OLD.signature, OLD.signer_ip, OLD.signer_agent, OLD.decline_reason)) THEN
    RAISE EXCEPTION 'This document is final' USING ERRCODE = '23514';
  END IF;
  IF current_user = 'os_app' AND NEW.status <> OLD.status AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'Only the customer can sign' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_agreement BEFORE UPDATE ON agreements FOR EACH ROW EXECUTE FUNCTION app.guard_agreement();

-- Taking access away ends every session and link at once, so giving it back later starts clean.
CREATE FUNCTION app.portal_revoked() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.portal_sessions WHERE tenant_id = NEW.tenant_id AND account_id = NEW.id;
  DELETE FROM public.portal_links WHERE tenant_id = NEW.tenant_id AND account_id = NEW.id;
  RETURN NEW;
END $$;
CREATE TRIGGER portal_revoked AFTER UPDATE OF revoked_at ON portal_accounts FOR EACH ROW WHEN (NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION app.portal_revoked();

-- ------------------------------------------------------------------- who is signed in to the portal
-- The app passes the hash of the session it was given, never a customer's id. The database finds the
-- customer itself, on every query, so there is no id to forge.

CREATE FUNCTION app.module_on(t uuid, module text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- A workspace that has never stored a setup runs on the defaults, where everything is on.
  SELECT coalesce((SELECT s.config_version IS NULL OR c.document #>> ARRAY['modules', module, 'enabled'] = 'true'
    FROM public.tenant_settings s LEFT JOIN public.config_versions c ON c.tenant_id = s.tenant_id AND c.version = s.config_version WHERE s.tenant_id = t), false)
$$;

CREATE FUNCTION app.portal_session() RETURNS TABLE (session_id uuid, account_id uuid, tenant_id uuid, customer_id uuid, name text, email text, writable boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id, a.id, a.tenant_id, a.customer_id, a.name, a.email, t.status = 'active'
  FROM public.portal_sessions s
  JOIN public.portal_accounts a ON a.tenant_id = s.tenant_id AND a.id = s.account_id AND a.revoked_at IS NULL
  JOIN public.customers c ON c.tenant_id = a.tenant_id AND c.id = a.customer_id AND c.archived_at IS NULL
  JOIN public.tenants t ON t.id = a.tenant_id AND t.status IN ('active', 'suspended')
  WHERE s.token_hash = nullif(current_setting('app.portal_session', true), '') AND s.expires_at > now() AND s.last_seen_at > now() - interval '14 days'
    AND app.module_on(a.tenant_id, 'portal')
$$;
CREATE FUNCTION app.portal_tenant() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT p.tenant_id FROM app.portal_session() p $$;
CREATE FUNCTION app.portal_customer() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT p.customer_id FROM app.portal_session() p $$;
-- The signed-in customer's workspace, if it has this feature on.
CREATE FUNCTION app.portal_has(module text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT app.module_on(app.portal_tenant(), module) $$;

-- Rows are limited by these policies and columns by the grants below: crew notes, prices on jobs, tags,
-- who recorded what and everyone else's records are out of reach of this role whatever it is asked.
DO $$
DECLARE
  mine text := 'tenant_id = (SELECT app.portal_tenant()) AND ';
  r    record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('customers', 'id = (SELECT app.portal_customer())'),
    ('customer_addresses', 'customer_id = (SELECT app.portal_customer())'),
    ('jobs', 'customer_id = (SELECT app.portal_customer()) AND (SELECT app.portal_has(''jobs''))'),
    ('appointments', 'cancelled_at IS NULL AND (SELECT app.portal_has(''jobs'')) AND (customer_id = (SELECT app.portal_customer()) OR job_id IN (SELECT j.id FROM public.jobs j))'),
    ('estimates', 'customer_id = (SELECT app.portal_customer()) AND status <> ''draft'' AND (SELECT app.portal_has(''billing''))'),
    ('invoices', 'customer_id = (SELECT app.portal_customer()) AND status <> ''draft'' AND (SELECT app.portal_has(''billing''))'),
    ('invoice_installments', 'invoice_id IN (SELECT i.id FROM public.invoices i)'),
    ('agreements', 'customer_id = (SELECT app.portal_customer()) AND status <> ''cancelled'''),
    ('files', 'customer_id = (SELECT app.portal_customer()) AND status = ''ready'' AND (shared_at IS NOT NULL OR id IN (SELECT g.file_id FROM public.agreements g))'),
    ('service_requests', 'customer_id = (SELECT app.portal_customer())'),
    ('portal_messages', 'customer_id = (SELECT app.portal_customer())')) v(tbl, limited)
  LOOP
    EXECUTE format('CREATE POLICY portal_read ON %I FOR SELECT TO os_portal USING (%s)', r.tbl, mine || r.limited);
  END LOOP;
END $$;
CREATE POLICY portal_read ON tenant_settings FOR SELECT TO os_portal USING (tenant_id = (SELECT app.portal_tenant()));

GRANT USAGE ON SCHEMA public, app TO os_portal;
GRANT SELECT (tenant_id, display_name, timezone, currency, support_email, support_phone) ON tenant_settings TO os_portal;
GRANT SELECT (id, tenant_id, name, email, phone) ON customers TO os_portal;
GRANT SELECT (id, tenant_id, customer_id, label, line1, line2, city, region, postal_code, created_at) ON customer_addresses TO os_portal;
GRANT SELECT (id, tenant_id, customer_id, address_id, number, title, scope, customer_instructions, status, report, completed_at, signer_name, signed_at, created_at) ON jobs TO os_portal;
GRANT SELECT (id, tenant_id, customer_id, job_id, title, starts_at, ends_at, cancelled_at, portal_account_id) ON appointments TO os_portal;
GRANT SELECT (id, tenant_id, customer_id, number, key, title, status, valid_until, total_cents, currency, sent_at, decided_at) ON estimates TO os_portal;
GRANT SELECT (id, tenant_id, customer_id, job_id, number, key, title, status, total_cents, paid_cents, currency, issued_on) ON invoices TO os_portal;
GRANT SELECT (tenant_id, invoice_id, position, due_on, amount_cents) ON invoice_installments TO os_portal;
GRANT SELECT (id, tenant_id, customer_id, title, body, file_id, status, decided_at, signer_name, signature, decline_reason, created_at) ON agreements TO os_portal;
GRANT SELECT (id, tenant_id, customer_id, job_id, phase, name, size, preview_type, status, shared_at, created_at) ON files TO os_portal;
GRANT SELECT (id, tenant_id, customer_id, details, address_id, new_address, preferred, status, reply, job_id, created_at) ON service_requests TO os_portal;
GRANT SELECT (id, tenant_id, customer_id, from_customer, body, read_at, created_at) ON portal_messages TO os_portal;

-- ------------------------------------------------------------------------------- signing in

CREATE FUNCTION app.portal_link(p_hash text) RETURNS TABLE (link_id uuid, account_id uuid, tenant_id uuid, name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT l.id, a.id, a.tenant_id, a.name
  FROM public.portal_links l
  JOIN public.portal_accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id AND a.revoked_at IS NULL
  JOIN public.customers c ON c.tenant_id = a.tenant_id AND c.id = a.customer_id AND c.archived_at IS NULL
  JOIN public.tenants t ON t.id = a.tenant_id AND t.status IN ('active', 'suspended')
  WHERE l.token_hash = p_hash AND l.used_at IS NULL AND l.expires_at > now() AND app.module_on(a.tenant_id, 'portal')
$$;

-- Whether this workspace has a portal at all, for its public sign-in page.
CREATE FUNCTION app.portal_open(t uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenants w WHERE w.id = t AND w.status IN ('active', 'suspended')) AND app.module_on(t, 'portal')
$$;

-- Stores a half-hour link for someone who already has access. False for anyone else; the page never says which.
CREATE FUNCTION app.portal_ask_link(t uuid, p_email text, p_hash text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT app.portal_open(t) THEN RETURN false; END IF;
  INSERT INTO public.portal_links (tenant_id, account_id, token_hash, expires_at)
  SELECT a.tenant_id, a.id, p_hash, now() + interval '30 minutes'
  FROM public.portal_accounts a JOIN public.customers c ON c.tenant_id = a.tenant_id AND c.id = a.customer_id AND c.archived_at IS NULL
  WHERE a.tenant_id = t AND a.email = p_email AND a.revoked_at IS NULL;
  RETURN FOUND;
END $$;

CREATE FUNCTION app.portal_enter(p_hash text, p_session_hash text, p_ip text, p_agent text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  l record;
BEGIN
  SELECT * INTO l FROM app.portal_link(p_hash);
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.portal_links SET used_at = now() WHERE id = l.link_id AND used_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM public.portal_sessions WHERE tenant_id = l.tenant_id AND account_id = l.account_id AND (expires_at < now() OR last_seen_at < now() - interval '14 days');
  INSERT INTO public.portal_sessions (tenant_id, account_id, token_hash, ip, user_agent, expires_at) VALUES (l.tenant_id, l.account_id, p_session_hash, p_ip, left(p_agent, 300), now() + interval '60 days');
  UPDATE public.portal_accounts SET last_seen_at = now() WHERE id = l.account_id;
  INSERT INTO public.audit_log (tenant_id, actor_kind, action, entity_type, entity_id, details, ip)
  VALUES (l.tenant_id, 'customer', 'portal.signed_in', 'portal', l.account_id::text, jsonb_build_object('by', l.name), p_ip);
  RETURN true;
END $$;

CREATE FUNCTION app.portal_settings(t uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT c.document #> '{modules,portal,settings}' FROM public.tenant_settings s JOIN public.config_versions c ON c.tenant_id = s.tenant_id AND c.version = s.config_version WHERE s.tenant_id = t), '{}')
$$;

-- Who is signed in and what their pages need. Also keeps the session alive.
CREATE FUNCTION app.portal_me() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me record;
BEGIN
  SELECT * INTO me FROM app.portal_session();
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.portal_sessions SET last_seen_at = now() WHERE id = me.session_id AND last_seen_at < now() - interval '5 minutes';
  IF FOUND THEN UPDATE public.portal_accounts SET last_seen_at = now() WHERE id = me.account_id; END IF;
  RETURN jsonb_build_object('accountId', me.account_id, 'tenantId', me.tenant_id, 'name', me.name, 'email', me.email, 'writable', me.writable, 'settings', app.portal_settings(me.tenant_id),
    'jobs', app.module_on(me.tenant_id, 'jobs'), 'billing', app.module_on(me.tenant_id, 'billing'), 'staff', app.module_on(me.tenant_id, 'staff'));
END $$;

CREATE FUNCTION app.portal_leave() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.portal_sessions WHERE id = (SELECT p.session_id FROM app.portal_session() p)
$$;

-- --------------------------------------------------------------------- what a customer can do

-- First names only, and only for the customer's own visits.
CREATE FUNCTION app.portal_crew(p_appointment uuid) RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT array_agg(split_part(btrim(u.name), ' ', 1) ORDER BY u.name)
  FROM app.portal_session() me
  JOIN public.appointments a ON a.tenant_id = me.tenant_id AND a.id = p_appointment
  LEFT JOIN public.jobs j ON j.tenant_id = a.tenant_id AND j.id = a.job_id
  JOIN public.appointment_people p ON p.tenant_id = a.tenant_id AND p.appointment_id = a.id
  JOIN public.users u ON u.id = p.user_id
  WHERE coalesce(a.customer_id, j.customer_id) = me.customer_id
$$;

CREATE FUNCTION app.portal_request(p_details text, p_address uuid, p_new_address text, p_preferred text, p_ip text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me record;
  r  uuid;
BEGIN
  SELECT * INTO me FROM app.portal_session() p WHERE p.writable;
  IF NOT FOUND THEN RETURN 'closed'; END IF;
  IF p_address IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customer_addresses a WHERE a.tenant_id = me.tenant_id AND a.customer_id = me.customer_id AND a.id = p_address) THEN RETURN 'address'; END IF;
  INSERT INTO public.service_requests (tenant_id, customer_id, account_id, details, address_id, new_address, preferred)
  VALUES (me.tenant_id, me.customer_id, me.account_id, p_details, p_address, p_new_address, p_preferred) RETURNING id INTO r;
  INSERT INTO public.audit_log (tenant_id, actor_kind, action, entity_type, entity_id, details, ip)
  VALUES (me.tenant_id, 'customer', 'portal.requested', 'customer', me.customer_id::text, jsonb_build_object('by', me.name, 'request', r), p_ip);
  RETURN 'ok';
END $$;

CREATE FUNCTION app.portal_message(p_body text, p_ip text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me record;
BEGIN
  SELECT * INTO me FROM app.portal_session() p WHERE p.writable;
  IF NOT FOUND THEN RETURN 'closed'; END IF;
  INSERT INTO public.portal_messages (tenant_id, customer_id, from_customer, account_id, body) VALUES (me.tenant_id, me.customer_id, true, me.account_id, p_body);
  INSERT INTO public.audit_log (tenant_id, actor_kind, action, entity_type, entity_id, details, ip)
  VALUES (me.tenant_id, 'customer', 'portal.wrote', 'customer', me.customer_id::text, jsonb_build_object('by', me.name), p_ip);
  RETURN 'ok';
END $$;

CREATE FUNCTION app.portal_read_messages() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.portal_messages m SET read_at = now() FROM app.portal_session() me
  WHERE m.tenant_id = me.tenant_id AND m.customer_id = me.customer_id AND NOT m.from_customer AND m.read_at IS NULL
$$;

-- 'missing' when it was withdrawn, 'done' when it was already answered.
CREATE FUNCTION app.portal_sign(p_agreement uuid, p_sign boolean, p_name text, p_signature text, p_reason text, p_ip text, p_agent text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me record;
  g  public.agreements;
BEGIN
  SELECT * INTO me FROM app.portal_session() p WHERE p.writable;
  IF NOT FOUND THEN RETURN 'closed'; END IF;
  SELECT x.* INTO g FROM public.agreements x WHERE x.tenant_id = me.tenant_id AND x.customer_id = me.customer_id AND x.id = p_agreement AND x.status <> 'cancelled' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF g.status <> 'sent' THEN RETURN 'done'; END IF;
  UPDATE public.agreements SET status = CASE WHEN p_sign THEN 'signed' ELSE 'declined' END, decided_at = now(), account_id = me.account_id, signer_name = p_name, signer_email = me.email,
    signature = CASE WHEN p_sign THEN p_signature END, decline_reason = CASE WHEN p_sign THEN NULL ELSE p_reason END, signer_ip = p_ip, signer_agent = left(p_agent, 300)
  WHERE id = g.id;
  INSERT INTO public.audit_log (tenant_id, actor_kind, action, entity_type, entity_id, details, ip)
  VALUES (me.tenant_id, 'customer', CASE WHEN p_sign THEN 'agreement.signed' ELSE 'agreement.declined' END, 'customer', me.customer_id::text, jsonb_build_object('by', p_name, 'title', g.title), p_ip);
  RETURN 'ok';
END $$;

-- Times one of the people who take online bookings is working and free for that long. Internal: says who.
CREATE FUNCTION app.open_times(t uuid, p_minutes integer, p_from timestamptz, p_to timestamptz) RETURNS TABLE (starts_at timestamptz, user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT x.at, h.user_id
  FROM public.tenant_settings s
  CROSS JOIN LATERAL generate_series((p_from AT TIME ZONE s.timezone)::date::timestamp, (p_to AT TIME ZONE s.timezone)::date::timestamp, interval '1 day') d(day)
  JOIN public.work_hours h ON h.tenant_id = s.tenant_id AND h.weekday = extract(isodow FROM d.day)
  JOIN public.staff_profiles f ON f.tenant_id = h.tenant_id AND f.user_id = h.user_id AND f.takes_bookings
  JOIN public.memberships m ON m.tenant_id = h.tenant_id AND m.user_id = h.user_id AND m.status = 'active'
  CROSS JOIN LATERAL generate_series(d.day + h.starts, d.day + h.ends - make_interval(mins => p_minutes), interval '30 minutes') c(local)
  CROSS JOIN LATERAL (SELECT c.local AT TIME ZONE s.timezone AS at) x
  WHERE s.tenant_id = t AND x.at BETWEEN p_from AND p_to
    AND NOT EXISTS (SELECT 1 FROM public.time_off o WHERE o.tenant_id = t AND o.user_id = h.user_id AND o.status = 'approved' AND d.day::date BETWEEN o.starts_on AND o.ends_on)
    AND NOT EXISTS (
      SELECT 1 FROM public.appointments a JOIN public.appointment_people p ON p.tenant_id = a.tenant_id AND p.appointment_id = a.id LEFT JOIN public.jobs j ON j.tenant_id = a.tenant_id AND j.id = a.job_id
      WHERE a.tenant_id = t AND p.user_id = h.user_id AND a.cancelled_at IS NULL AND (j.id IS NULL OR j.status IN ('open', 'in_progress'))
        AND a.starts_at < x.at + make_interval(mins => p_minutes) AND a.ends_at > x.at)
$$;

-- The kind of visit asked for, as the owner set it up, or nothing when booking isn't on.
CREATE FUNCTION app.portal_visit_type(p_key text) RETURNS TABLE (name text, minutes integer, earliest timestamptz, latest timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT v ->> 'name', (v ->> 'minutes')::integer, now() + make_interval(hours => coalesce((c.s ->> 'noticeHours')::integer, 24)), now() + make_interval(days => coalesce((c.s ->> 'daysAhead')::integer, 30))
  FROM app.portal_session() me CROSS JOIN LATERAL (SELECT app.portal_settings(me.tenant_id) AS s) c CROSS JOIN LATERAL jsonb_array_elements(c.s -> 'visitTypes') v
  WHERE v ->> 'key' = p_key AND app.module_on(me.tenant_id, 'jobs') AND app.module_on(me.tenant_id, 'staff')
$$;

CREATE FUNCTION app.portal_times(p_key text) RETURNS SETOF timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT o.starts_at FROM app.portal_session() me CROSS JOIN app.portal_visit_type(p_key) v CROSS JOIN LATERAL app.open_times(me.tenant_id, v.minutes, v.earliest, v.latest) o ORDER BY 1
$$;

-- Checks again under a lock that staff booking also takes, so the last free time is given out once.
CREATE FUNCTION app.portal_book(p_key text, p_start timestamptz, p_notes text, p_ip text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me   record;
  v    record;
  who  uuid;
  appt uuid;
BEGIN
  SELECT * INTO me FROM app.portal_session() p WHERE p.writable;
  IF NOT FOUND THEN RETURN 'closed'; END IF;
  SELECT * INTO v FROM app.portal_visit_type(p_key);
  IF NOT FOUND THEN RETURN 'type'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me.tenant_id::text, 4));
  IF (SELECT count(*) FROM public.appointments a WHERE a.tenant_id = me.tenant_id AND a.customer_id = me.customer_id AND a.portal_account_id IS NOT NULL AND a.cancelled_at IS NULL AND a.starts_at > now()) >= 5 THEN RETURN 'many'; END IF;
  -- Of the people who are free, the one with the least booked that day.
  SELECT o.user_id INTO who FROM app.open_times(me.tenant_id, v.minutes, greatest(v.earliest, p_start), least(v.latest, p_start)) o
  WHERE o.starts_at = p_start
  ORDER BY (SELECT count(*) FROM public.appointment_people p JOIN public.appointments a ON a.tenant_id = p.tenant_id AND a.id = p.appointment_id
            WHERE p.tenant_id = me.tenant_id AND p.user_id = o.user_id AND a.cancelled_at IS NULL AND a.starts_at BETWEEN p_start - interval '12 hours' AND p_start + interval '12 hours'), o.user_id LIMIT 1;
  IF who IS NULL THEN RETURN 'taken'; END IF;
  INSERT INTO public.appointments (tenant_id, customer_id, title, notes, starts_at, ends_at, portal_account_id)
  VALUES (me.tenant_id, me.customer_id, v.name, p_notes, p_start, p_start + make_interval(mins => v.minutes), me.account_id) RETURNING id INTO appt;
  INSERT INTO public.appointment_people (tenant_id, appointment_id, user_id) VALUES (me.tenant_id, appt, who);
  INSERT INTO public.audit_log (tenant_id, actor_kind, action, entity_type, entity_id, details, ip)
  VALUES (me.tenant_id, 'customer', 'portal.booked', 'customer', me.customer_id::text, jsonb_build_object('by', me.name, 'title', v.name, 'at', p_start), p_ip);
  RETURN 'ok';
END $$;

-- Only visits they booked themselves, and not at the last minute.
CREATE FUNCTION app.portal_cancel(p_appointment uuid, p_ip text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me record;
  a  public.appointments;
BEGIN
  SELECT * INTO me FROM app.portal_session() p WHERE p.writable;
  IF NOT FOUND THEN RETURN 'closed'; END IF;
  SELECT x.* INTO a FROM public.appointments x WHERE x.tenant_id = me.tenant_id AND x.customer_id = me.customer_id AND x.id = p_appointment AND x.portal_account_id IS NOT NULL AND x.cancelled_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF a.starts_at < now() + make_interval(hours => coalesce((app.portal_settings(me.tenant_id) ->> 'noticeHours')::integer, 24)) THEN RETURN 'late'; END IF;
  UPDATE public.appointments SET cancelled_at = now(), updated_at = now() WHERE id = a.id;
  INSERT INTO public.audit_log (tenant_id, actor_kind, action, entity_type, entity_id, details, ip)
  VALUES (me.tenant_id, 'customer', 'portal.cancelled', 'customer', me.customer_id::text, jsonb_build_object('by', me.name, 'title', a.title, 'at', a.starts_at), p_ip);
  RETURN 'ok';
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.people_off(date, date) TO os_app;
GRANT EXECUTE ON FUNCTION app.portal_tenant(), app.portal_customer(), app.portal_has(text), app.portal_open(uuid), app.portal_link(text), app.portal_ask_link(uuid, text, text), app.portal_enter(text, text, text, text),
  app.portal_me(), app.portal_leave(), app.portal_crew(uuid), app.portal_request(text, uuid, text, text, text), app.portal_message(text, text), app.portal_read_messages(),
  app.portal_sign(uuid, boolean, text, text, text, text, text), app.portal_times(text), app.portal_book(text, timestamptz, text, text), app.portal_cancel(uuid, text) TO os_portal;
