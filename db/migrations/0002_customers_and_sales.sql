-- Phase 2: versioned workspace configuration, customer records and the sales pipeline.

-- ------------------------------------------------------------------ isolation by role
-- As app.protect_tenant_table(tbl), but only the named roles may read, write or delete.

CREATE FUNCTION app.protect_tenant_table(tbl regclass, readers text[], writers text[], deleters text[]) RETURNS void
  LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  can_read   text := format('tenant_id = (SELECT app.tenant_id()) AND (SELECT app.member_role()) = ANY (%L::text[])', readers);
  can_write  text := format('tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) = ANY (%L::text[])', writers);
  can_delete text := format('tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) = ANY (%L::text[])', deleters);
BEGIN
  PERFORM app.protect_tenant_table(tbl);
  EXECUTE format('ALTER POLICY tenant_read ON %s USING (%s)', tbl, can_read);
  EXECUTE format('ALTER POLICY tenant_insert ON %s WITH CHECK (%s)', tbl, can_write);
  EXECUTE format('ALTER POLICY tenant_update ON %s USING (%s) WITH CHECK (%s)', tbl, can_write, can_write);
  EXECUTE format('ALTER POLICY tenant_delete ON %s USING (%s)', tbl, can_delete);
END $$;

-- What two records are compared by when looking for duplicates.
CREATE FUNCTION app.phone_key(phone text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT nullif(regexp_replace(regexp_replace(regexp_replace(phone, '(x|ext|#).*$', '', 'i'), '\D', '', 'g'), '^1(?=\d{10}$)', ''), '')
$$;
CREATE FUNCTION app.name_key(name text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT nullif(regexp_replace(regexp_replace(lower(name), '[\s,.]+(llc|l\.l\.c|inc|corp|co|ltd)\.?\s*$', ''), '[^[:alnum:]]+', '', 'g'), '')
$$;

-- -------------------------------------------------------------------- configuration
-- One immutable, validated document per version. tenant_settings.config_version says which is live.

CREATE TABLE config_versions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  version    integer NOT NULL CHECK (version > 0),
  document   jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  -- The changes that produced this version from the one before it.
  changes    jsonb NOT NULL DEFAULT '[]',
  source     text NOT NULL CHECK (source IN ('setup', 'member')),
  summary    text NOT NULL,
  created_by uuid REFERENCES users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, version)
);
ALTER TABLE tenant_settings ADD COLUMN config_version integer;
ALTER TABLE tenant_settings ADD FOREIGN KEY (tenant_id, config_version) REFERENCES config_versions (tenant_id, version);

-- Everyone's screens depend on the configuration, so every member reads it. Owners and administrators add versions.
SELECT app.protect_tenant_table('config_versions', '{owner,admin,manager,sales,technician,receptionist}', '{owner,admin}', '{}');
DROP POLICY tenant_update ON config_versions;
DROP POLICY tenant_delete ON config_versions;
REVOKE UPDATE, DELETE ON config_versions FROM os_app;
-- The agency writes a new workspace's first version, and can't read what the customer changes later.
CREATE POLICY platform_insert ON config_versions FOR INSERT TO os_platform WITH CHECK (source = 'setup');
GRANT INSERT ON config_versions TO os_platform;

-- ------------------------------------------------------------------------ customers

CREATE TABLE customers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  kind           text NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'business')),
  name           text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  email          text CHECK (email = lower(btrim(email)) AND length(email) <= 254),
  phone          text CHECK (length(phone) <= 40),
  tags           text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 20),
  archived_at    timestamptz,
  -- Set when this record was merged into another. It is kept, archived, so old links still lead somewhere.
  merged_into_id uuid,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  name_key       text GENERATED ALWAYS AS (app.name_key(name)) STORED,
  phone_key      text GENERATED ALWAYS AS (app.phone_key(phone)) STORED,
  UNIQUE (tenant_id, id),
  CHECK (merged_into_id IS NULL OR (archived_at IS NOT NULL AND merged_into_id <> id)),
  FOREIGN KEY (tenant_id, merged_into_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by)
);
CREATE INDEX ON customers (tenant_id, name_key);
CREATE INDEX ON customers (tenant_id, email) WHERE email IS NOT NULL;
CREATE INDEX ON customers (tenant_id, phone_key) WHERE phone_key IS NOT NULL;
CREATE INDEX ON customers (tenant_id, merged_into_id) WHERE merged_into_id IS NOT NULL;

CREATE TABLE customer_contacts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  title       text CHECK (length(title) <= 120),
  email       text CHECK (email = lower(btrim(email)) AND length(email) <= 254),
  phone       text CHECK (length(phone) <= 40),
  created_at  timestamptz NOT NULL DEFAULT now(),
  phone_key   text GENERATED ALWAYS AS (app.phone_key(phone)) STORED,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ON customer_contacts (tenant_id, customer_id);
CREATE INDEX ON customer_contacts (tenant_id, email) WHERE email IS NOT NULL;
CREATE INDEX ON customer_contacts (tenant_id, phone_key) WHERE phone_key IS NOT NULL;

CREATE TABLE customer_addresses (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_id  uuid NOT NULL,
  label        text CHECK (length(label) <= 60),
  line1        text NOT NULL CHECK (length(btrim(line1)) BETWEEN 1 AND 200),
  line2        text CHECK (length(line2) <= 200),
  city         text CHECK (length(city) <= 120),
  region       text CHECK (length(region) <= 120),
  postal_code  text CHECK (length(postal_code) <= 20),
  access_notes text CHECK (length(access_notes) <= 1000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ON customer_addresses (tenant_id, customer_id);

-- Pairs someone looked at and said are different customers.
CREATE TABLE duplicate_dismissals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_a  uuid NOT NULL,
  customer_b  uuid NOT NULL,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (customer_a < customer_b),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, customer_a, customer_b),
  FOREIGN KEY (tenant_id, customer_a) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, customer_b) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by)
);

-- The bytes live in private object storage under <tenant_id>/<id>.
CREATE TABLE files (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_id  uuid NOT NULL,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  size         bigint NOT NULL CHECK (size > 0),
  -- Judged from the file's own first bytes, never from what the browser claims. Null opens as a download.
  preview_type text CHECK (preview_type IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  -- pending until the upload has arrived and been checked.
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready')),
  uploaded_by  uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, uploaded_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (uploaded_by)
);
CREATE INDEX ON files (tenant_id, customer_id);

-- ---------------------------------------------------------------------------- sales

-- A public web form. Its key is in the page's address, so it identifies a form and grants nothing else.
CREATE TABLE lead_forms (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  key         text NOT NULL UNIQUE CHECK (key ~ '^[A-Za-z0-9_-]{20,64}$'),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  heading     text NOT NULL CHECK (length(btrim(heading)) BETWEEN 1 AND 120),
  source      text NOT NULL,
  assigned_to uuid,
  enabled     boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, assigned_to) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (assigned_to)
);

CREATE TABLE leads (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  name             text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  email            text CHECK (email = lower(btrim(email)) AND length(email) <= 254),
  phone            text CHECK (length(phone) <= 40),
  address          text CHECK (length(address) <= 400),
  summary          text CHECK (length(summary) <= 160),
  details          text CHECK (length(details) <= 5000),
  -- Keys from the workspace's configuration. Changing stages is refused while open leads would be stranded.
  stage            text NOT NULL,
  source           text NOT NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'won', 'lost')),
  value_cents      bigint CHECK (value_cents BETWEEN 0 AND 100000000000),
  currency         text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  customer_id      uuid,
  referred_by_id   uuid,
  assigned_to      uuid,
  form_id          uuid,
  lost_reason      text,
  lost_note        text CHECK (length(lost_note) <= 1000),
  stage_changed_at timestamptz NOT NULL DEFAULT now(),
  closed_at        timestamptz,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  phone_key        text GENERATED ALWAYS AS (app.phone_key(phone)) STORED,
  UNIQUE (tenant_id, id),
  CHECK ((status = 'open') = (closed_at IS NULL)),
  CHECK ((status = 'lost') = (lost_reason IS NOT NULL)),
  CHECK (status <> 'won' OR customer_id IS NOT NULL),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, referred_by_id) REFERENCES customers (tenant_id, id) ON DELETE SET NULL (referred_by_id),
  FOREIGN KEY (tenant_id, assigned_to) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (assigned_to),
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by),
  FOREIGN KEY (tenant_id, form_id) REFERENCES lead_forms (tenant_id, id) ON DELETE SET NULL (form_id)
);
CREATE INDEX ON leads (tenant_id, status, created_at DESC);
CREATE INDEX ON leads (tenant_id, customer_id);
CREATE INDEX ON leads (tenant_id, referred_by_id) WHERE referred_by_id IS NOT NULL;

-- What happened to a lead, for its timeline. Append-only. Names are stored as they read at the time.
CREATE TABLE lead_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  lead_id       uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('created', 'stage', 'won', 'lost', 'reopened', 'assigned')),
  details       jsonb NOT NULL DEFAULT '{}',
  actor_user_id uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, lead_id) REFERENCES leads (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, actor_user_id) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (actor_user_id)
);
CREATE INDEX ON lead_events (tenant_id, lead_id);

-- Notes and contact people logged by hand, on a customer or on a lead.
CREATE TABLE timeline_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_id uuid,
  lead_id     uuid,
  kind        text NOT NULL CHECK (kind IN ('note', 'call', 'email', 'text', 'visit')),
  direction   text CHECK (direction IN ('in', 'out')),
  body        text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 10000),
  author_id   uuid,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (num_nonnulls(customer_id, lead_id) = 1),
  CHECK ((kind IN ('call', 'email', 'text')) = (direction IS NOT NULL)),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lead_id) REFERENCES leads (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, author_id) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (author_id)
);
CREATE INDEX ON timeline_entries (tenant_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX ON timeline_entries (tenant_id, lead_id) WHERE lead_id IS NOT NULL;

CREATE TABLE follow_ups (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_id  uuid,
  lead_id      uuid,
  title        text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  due_on       date NOT NULL,
  assigned_to  uuid,
  completed_at timestamptz,
  completed_by uuid,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (num_nonnulls(customer_id, lead_id) = 1),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lead_id) REFERENCES leads (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, assigned_to) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (assigned_to),
  FOREIGN KEY (tenant_id, completed_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (completed_by),
  FOREIGN KEY (tenant_id, created_by) REFERENCES memberships (tenant_id, user_id) ON DELETE SET NULL (created_by)
);
CREATE INDEX ON follow_ups (tenant_id, due_on) WHERE completed_at IS NULL;
CREATE INDEX ON follow_ups (tenant_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX ON follow_ups (tenant_id, lead_id) WHERE lead_id IS NOT NULL;

-- Technicians get the customers on their own jobs when jobs exist (phase 3); until then, none.
DO $$
DECLARE
  office     text[] := '{owner,admin,manager,sales,receptionist}';
  managers   text[] := '{owner,admin,manager}';
  owners     text[] := '{owner,admin}';
BEGIN
  PERFORM app.protect_tenant_table('customers', office, office, owners);
  PERFORM app.protect_tenant_table('customer_contacts', office, office, office);
  PERFORM app.protect_tenant_table('customer_addresses', office, office, office);
  PERFORM app.protect_tenant_table('duplicate_dismissals', office, managers, managers);
  PERFORM app.protect_tenant_table('files', office, office, office);
  PERFORM app.protect_tenant_table('leads', office, office, managers);
  PERFORM app.protect_tenant_table('lead_events', office, office, '{}');
  PERFORM app.protect_tenant_table('timeline_entries', office, office, office);
  PERFORM app.protect_tenant_table('follow_ups', office, office, office);
  PERFORM app.protect_tenant_table('lead_forms', office, owners, owners);
END $$;
DROP POLICY tenant_update ON lead_events;
DROP POLICY tenant_delete ON lead_events;
REVOKE UPDATE, DELETE ON lead_events FROM os_app;

-- --------------------------------------------------------------- website lead capture
-- A visitor has no account, so row-level security would refuse them everything. These two functions are
-- the only way in: one reads a live form's public text, the other adds one lead to that form's workspace.

CREATE FUNCTION app.public_form(form_key text) RETURNS TABLE (form_id uuid, tenant_id uuid, heading text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT f.id, f.tenant_id, f.heading
  FROM public.lead_forms f
  JOIN public.tenants t ON t.id = f.tenant_id AND t.status = 'active'
  JOIN public.tenant_settings s ON s.tenant_id = f.tenant_id
  JOIN public.config_versions c ON c.tenant_id = f.tenant_id AND c.version = s.config_version
  WHERE f.key = form_key AND f.enabled AND c.document #>> '{modules,sales,enabled}' = 'true'
$$;

CREATE FUNCTION app.capture_lead(form_key text, p_name text, p_email text, p_phone text, p_address text, p_details text) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  f      public.lead_forms;
  stage  jsonb;
  cur    text;
  lead   uuid;
BEGIN
  SELECT lf.* INTO f FROM public.lead_forms lf JOIN app.public_form(form_key) p ON p.form_id = lf.id;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Same lock as src/lib/modules/config.ts: the first stage can't be removed while this lead is going in.
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended(f.tenant_id::text, 2));
  SELECT c.document #> '{modules,sales,settings,stages,0}', s.currency INTO stage, cur
  FROM public.tenant_settings s JOIN public.config_versions c ON c.tenant_id = s.tenant_id AND c.version = s.config_version
  WHERE s.tenant_id = f.tenant_id;
  -- A double click or a retried request isn't a second lead.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(f.id::text || coalesce(p_email, '') || coalesce(p_phone, ''), 3));
  IF EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = f.tenant_id AND l.form_id = f.id AND l.created_at > now() - interval '10 minutes'
             AND (l.name, l.email, l.phone, l.address, l.details) IS NOT DISTINCT FROM (p_name, p_email, p_phone, p_address, p_details)) THEN
    RETURN true;
  END IF;
  INSERT INTO public.leads (tenant_id, name, email, phone, address, details, stage, source, currency, assigned_to, form_id)
  VALUES (f.tenant_id, p_name, p_email, p_phone, p_address, p_details, stage ->> 'key', f.source, cur,
          (SELECT m.user_id FROM public.memberships m WHERE m.tenant_id = f.tenant_id AND m.user_id = f.assigned_to AND m.status = 'active'), f.id)
  RETURNING id INTO lead;
  INSERT INTO public.lead_events (tenant_id, lead_id, kind, details)
  VALUES (f.tenant_id, lead, 'created', pg_catalog.jsonb_build_object('form', f.name, 'stage', stage ->> 'name'));
  INSERT INTO public.audit_log (tenant_id, actor_kind, action, entity_type, entity_id, details)
  VALUES (f.tenant_id, 'system', 'lead.captured', 'lead', lead::text, pg_catalog.jsonb_build_object('name', p_name, 'form', f.name));
  RETURN true;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.phone_key(text), app.name_key(text), app.public_form(text), app.capture_lead(text, text, text, text, text, text) TO os_app;
