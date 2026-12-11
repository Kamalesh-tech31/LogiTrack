const WARN_FLAG = Symbol.for("logitrack.nextConfig.warnedMissingApiUrl");
const rawApiUrl =
  typeof process.env.NEXT_PUBLIC_API_URL === "string"
    ? process.env.NEXT_PUBLIC_API_URL.trim()
    : "";

if (!rawApiUrl) {
  if (process.env.VERCEL === "1") {
    throw new Error(
      "NEXT_PUBLIC_API_URL must be configured in Vercel before building.",
    );
  } else if (process.env.NODE_ENV === "production" && !globalThis[WARN_FLAG]) {
    globalThis[WARN_FLAG] = true;
    console.warn(
      "[LogiTrack] NEXT_PUBLIC_API_URL is unset. It is baked at build time and will fall back to http://localhost:8000 only locally.",
    );
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: false,
  },
  eslint: {
    // Skip ESLint during the production build on Vercel to avoid plugin resolution
    // issues during CI. Consider re-enabling locally or fixing ESLint plugins.
    ignoreDuringBuilds: true,
  },
  images: {
    unoptimized: true,
  },
}

export default nextConfig
