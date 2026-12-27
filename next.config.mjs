/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // The file system is read-only at runtime: no cache on disk.
  images: { unoptimized: true },
  experimental: { isrFlushToDisk: false },
};

export default nextConfig;
