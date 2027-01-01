/**
 * Typed view of the tables for queries. db/migrations is the source of truth;
 * tests/catalog.test.ts fails if this file and the database disagree.
 */
import { bigint, boolean, customType, date, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const ts = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at").notNull().defaultNow();

export const ROLES = ["owner", "admin", "manager", "sales", "technician", "receptionist"] as const;
export type Role = (typeof ROLES)[number];
export const TENANT_STATUSES = ["draft", "active", "suspended", "closed"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash"),
  disabledAt: ts("disabled_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const userMfa = pgTable("user_mfa", {
  userId: uuid("user_id").primaryKey(),
  secretEnc: text("secret_enc").notNull(),
  enabledAt: ts("enabled_at"),
  lastStep: bigint("last_step", { mode: "number" }).notNull().default(0),
  recoveryHashes: text("recovery_hashes").array().notNull().default([]),
});

export const passwordResets = pgTable("password_resets", {
  id: id(),
  userId: uuid("user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: createdAt(),
});

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: ts("reset_at").notNull(),
});

export const platformStaff = pgTable("platform_staff", {
  userId: uuid("user_id").primaryKey(),
  role: text("role", { enum: ["admin", "staff"] }).notNull(),
  disabledAt: ts("disabled_at"),
  createdAt: createdAt(),
});

export const tenants = pgTable("tenants", {
  id: id(),
  slug: text("slug").notNull(),
  legalName: text("legal_name").notNull(),
  industry: text("industry").notNull().default("general"),
  status: text("status", { enum: TENANT_STATUSES }).notNull().default("draft"),
  statusReason: text("status_reason"),
  statusNoticeOn: date("status_notice_on"),
  statusChangedAt: ts("status_changed_at").notNull().defaultNow(),
  activatedBy: uuid("activated_by"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export const tenantDomains = pgTable("tenant_domains", {
  id: id(),
  tenantId: uuid("tenant_id").notNull(),
  hostname: text("hostname").notNull(),
  isPrimary: boolean("is_primary").notNull().default(false),
  verifiedAt: ts("verified_at"),
  createdAt: createdAt(),
});

export const platformAuditLog = pgTable("platform_audit_log", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  actorUserId: uuid("actor_user_id"),
  tenantId: uuid("tenant_id"),
  action: text("action").notNull(),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
});

export const tenantSettings = pgTable("tenant_settings", {
  tenantId: uuid("tenant_id").primaryKey(),
  displayName: text("display_name").notNull(),
  brandColor: text("brand_color").notNull().default("#1f5f8b"),
  timezone: text("timezone").notNull().default("America/New_York"),
  currency: text("currency").notNull().default("USD"),
  supportEmail: text("support_email"),
  supportPhone: text("support_phone"),
  requireMfa: boolean("require_mfa").notNull().default(false),
  updatedAt: updatedAt(),
});

export const tenantLogos = pgTable("tenant_logos", {
  tenantId: uuid("tenant_id").primaryKey(),
  contentType: text("content_type").notNull(),
  bytes: bytea("bytes").notNull(),
  etag: text("etag").notNull(),
  updatedAt: updatedAt(),
});

export const memberships = pgTable("memberships", {
  id: id(),
  tenantId: uuid("tenant_id").notNull(),
  userId: uuid("user_id").notNull(),
  role: text("role", { enum: ROLES }).notNull(),
  status: text("status", { enum: ["active", "deactivated"] }).notNull().default("active"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const invitations = pgTable("invitations", {
  id: id(),
  tenantId: uuid("tenant_id").notNull(),
  email: text("email").notNull(),
  role: text("role", { enum: ROLES }).notNull(),
  tokenHash: text("token_hash").notNull(),
  invitedBy: uuid("invited_by"),
  expiresAt: ts("expires_at").notNull(),
  acceptedAt: ts("accepted_at"),
  revokedAt: ts("revoked_at"),
  createdAt: createdAt(),
});

export const auditLog = pgTable("audit_log", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  tenantId: uuid("tenant_id").notNull(),
  actorUserId: uuid("actor_user_id"),
  actorKind: text("actor_kind", { enum: ["member", "agency", "system"] }).notNull().default("member"),
  action: text("action").notNull(),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  ip: text("ip"),
  createdAt: createdAt(),
});

export const sessions = pgTable("sessions", {
  id: id(),
  userId: uuid("user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  tenantId: uuid("tenant_id"),
  mfaPending: boolean("mfa_pending").notNull().default(false),
  mfaVerifiedAt: ts("mfa_verified_at"),
  ip: text("ip"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
});
