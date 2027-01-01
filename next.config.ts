import type { NextConfig } from "next";

// The Content-Security-Policy is set per request in src/proxy.ts because it carries a nonce.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["postgres"],
  // Workspaces live on subdomains, including in development (acme.localhost:3000).
  allowedDevOrigins: ["*.localhost"],
  async headers() {
    return [
      // Everything except public lead forms, which customers embed in their own websites.
      { source: "/((?!f/).*)", headers: [{ key: "X-Frame-Options", value: "DENY" }] },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
        ],
      },
    ];
  },
};

export default nextConfig;
