/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // keep these out of the bundler: they load native binaries / mixed ESM+CJS builds
    serverComponentsExternalPackages: ["youtube-transcript", "youtube-dl-exec", "ffmpeg-static"],
  },
};

module.exports = nextConfig;
