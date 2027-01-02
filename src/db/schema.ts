/**
 * Typed view of the tables for queries. db/migrations is the source of truth;
 * tests/catalog.test.ts fails if this file and the database disagree.
 */
import { sql } from "drizzle-orm";
import { bigint, boolean, customType, date, integer, jsonb, numeric, pgTable, smallint, text, time, timestamp, uuid } from "drizzle-orm/pg-core";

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
  actorKind: text("actor_kind", { enum: ["member", "agency", "system", "customer"] }).notNull().default("member"),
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
  jobId: uuid("job_id"),
  phase: text("phase", { enum: ["before", "after"] }),
  name: text("name").notNull(),
  size: bigint("size", { mode: "number" }).notNull(),
  previewType: text("preview_type", { enum: ["image/png", "image/jpeg", "image/webp", "application/pdf"] }),
  status: text("status", { enum: ["pending", "ready"] }).notNull().default("pending"),
  uploadedBy: uuid("uploaded_by"),
  sharedAt: ts("shared_at"),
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
  jobId: uuid("job_id"),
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

// ------------------------------------------------- phase 3: jobs, scheduling, estimates, invoices

const cents = (name: string) => bigint(name, { mode: "number" });

export const counters = pgTable("counters", { id: id(), tenantId: tenantId(), kind: text("kind", { enum: ["job", "estimate", "invoice"] }).notNull(), value: integer("value").notNull() });

export const catalogItems = pgTable("catalog_items", {
  id: id(),
  tenantId: tenantId(),
  kind: text("kind", { enum: ["service", "product"] }).notNull().default("service"),
  name: text("name").notNull(),
  description: text("description"),
  unit: text("unit"),
  priceCents: cents("price_cents").notNull(),
  taxable: boolean("taxable").notNull().default(true),
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** What estimates and invoices share: the priced lines and how the total is reached. */
const priced = () => ({
  currency: text("currency").notNull(),
  discountKind: text("discount_kind", { enum: ["percent", "amount"] }),
  discountValue: cents("discount_value"),
  taxName: text("tax_name"),
  taxRate: integer("tax_rate").notNull().default(0),
  subtotalCents: cents("subtotal_cents").notNull(),
  discountCents: cents("discount_cents").notNull(),
  taxCents: cents("tax_cents").notNull(),
  totalCents: cents("total_cents").notNull(),
});
const line = () => ({
  position: integer("position").notNull(),
  catalogItemId: uuid("catalog_item_id"),
  name: text("name").notNull(),
  description: text("description"),
  unit: text("unit"),
  quantity: numeric("quantity", { precision: 12, scale: 3, mode: "number" }).notNull(),
  unitPriceCents: cents("unit_price_cents").notNull(),
  taxable: boolean("taxable").notNull(),
  amountCents: cents("amount_cents").notNull(),
});

export const ESTIMATE_STATUSES = ["draft", "sent", "approved", "declined"] as const;
export const estimates = pgTable("estimates", {
  id: id(),
  tenantId: tenantId(),
  number: integer("number").notNull(),
  key: text("key").notNull(),
  customerId: uuid("customer_id"),
  leadId: uuid("lead_id"),
  title: text("title").notNull(),
  preparedFor: text("prepared_for").notNull(),
  notes: text("notes"),
  terms: text("terms"),
  status: text("status", { enum: ESTIMATE_STATUSES }).notNull().default("draft"),
  revision: integer("revision").notNull().default(1),
  validUntil: date("valid_until").notNull(),
  ...priced(),
  depositKind: text("deposit_kind", { enum: ["percent", "amount"] }),
  depositValue: cents("deposit_value"),
  depositCents: cents("deposit_cents").notNull(),
  sentAt: ts("sent_at"),
  decidedAt: ts("decided_at"),
  decidedVia: text("decided_via", { enum: ["online", "staff"] }),
  decidedBy: uuid("decided_by"),
  declineReason: text("decline_reason"),
  signerName: text("signer_name"),
  signature: text("signature"),
  signerIp: text("signer_ip"),
  signerAgent: text("signer_agent"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
export const estimateLines = pgTable("estimate_lines", { id: id(), tenantId: tenantId(), estimateId: uuid("estimate_id").notNull(), ...line() });

export const JOB_STATUSES = ["open", "in_progress", "completed", "cancelled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const jobs = pgTable("jobs", {
  id: id(),
  tenantId: tenantId(),
  number: integer("number").notNull(),
  customerId: uuid("customer_id").notNull(),
  addressId: uuid("address_id"),
  estimateId: uuid("estimate_id"),
  title: text("title").notNull(),
  scope: text("scope"),
  instructions: text("instructions"),
  customerInstructions: text("customer_instructions"),
  estimatedMinutes: integer("estimated_minutes"),
  status: text("status", { enum: JOB_STATUSES }).notNull().default("open"),
  report: text("report"),
  completedAt: ts("completed_at"),
  completedBy: uuid("completed_by"),
  cancelReason: text("cancel_reason"),
  signerName: text("signer_name"),
  signature: text("signature"),
  signedAt: ts("signed_at"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const appointments = pgTable("appointments", {
  id: id(),
  tenantId: tenantId(),
  jobId: uuid("job_id"),
  customerId: uuid("customer_id"),
  leadId: uuid("lead_id"),
  title: text("title"),
  notes: text("notes"),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  cancelledAt: ts("cancelled_at"),
  portalAccountId: uuid("portal_account_id"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
export const appointmentPeople = pgTable("appointment_people", { id: id(), tenantId: tenantId(), appointmentId: uuid("appointment_id").notNull(), userId: uuid("user_id").notNull() });

export const jobChecklistItems = pgTable("job_checklist_items", {
  id: id(),
  tenantId: tenantId(),
  jobId: uuid("job_id").notNull(),
  position: integer("position").notNull(),
  label: text("label").notNull(),
  doneAt: ts("done_at"),
  doneBy: uuid("done_by"),
});

export const jobTime = pgTable("job_time", {
  id: id(),
  tenantId: tenantId(),
  jobId: uuid("job_id").notNull(),
  userId: uuid("user_id"),
  startedAt: ts("started_at").notNull().defaultNow(),
  endedAt: ts("ended_at"),
});

export const INVOICE_STATUSES = ["draft", "issued", "void"] as const;
export const invoices = pgTable("invoices", {
  id: id(),
  tenantId: tenantId(),
  number: integer("number"),
  key: text("key").notNull(),
  customerId: uuid("customer_id").notNull(),
  jobId: uuid("job_id"),
  estimateId: uuid("estimate_id"),
  title: text("title").notNull(),
  billTo: text("bill_to").notNull(),
  notes: text("notes"),
  terms: text("terms"),
  status: text("status", { enum: INVOICE_STATUSES }).notNull().default("draft"),
  ...priced(),
  paidCents: cents("paid_cents").notNull().default(0),
  issuedOn: date("issued_on"),
  issuedAt: ts("issued_at"),
  remindedAt: ts("reminded_at"),
  voidReason: text("void_reason"),
  voidedAt: ts("voided_at"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
export const invoiceLines = pgTable("invoice_lines", { id: id(), tenantId: tenantId(), invoiceId: uuid("invoice_id").notNull(), ...line() });

export const invoiceInstallments = pgTable("invoice_installments", {
  id: id(),
  tenantId: tenantId(),
  invoiceId: uuid("invoice_id").notNull(),
  position: integer("position").notNull(),
  label: text("label").notNull(),
  dueOn: date("due_on").notNull(),
  amountCents: cents("amount_cents").notNull(),
});

export const PAYMENT_METHODS = ["cash", "check", "card", "bank", "other", "online"] as const;
export const payments = pgTable("payments", {
  id: id(),
  tenantId: tenantId(),
  invoiceId: uuid("invoice_id").notNull(),
  amountCents: cents("amount_cents").notNull(),
  method: text("method", { enum: PAYMENT_METHODS }).notNull(),
  receivedOn: date("received_on").notNull(),
  reference: text("reference"),
  recordedBy: uuid("recorded_by"),
  provider: text("provider", { enum: ["stripe"] }),
  providerRef: text("provider_ref"),
  refundedCents: cents("refunded_cents").notNull().default(0),
  refundNote: text("refund_note"),
  createdAt: createdAt(),
});

export const paymentAccounts = pgTable("payment_accounts", {
  id: id(),
  tenantId: tenantId(),
  provider: text("provider", { enum: ["stripe"] }).notNull().default("stripe"),
  accountRef: text("account_ref").notNull(),
  ready: boolean("ready").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const workEvents = pgTable("work_events", {
  id: id(),
  tenantId: tenantId(),
  jobId: uuid("job_id"),
  estimateId: uuid("estimate_id"),
  invoiceId: uuid("invoice_id"),
  kind: text("kind").notNull(),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  actorUserId: uuid("actor_user_id"),
  createdAt: createdAt(),
});

// ------------------------------------------------- phase 4: people and the customer portal

export const staffProfiles = pgTable("staff_profiles", {
  id: id(),
  tenantId: tenantId(),
  userId: uuid("user_id").notNull(),
  title: text("title"),
  phone: text("phone"),
  startedOn: date("started_on"),
  takesBookings: boolean("takes_bookings").notNull().default(false),
  updatedAt: updatedAt(),
});

export const workHours = pgTable("work_hours", {
  id: id(),
  tenantId: tenantId(),
  userId: uuid("user_id").notNull(),
  weekday: smallint("weekday").notNull(),
  starts: time("starts").notNull(),
  ends: time("ends").notNull(),
});

export const timeOff = pgTable("time_off", {
  id: id(),
  tenantId: tenantId(),
  userId: uuid("user_id").notNull(),
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on").notNull(),
  note: text("note"),
  status: text("status", { enum: ["requested", "approved", "declined", "cancelled"] }).notNull().default("requested"),
  decidedBy: uuid("decided_by"),
  decidedAt: ts("decided_at"),
  decisionNote: text("decision_note"),
  createdAt: createdAt(),
});

export const tasks = pgTable("tasks", {
  id: id(),
  tenantId: tenantId(),
  title: text("title").notNull(),
  details: text("details"),
  dueOn: date("due_on"),
  assignedTo: uuid("assigned_to"),
  completedAt: ts("completed_at"),
  completedBy: uuid("completed_by"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export const portalAccounts = pgTable("portal_accounts", {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid("customer_id").notNull(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  revokedAt: ts("revoked_at"),
  lastSeenAt: ts("last_seen_at"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export const portalLinks = pgTable("portal_links", {
  id: id(),
  tenantId: tenantId(),
  accountId: uuid("account_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: createdAt(),
});

/** Reached only through the app.portal_* functions. */
export const portalSessions = pgTable("portal_sessions", {
  id: id(),
  tenantId: tenantId(),
  accountId: uuid("account_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  ip: text("ip"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
});

export const serviceRequests = pgTable("service_requests", {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid("customer_id").notNull(),
  accountId: uuid("account_id"),
  details: text("details").notNull(),
  addressId: uuid("address_id"),
  newAddress: text("new_address"),
  preferred: text("preferred"),
  status: text("status", { enum: ["new", "accepted", "declined"] }).notNull().default("new"),
  reply: text("reply"),
  jobId: uuid("job_id"),
  handledBy: uuid("handled_by"),
  handledAt: ts("handled_at"),
  createdAt: createdAt(),
});

export const portalMessages = pgTable("portal_messages", {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid("customer_id").notNull(),
  fromCustomer: boolean("from_customer").notNull(),
  accountId: uuid("account_id"),
  authorId: uuid("author_id"),
  body: text("body").notNull(),
  readAt: ts("read_at"),
  createdAt: createdAt(),
});

export const agreements = pgTable("agreements", {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid("customer_id").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  fileId: uuid("file_id"),
  fileSha256: text("file_sha256"),
  status: text("status", { enum: ["sent", "signed", "declined", "cancelled"] }).notNull().default("sent"),
  decidedAt: ts("decided_at"),
  accountId: uuid("account_id"),
  signerName: text("signer_name"),
  signerEmail: text("signer_email"),
  signature: text("signature"),
  signerIp: text("signer_ip"),
  signerAgent: text("signer_agent"),
  declineReason: text("decline_reason"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});
