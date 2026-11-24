/** @type {import('next').NextConfig} */
module.exports = {
  async redirects() {
    return [{ source: '/auth/discord', destination: '/api/auth/login', permanent: false }];
  },
};
