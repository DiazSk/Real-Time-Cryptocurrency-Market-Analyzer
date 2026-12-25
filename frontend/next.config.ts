import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the dev badge out of the product (and out of review screenshots).
  devIndicators: false,
  // The Docker image ships only the files the server needs, not all of node_modules.
  output: "standalone",
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "assets.coingecko.com" },
      { protocol: "https", hostname: "coin-images.coingecko.com" },
    ],
  },
};

export default nextConfig;
