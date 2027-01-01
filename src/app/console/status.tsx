import { Tag } from "@/components/shell";
import type { TenantStatus } from "@/db/schema";

const INFO = { draft: ["warn", "Draft"], active: ["good", "Active"], suspended: ["bad", "Read-only"], closed: ["quiet", "Closed"] } as const;
export const StatusTag = ({ status }: { status: TenantStatus }) => <Tag tone={INFO[status][0]}>{INFO[status][1]}</Tag>;
