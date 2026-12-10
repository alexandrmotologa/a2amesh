import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@a2amesh/protocol",
    "@a2amesh/auth",
    "@a2amesh/bridge",
    "@a2amesh/conformance",
  ],
  async rewrites() {
    return [
      {
        source: "/a2a",
        destination: "/api/a2a",
      },
    ];
  },
};

export default nextConfig;
