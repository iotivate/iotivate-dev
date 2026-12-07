import Link from "next/link";
import Image from "next/image";
import { JsonLd, WEBSITE, ORGANIZATION } from "@/lib/jsonld";
import HeroAnimations from "@/components/HeroAnimations";
import RotatingWord from "@/components/RotatingWord";

export default function Home() {
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
      <JsonLd data={WEBSITE} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          ...ORGANIZATION,
        }}
      />

      {/* Hero — real PCB render backdrop, service phrase cycles over it */}
      <section className="relative overflow-hidden rounded-2xl border border-border my-8">
        <Image
          src="/hero-pcb.jpg"
          alt="Close-up render of a custom teal PCB with gold-plated traces"
          fill
          priority
          sizes="(max-width: 1152px) 100vw, 1152px"
          className="object-cover object-[center_right]"
        />
        {/* Dark wash so the headline is legible in both light and dark mode */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/70 to-black/25"
        />

        <HeroAnimations>
          <div className="relative z-10 px-6 sm:px-10 lg:px-14 py-20 sm:py-28 lg:py-32">
            <h1 className="hero-title text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-white max-w-3xl">
              We design and build
              <br />
              <RotatingWord
                phrases={[
                  "custom PCBs.",
                  "3D-printed parts.",
                  "final-year projects.",
                  "IoT products.",
                ]}
                className="text-[#6BB8B0]"
              />
            </h1>
            <p className="hero-description mt-6 text-lg sm:text-xl text-gray-200 max-w-2xl leading-relaxed">
              One workshop for your whole build — PCB design, on-demand 3D
              printing, custom firmware, and complete student projects. From a
              sketch on a napkin to finished hardware in your hands.
            </p>
            <div className="hero-buttons mt-10 flex flex-wrap gap-4">
              <Link
                href="/3d-print"
                className="inline-flex items-center px-6 py-3 bg-accent text-white font-medium rounded-lg hover:bg-accent-hover transition-colors"
              >
                Start a 3D print
              </Link>
              <Link
                href="/pcb-design"
                className="inline-flex items-center px-6 py-3 border border-white/40 text-white font-medium rounded-lg hover:bg-white/10 transition-colors"
              >
                Get a PCB quote
              </Link>
            </div>
            <p className="hero-tagline mt-8 text-sm italic text-gray-300">
              Simplifying IoT, one module at a time.
            </p>
          </div>
        </HeroAnimations>
      </section>

      {/* What we do — every service, biggest earners first */}
      <section className="py-16 border-t border-border">
        <h2 className="text-2xl font-bold mb-2">What we do</h2>
        <p className="text-muted mb-8 max-w-2xl">
          Pick a service, or combine them — most projects use more than one.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          <Card
            href="/pcb-design"
            title="PCB Design"
            description="Schematic capture, layout, and manufacture-ready files — from a single module to a production-ready board."
          />
          <Card
            href="/3d-print"
            title="3D Printing"
            description="Upload a model for an instant quote, pick material and colour, and we print and deliver it. No model? We'll design it."
          />
          <Card
            href="/final-year-projects"
            title="Final-Year Projects"
            description="Hardware, firmware, and documentation for your engineering project — built with you, not for you, so you can defend it."
          />
          <Card
            href="/tools"
            title="Browser Tools"
            description="Flash firmware, monitor serial, and plan pinouts straight from the browser — no installs required, free to use."
          />
          <Card
            href="/radar"
            title="Radar"
            description="Turn an ESP32 + mmWave sensor into a live presence-sensing dashboard with zones, rules, and alerts."
          />
          <Card
            href="/iotibike"
            title="iotiBike"
            description="Smart GPS tracking, anti-theft, and fuel-vs-electricity savings for one bike or a whole fleet."
          />
        </div>
      </section>

      {/* Showcase band */}
      <section className="py-12 border-t border-border">
        <div className="rounded-2xl border border-border bg-surface p-8 sm:p-10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-6">
          <div>
            <h2 className="text-2xl font-bold mb-2">See what we&apos;ve built</h2>
            <p className="text-muted max-w-xl">
              Buildable IoT projects with full write-ups — schematics, firmware,
              STLs, and web flashers you can run right here.
            </p>
          </div>
          <Link
            href="/projects"
            className="inline-flex items-center shrink-0 px-6 py-3 bg-accent text-white font-medium rounded-lg hover:bg-accent-hover transition-colors"
          >
            Browse projects
          </Link>
        </div>
      </section>
    </div>
  );
}

function Card({
  href,
  title,
  description,
}: {
  href: string;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="group block p-6 border border-border rounded-lg transition-colors hover:border-accent/50 hover:bg-surface"
    >
      <h3 className="text-lg font-semibold mb-2 flex items-center gap-2">
        {title}
        <span className="text-accent opacity-0 -translate-x-1 transition-all group-hover:opacity-100 group-hover:translate-x-0">
          →
        </span>
      </h3>
      <p className="text-sm text-muted leading-relaxed">{description}</p>
    </Link>
  );
}
