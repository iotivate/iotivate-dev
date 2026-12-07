import { ImageResponse } from "next/og";
import { getProject } from "@/lib/api";

// Dynamic social-share card for each project. Next.js wires this in as the
// og:image / twitter:image automatically, so a shared project link renders a
// branded card instead of a bare URL. No DB field or upload needed — it uses
// the project's own name, tagline and tags.

export const alt = "iotivate.dev project";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Brand palette (matches the site's teal).
const TEAL = "#6BB8B0";
const BG = "#0A0B0C";
const MUTED = "#9BA3A8";

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/\s+\S*$/, "") + "…";
}

export default async function Image({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const project = await getProject(slug);

  const name = project?.name ?? "iotivate.dev";
  const description =
    project?.description ??
    "Practical tools, firmware and hardware for ESP32 and IoT projects.";
  const tags = (project?.tags ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 4);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: BG,
          // Teal glow in the top-right to echo the product's "glow" theme.
          backgroundImage: `radial-gradient(900px 500px at 88% -10%, rgba(107,184,176,0.28), rgba(10,11,12,0) 60%)`,
          padding: "72px 76px",
          fontFamily: "sans-serif",
        }}
      >
        {/* Eyebrow */}
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div
            style={{
              width: 18,
              height: 18,
              borderRadius: 9,
              background: TEAL,
              boxShadow: `0 0 24px 4px ${TEAL}`,
            }}
          />
          <div
            style={{
              color: TEAL,
              fontSize: 28,
              fontWeight: 700,
              letterSpacing: 4,
            }}
          >
            IOTIVATE.DEV
          </div>
        </div>

        {/* Title + description */}
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div
            style={{
              color: "#FFFFFF",
              fontSize: name.length > 34 ? 76 : 92,
              fontWeight: 800,
              lineHeight: 1.05,
              letterSpacing: -1.5,
              maxWidth: 1000,
            }}
          >
            {truncate(name, 60)}
          </div>
          <div
            style={{
              color: MUTED,
              fontSize: 34,
              lineHeight: 1.35,
              maxWidth: 940,
            }}
          >
            {truncate(description, 130)}
          </div>
        </div>

        {/* Footer: tags + call to action */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", gap: 14 }}>
            {tags.map((tag) => (
              <div
                key={tag}
                style={{
                  color: TEAL,
                  fontSize: 24,
                  fontWeight: 600,
                  padding: "10px 22px",
                  borderRadius: 999,
                  border: `1px solid rgba(107,184,176,0.45)`,
                  background: "rgba(107,184,176,0.08)",
                }}
              >
                {tag}
              </div>
            ))}
          </div>
          <div style={{ color: "#E6EAEC", fontSize: 26, fontWeight: 600 }}>
            Flash from your browser →
          </div>
        </div>
      </div>
    ),
    { ...size }
  );
}
