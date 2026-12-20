import type { Metadata } from "next";
import VicDemo from "./VicDemo";

// Private client demo: live photos may show vehicle interiors and people, so
// keep it out of search and off the sitemap. Access is gated by a demo key.
export const metadata: Metadata = {
  title: "Vehicle Intrusion Camera — live demo",
  description:
    "Live demo dashboard for the vehicle intrusion camera: events, photos and telemetry as the device reports them.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/vic-demo" },
};

export default function VicDemoPage() {
  return <VicDemo />;
}
