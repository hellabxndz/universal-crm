-- Phase 1: identity, workspaces and tenant isolation.
--
-- Four database roles, least privilege each:
--   (owner)      runs migrations only. Never used by the running application.
--   os_auth      identity: users, sessions, MFA, resets. No access to business data.
--   os_app       one workspace at a time, under row-level security. No password hashes or sessions.
--   os_platform  agency control plane: creates and governs workspaces. No access to business data.
--
-- Roles are created by src/db/migrate.ts before this file runs.

CREATE SCHEMA app;
GRANT USAGE ON SCHEMA public, app TO os_auth, os_app, os_platform;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- ------------------------------------------------------------------ identity

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  password_hash text,
  disabled_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_mfa (
  user_id         uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  secret_enc      text NOT NULL,
  enabled_at      timestamptz,
  last_step       bigint NOT NULL DEFAULT 0,
  recovery_hashes text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE password_resets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON password_resets (user_id);

CREATE TABLE rate_limits (
  key      text PRIMARY KEY,
  count    integer NOT NULL,
  reset_at timestamptz NOT NULL
);
CREATE INDEX ON rate_limits (reset_at);

-- ------------------------------------------------------------- control plane

CREATE TABLE platform_staff (
  user_id     uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('admin', 'staff')),
  disabled_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tenants (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$'),
  legal_name        text NOT NULL CHECK (length(btrim(legal_name)) BETWEEN 2 AND 160),
  industry          text NOT NULL DEFAULT 'general',
  -- draft: being set up by the agency, members can't enter. active: normal use.
  -- suspended: members can read and export, nothing can be changed. closed: no access.
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'suspended', 'closed')),
  status_reason     text,
  status_notice_on  date,
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  activated_by      uuid REFERENCES users,
  created_by        uuid REFERENCES users,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('suspended', 'closed') OR (status_reason IS NOT NULL AND status_notice_on IS NOT NULL))
);

CREATE TABLE tenant_domains (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  hostname    text NOT NULL UNIQUE CHECK (hostname = lower(hostname) AND hostname ~ '^[a-z0-9.-]{4,253}$'),
  is_primary  boolean NOT NULL DEFAULT false,
  verified_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tenant_domains_one_primary ON tenant_domains (tenant_id) WHERE is_primary;

-- Agency actions. Append-only.
CREATE TABLE platform_audit_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid REFERENCES users ON DELETE SET NULL,
  tenant_id     uuid REFERENCES tenants ON DELETE SET NULL,
  action        text NOT NULL,
  details       jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON platform_audit_log (tenant_id, id DESC);

-- ------------------------------------------------------------ workspace data
-- Every table below (and every business table added later) has a tenant_id and row-level security.

CREATE TABLE tenant_settings (
  tenant_id     uuid PRIMARY KEY REFERENCES tenants ON DELETE CASCADE,
  display_name  text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 2 AND 80),
  brand_color   text NOT NULL DEFAULT '#1f5f8b' CHECK (brand_color ~ '^#[0-9a-f]{6}$'),
  timezone      text NOT NULL DEFAULT 'America/New_York',
  currency      text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  support_email text,
  support_phone text,
  require_mfa   boolean NOT NULL DEFAULT false,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tenant_logos (
  tenant_id    uuid PRIMARY KEY REFERENCES tenants ON DELETE CASCADE,
  content_type text NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
  bytes        bytea NOT NULL CHECK (octet_length(bytes) <= 524288),
  etag         text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'sales', 'technician', 'receptionist')),
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deactivated')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- (tenant_id, user_id) is also the target for later "assigned to" foreign keys, so a record
  -- can never be assigned to someone outside its workspace.
  UNIQUE (tenant_id, user_id),
  UNIQUE (tenant_id, id)
);
CREATE INDEX ON memberships (user_id);

CREATE TABLE invitations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  email       text NOT NULL CHECK (email = lower(btrim(email))),
  role        text NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'sales', 'technician', 'receptionist')),
  token_hash  text NOT NULL UNIQUE,
  invited_by  uuid REFERENCES users ON DELETE SET NULL,
  expires_at  timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX invitations_one_open ON invitations (tenant_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- Workspace activity. Append-only for every runtime role.
CREATE TABLE audit_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  actor_user_id uuid REFERENCES users ON DELETE SET NULL,
  actor_kind    text NOT NULL DEFAULT 'member' CHECK (actor_kind IN ('member', 'agency', 'system')),
  action        text NOT NULL,
  entity_type   text,
  entity_id     text,
  details       jsonb NOT NULL DEFAULT '{}',
  ip            text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON audit_log (tenant_id, id DESC);

CREATE TABLE sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  token_hash      text NOT NULL UNIQUE,
  tenant_id       uuid REFERENCES tenants ON DELETE CASCADE,
  -- Set while the password was right but the second step hasn't been passed. Grants nothing.
  mfa_pending     boolean NOT NULL DEFAULT false,
  mfa_verified_at timestamptz,
  ip              text,
  user_agent      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL
);
CREATE INDEX ON sessions (user_id);
CREATE INDEX ON sessions (expires_at);

-- ---------------------------------------------------------- isolation functions
-- The app sets app.tenant_id and app.user_id for one transaction. The database does not take the
-- tenant on trust: it only counts if that user is an active member of that workspace right now.

CREATE FUNCTION app.user_id() RETURNS uuid
  LANGUAGE sql STABLE SET search_path = '' AS
$$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE FUNCTION app.tenant_id() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.tenant_id FROM public.memberships m JOIN public.tenants t ON t.id = m.tenant_id
  WHERE m.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND m.user_id = app.user_id() AND m.status = 'active' AND t.status IN ('active', 'suspended')
$$;

-- As above, but null while the workspace is suspended: reads keep working, writes are refused.
CREATE FUNCTION app.writable_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.id FROM public.tenants t WHERE t.id = app.tenant_id() AND t.status = 'active'
$$;

CREATE FUNCTION app.member_role() RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.role FROM public.memberships m WHERE m.tenant_id = app.tenant_id() AND m.user_id = app.user_id()
$$;

-- Standard isolation for a business table. Every later migration calls this for each table it adds;
-- tests/catalog.test.ts fails if a table with a tenant_id is left unprotected.
CREATE FUNCTION app.protect_tenant_table(tbl regclass) RETURNS void
  LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = tbl AND attname = 'tenant_id' AND attnotnull) THEN
    RAISE EXCEPTION '% needs a NOT NULL tenant_id column', tbl;
  END IF;
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('CREATE POLICY tenant_read ON %s FOR SELECT TO os_app USING (tenant_id = (SELECT app.tenant_id()))', tbl);
  EXECUTE format('CREATE POLICY tenant_insert ON %s FOR INSERT TO os_app WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()))', tbl);
  EXECUTE format('CREATE POLICY tenant_update ON %s FOR UPDATE TO os_app USING (tenant_id = (SELECT app.writable_tenant_id())) WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()))', tbl);
  EXECUTE format('CREATE POLICY tenant_delete ON %s FOR DELETE TO os_app USING (tenant_id = (SELECT app.writable_tenant_id()))', tbl);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %s TO os_app', tbl);
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.user_id(), app.tenant_id(), app.writable_tenant_id(), app.member_role() TO os_app;

-- -------------------------------------------------------- membership safeguards

CREATE FUNCTION app.guard_membership() RETURNS trigger
  LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'A membership cannot be moved' USING ERRCODE = '42501';
  END IF;
  IF current_user = 'os_app' AND (OLD.role = 'owner' OR NEW.role = 'owner') THEN
    IF app.member_role() IS DISTINCT FROM 'owner' THEN
      RAISE EXCEPTION 'Only an owner can change an owner' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF OLD.role = 'owner' AND OLD.status = 'active' AND (NEW.role <> 'owner' OR NEW.status <> 'active') THEN
    -- Serialize, so two owners can't remove each other at the same moment.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(OLD.tenant_id::text, 1));
    IF NOT EXISTS (SELECT 1 FROM public.memberships WHERE tenant_id = OLD.tenant_id AND id <> OLD.id AND role = 'owner' AND status = 'active') THEN
      RAISE EXCEPTION 'A workspace needs at least one active owner' USING ERRCODE = '23514';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER guard_membership BEFORE UPDATE ON memberships FOR EACH ROW EXECUTE FUNCTION app.guard_membership();

-- ------------------------------------------------------------ row-level security

ALTER TABLE users              ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_mfa           ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_resets    ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_limits        ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_staff     ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants            ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_domains     ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_settings    ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_logos       ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships        ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations        ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log          ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions           ENABLE ROW LEVEL SECURITY;

-- os_app: the current workspace only.
CREATE POLICY app_read ON tenants FOR SELECT TO os_app USING (id = (SELECT app.tenant_id()));
GRANT SELECT (id, slug, legal_name, industry, status, status_reason, status_notice_on, created_at) ON tenants TO os_app;

CREATE POLICY app_read ON users FOR SELECT TO os_app
  USING (id IN (SELECT m.user_id FROM memberships m WHERE m.tenant_id = (SELECT app.tenant_id())));
GRANT SELECT (id, email, name) ON users TO os_app;

CREATE POLICY app_read ON tenant_settings FOR SELECT TO os_app USING (tenant_id = (SELECT app.tenant_id()));
CREATE POLICY app_update ON tenant_settings FOR UPDATE TO os_app
  USING (tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) IN ('owner', 'admin'))
  WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()));
GRANT SELECT, UPDATE ON tenant_settings TO os_app;

CREATE POLICY app_read ON tenant_logos FOR SELECT TO os_app USING (tenant_id = (SELECT app.tenant_id()));
CREATE POLICY app_write ON tenant_logos FOR ALL TO os_app
  USING (tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) IN ('owner', 'admin'))
  WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) IN ('owner', 'admin'));
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_logos TO os_app;

CREATE POLICY app_read ON memberships FOR SELECT TO os_app USING (tenant_id = (SELECT app.tenant_id()));
CREATE POLICY app_update ON memberships FOR UPDATE TO os_app
  USING (tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) IN ('owner', 'admin'))
  WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()));
GRANT SELECT ON memberships TO os_app;
GRANT UPDATE (role, status, updated_at) ON memberships TO os_app;
-- No INSERT: people join only by accepting an invitation (os_auth).

CREATE POLICY app_read ON invitations FOR SELECT TO os_app
  USING (tenant_id = (SELECT app.tenant_id()) AND (SELECT app.member_role()) IN ('owner', 'admin'));
CREATE POLICY app_insert ON invitations FOR INSERT TO os_app
  WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()) AND invited_by = app.user_id()
              AND (SELECT app.member_role()) IN ('owner', 'admin')
              AND (role <> 'owner' OR (SELECT app.member_role()) = 'owner')
              AND accepted_at IS NULL AND revoked_at IS NULL);
CREATE POLICY app_update ON invitations FOR UPDATE TO os_app
  USING (tenant_id = (SELECT app.writable_tenant_id()) AND (SELECT app.member_role()) IN ('owner', 'admin'))
  WITH CHECK (tenant_id = (SELECT app.writable_tenant_id()));
GRANT SELECT (id, tenant_id, email, role, invited_by, expires_at, accepted_at, revoked_at, created_at) ON invitations TO os_app;
GRANT INSERT ON invitations TO os_app;
GRANT UPDATE (revoked_at) ON invitations TO os_app;

CREATE POLICY app_read ON audit_log FOR SELECT TO os_app
  USING (tenant_id = (SELECT app.tenant_id()) AND (SELECT app.member_role()) IN ('owner', 'admin'));
CREATE POLICY app_insert ON audit_log FOR INSERT TO os_app
  WITH CHECK (tenant_id = (SELECT app.tenant_id()) AND actor_user_id = app.user_id() AND actor_kind = 'member');
GRANT SELECT, INSERT ON audit_log TO os_app;

-- os_auth: identity across workspaces, plus the public branding a sign-in page shows.
CREATE POLICY auth_all ON users           FOR ALL TO os_auth USING (true) WITH CHECK (true);
CREATE POLICY auth_all ON user_mfa        FOR ALL TO os_auth USING (true) WITH CHECK (true);
CREATE POLICY auth_all ON password_resets FOR ALL TO os_auth USING (true) WITH CHECK (true);
CREATE POLICY auth_all ON rate_limits     FOR ALL TO os_auth USING (true) WITH CHECK (true);
CREATE POLICY auth_all ON sessions        FOR ALL TO os_auth USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON users TO os_auth;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_mfa, password_resets, rate_limits, sessions TO os_auth;

CREATE POLICY auth_read ON platform_staff  FOR SELECT TO os_auth USING (true);
CREATE POLICY auth_read ON tenants         FOR SELECT TO os_auth USING (true);
CREATE POLICY auth_read ON tenant_domains  FOR SELECT TO os_auth USING (true);
CREATE POLICY auth_read ON tenant_settings FOR SELECT TO os_auth USING (true);
CREATE POLICY auth_read ON tenant_logos    FOR SELECT TO os_auth USING (true);
GRANT SELECT ON platform_staff, tenant_domains, tenant_logos TO os_auth;
GRANT SELECT (id, slug, status) ON tenants TO os_auth;
GRANT SELECT (tenant_id, display_name, brand_color, require_mfa) ON tenant_settings TO os_auth;

CREATE POLICY auth_all ON memberships FOR ALL TO os_auth USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON memberships TO os_auth;
GRANT UPDATE (role, status, updated_at) ON memberships TO os_auth;
CREATE POLICY auth_all ON invitations FOR ALL TO os_auth USING (true) WITH CHECK (true);
GRANT SELECT ON invitations TO os_auth;
GRANT UPDATE (accepted_at) ON invitations TO os_auth;
CREATE POLICY auth_insert ON audit_log FOR INSERT TO os_auth WITH CHECK (actor_kind = 'member');
GRANT INSERT ON audit_log TO os_auth;

-- os_platform: governs workspaces. Sees who owns one, never what is in it.
CREATE POLICY platform_all    ON tenants            FOR ALL    TO os_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_all    ON tenant_domains     FOR ALL    TO os_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_all    ON tenant_settings    FOR ALL    TO os_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_read   ON memberships        FOR SELECT TO os_platform USING (true);
CREATE POLICY platform_read   ON users              FOR SELECT TO os_platform USING (true);
CREATE POLICY platform_read   ON platform_staff     FOR SELECT TO os_platform USING (true);
CREATE POLICY platform_read   ON platform_audit_log FOR SELECT TO os_platform USING (true);
CREATE POLICY platform_insert ON platform_audit_log FOR INSERT TO os_platform WITH CHECK (true);
CREATE POLICY platform_read   ON invitations        FOR SELECT TO os_platform USING (true);
CREATE POLICY platform_insert ON invitations        FOR INSERT TO os_platform WITH CHECK (role = 'owner' AND accepted_at IS NULL AND revoked_at IS NULL);
CREATE POLICY platform_update ON invitations        FOR UPDATE TO os_platform USING (role = 'owner') WITH CHECK (role = 'owner');
-- Anything the agency does to a workspace also lands in that workspace's own activity log.
CREATE POLICY platform_insert ON audit_log          FOR INSERT TO os_platform WITH CHECK (actor_kind IN ('agency', 'system'));
GRANT SELECT, INSERT, UPDATE ON tenants, tenant_settings TO os_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_domains TO os_platform;
GRANT SELECT ON memberships, platform_staff TO os_platform;
GRANT SELECT (id, email, name) ON users TO os_platform;
GRANT SELECT, INSERT ON platform_audit_log TO os_platform;
GRANT SELECT (id, tenant_id, email, role, invited_by, expires_at, accepted_at, revoked_at, created_at) ON invitations TO os_platform;
GRANT INSERT ON invitations TO os_platform;
GRANT UPDATE (revoked_at) ON invitations TO os_platform;
GRANT INSERT ON audit_log TO os_platform;
