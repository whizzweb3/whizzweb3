/** @type {import('next').NextConfig} */
const preview = process.env.NEXT_PUBLIC_PREVIEW_MODE === "true";

export default {
  ...(preview ? { output: "export", trailingSlash: true } : {}),
  reactStrictMode: true,
  outputFileTracingRoot: import.meta.dirname,
  webpack: (config) => {
    config.externals.push("pino-pretty", "lokijs", "encoding");
    return config;
  },
  ...(preview ? {} : { async headers() {
    return [{ source: "/(.*)", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Frame-Options", value: "DENY" },
    ] }];
  } }),
};
