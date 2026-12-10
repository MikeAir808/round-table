import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Local, single-user app — no telemetry-dependent features needed.
  poweredByHeader: false,
};

export default nextConfig;
