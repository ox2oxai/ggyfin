/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@nbfc/shared'],
  experimental: {
    serverComponentsExternalPackages: ['pg']
  }
};

export default nextConfig;
