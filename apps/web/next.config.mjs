/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR || ".next",
  output: "standalone",
  transpilePackages: [
    "@wildloom/types",
    "@wildloom/data",
    "@wildloom/combat",
    "@wildloom/species",
    "@wildloom/worldgen",
    "@wildloom/protocol",
    "@wildloom/db",
  ],
  experimental: {
    serverComponentsExternalPackages: ["@prisma/client"],
  },
  async headers() {
    return [
      {
        // Godot 4 web builds use WASM threads and need cross-origin
        // isolation (SharedArrayBuffer). The play page embeds the game in a
        // same-origin iframe, and same-origin iframes only become isolated
        // when the embedding page is isolated too, so the headers are applied
        // site-wide. The app loads no cross-origin subresources, so
        // require-corp breaks nothing today.
        source: "/:path*",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
        ],
      },
    ];
  },
};

export default nextConfig;
