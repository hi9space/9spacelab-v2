/**
 * PM2 Ecosystem Config cho 9spacelab V2 (Fastify API + Outbox/Realtime + Next.js 14)
 * Chạy tại gốc thư mục triển khai (vd /var/www/9spacelab-v2 hoặc workspace local).
 */
module.exports = {
  apps: [
    {
      name: '9space-api-v2',
      cwd: './backend-ts',
      script: 'dist/src/server.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '512M',
      kill_timeout: 5000,
      env: {
        NODE_ENV: 'development',
        HOST: '127.0.0.1',
        PORT: '4000',
        ENABLE_OUTBOX_WORKER: 'true',
      },
      env_production: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: '4000',
        ENABLE_OUTBOX_WORKER: 'true',
      },
    },
    {
      name: '9space-web-v2',
      cwd: './frontend',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -H 127.0.0.1 -p 3000',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '512M',
      kill_timeout: 5000,
      env: {
        NODE_ENV: 'development',
        BACKEND_TS_URL: 'http://127.0.0.1:4000',
      },
      env_production: {
        NODE_ENV: 'production',
        BACKEND_TS_URL: 'http://127.0.0.1:4000',
      },
    },
  ],
};
