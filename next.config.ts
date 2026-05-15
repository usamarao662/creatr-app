import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["ffmpeg-static"],
  webpack: (config, { dev }) => {
    if (dev) {
      // Persistent webpack filesystem cache under .next/cache can reference old numeric
      // server chunks (e.g. ./447.js) after branch switches or partial deletes, causing
      // MODULE_NOT_FOUND until a full clean. Memory cache avoids stale chunk IDs.
      config.cache = { type: "memory" };
    }
    return config;
  },
};

export default nextConfig;
