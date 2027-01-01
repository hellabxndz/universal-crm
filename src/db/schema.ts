/**
 * Typed view of the tables for queries. db/migrations is the source of truth;
 * tests/catalog.test.ts fails if this file and the database disagree.
 */
import { sql } from "drizzle-orm";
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
  configVersion: integer("config_version"),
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

// ------------------------------------------------- phase 2: configuration, customers, sales

const tenantId = () => uuid("tenant_id").notNull();
/** Computed by the database; never written. */
const generated = (name: string) => text(name).generatedAlwaysAs(sql``);

export const configVersions = pgTable("config_versions", {
  id: id(),
  tenantId: tenantId(),
  version: integer("version").notNull(),
  document: jsonb("document").$type<unknown>().notNull(),
  changes: jsonb("changes").$type<unknown[]>().notNull().default([]),
  source: text("source", { enum: ["setup", "member"] }).notNull(),
  summary: text("summary").notNull(),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export const customers = pgTable("customers", {
  id: id(),
  tenantId: tenantId(),
  kind: text("kind", { enum: ["person", "business"] }).notNull().default("person"),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  tags: text("tags").array().notNull().default([]),
  archivedAt: ts("archived_at"),
  mergedIntoId: uuid("merged_into_id"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  nameKey: generated("name_key"),
  phoneKey: generated("phone_key"),
});

export const customerContacts = pgTable("customer_contacts", {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid("customer_id").notNull(),
  name: text("name").notNull(),
  title: text("title"),
  email: text("email"),
  phone: text("phone"),
  createdAt: createdAt(),
  phoneKey: generated("phone_key"),
});

export const customerAddresses = pgTable("customer_addresses", {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid("customer_id").notNull(),
  label: text("label"),
  line1: text("line1").notNull(),
  line2: text("line2"),
  city: text("city"),
  region: text("region"),
  postalCode: text("postal_code"),
  accessNotes: text("access_notes"),
  createdAt: createdAt(),
});

export const duplicateDismissals = pgTable("duplicate_dismissals", {
  id: id(),
  tenantId: tenantId(),
  customerA: uuid("customer_a").notNull(),
  customerB: uuid("customer_b").notNull(),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export const files = pgTable("files", {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid("customer_id").notNull(),
  name: text("name").notNull(),
  size: bigint("size", { mode: "number" }).notNull(),
  previewType: text("preview_type", { enum: ["image/png", "image/jpeg", "image/webp", "application/pdf"] }),
  status: text("status", { enum: ["pending", "ready"] }).notNull().default("pending"),
  uploadedBy: uuid("uploaded_by"),
  createdAt: createdAt(),
});

export const leadForms = pgTable("lead_forms", {
  id: id(),
  tenantId: tenantId(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  heading: text("heading").notNull(),
  source: text("source").notNull(),
  assignedTo: uuid("assigned_to"),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: createdAt(),
});

export const LEAD_STATUSES = ["open", "won", "lost"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const leads = pgTable("leads", {
  id: id(),
  tenantId: tenantId(),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  address: text("address"),
  summary: text("summary"),
  details: text("details"),
  stage: text("stage").notNull(),
  source: text("source").notNull(),
  status: text("status", { enum: LEAD_STATUSES }).notNull().default("open"),
  valueCents: bigint("value_cents", { mode: "number" }),
  currency: text("currency").notNull(),
  customerId: uuid("customer_id"),
  referredById: uuid("referred_by_id"),
  assignedTo: uuid("assigned_to"),
  formId: uuid("form_id"),
  lostReason: text("lost_reason"),
  lostNote: text("lost_note"),
  stageChangedAt: ts("stage_changed_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  phoneKey: generated("phone_key"),
});

export const leadEvents = pgTable("lead_events", {
  id: id(),
  tenantId: tenantId(),
  leadId: uuid("lead_id").notNull(),
  kind: text("kind", { enum: ["created", "stage", "won", "lost", "reopened", "assigned"] }).notNull(),
  details: jsonb("details").$type<Record<string, string>>().notNull().default({}),
  actorUserId: uuid("actor_user_id"),
  createdAt: createdAt(),
});

export const ENTRY_KINDS = ["note", "call", "email", "text", "visit"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export const timelineEntries = pgTable("timeline_entries", {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid("customer_id"),
  leadId: uuid("lead_id"),
  kind: text("kind", { enum: ENTRY_KINDS }).notNull(),
  direction: text("direction", { enum: ["in", "out"] }),
  body: text("body").notNull(),
  authorId: uuid("author_id"),
  occurredAt: ts("occurred_at").notNull().defaultNow(),
  createdAt: createdAt(),
});

export const followUps = pgTable("follow_ups", {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid("customer_id"),
  leadId: uuid("lead_id"),
  title: text("title").notNull(),
  dueOn: date("due_on").notNull(),
  assignedTo: uuid("assigned_to"),
  completedAt: ts("completed_at"),
  completedBy: uuid("completed_by"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});
