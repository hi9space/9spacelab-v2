/** @type {import('next').NextConfig} */
const backendTsUrl = (process.env.BACKEND_TS_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');

const nextConfig = {
  async rewrites() {
    return [
      {
        source: '/api/v2/auth/:path*',
        destination: `${backendTsUrl}/api/v2/auth/:path*`,
      },
      {
        source: '/api/v2/projects',
        destination: `${backendTsUrl}/api/v2/projects`,
      },
      {
        source: '/api/v2/projects/:path*',
        destination: `${backendTsUrl}/api/v2/projects/:path*`,
      },
      {
        source: '/api/v2/tasks/:path*',
        destination: `${backendTsUrl}/api/v2/tasks/:path*`,
      },
      {
        source: '/api/v2/plans',
        destination: `${backendTsUrl}/api/v2/plans`,
      },
      {
        source: '/api/v2/plans/:path*',
        destination: `${backendTsUrl}/api/v2/plans/:path*`,
      },
      {
        source: '/api/v2/spaces',
        destination: `${backendTsUrl}/api/v2/spaces`,
      },
      {
        source: '/api/v2/spaces/:path*',
        destination: `${backendTsUrl}/api/v2/spaces/:path*`,
      },
      {
        source: '/api/v2/public/:path*',
        destination: `${backendTsUrl}/api/v2/public/:path*`,
      },
      {
        source: '/api/v2/events/:path*',
        destination: `${backendTsUrl}/api/v2/events/:path*`,
      },
      {
        source: '/api/v2/ws',
        destination: `${backendTsUrl}/api/v2/ws`,
      },
    ];
  },
};

export default nextConfig;
