import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "PayTrack — Salary & Savings",
    short_name: "PayTrack",
    description: "Attendance, salary, overtime and savings tracker",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f6f7",
    theme_color: "#2563eb",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
