import { Mark } from "@/components/shell";
import { brandStyle, PLATFORM_COLOR, platformName } from "@/lib/brand";
import { getHostTenant } from "@/lib/auth/context";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const tenant = await getHostTenant();
  const name = tenant?.name ?? platformName();
  return (
    <div style={brandStyle(tenant?.color ?? PLATFORM_COLOR)} className="min-h-screen border-t-4 border-brand px-5 py-14 sm:py-24">
      <main className="mx-auto w-full max-w-sm">
        <div className="mb-10 flex items-center gap-3"><Mark name={name} logo={tenant?.logo ?? null} size={40} /><span className="text-lg font-semibold">{name}</span></div>
        {children}
      </main>
    </div>
  );
}
