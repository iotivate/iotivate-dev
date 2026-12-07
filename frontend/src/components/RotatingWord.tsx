"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Cycles through a list of service phrases in the hero headline.
 * Each phrase fades/slides in, holds, then is replaced. Falls back to a
 * static first phrase when the viewer prefers reduced motion.
 */
export default function RotatingWord({
  phrases,
  interval = 2400,
  className = "",
}: {
  phrases: string[];
  interval?: number;
  className?: string;
}) {
  const [index, setIndex] = useState(0);
  const reduced = useRef(false);

  useEffect(() => {
    reduced.current =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced.current || phrases.length <= 1) return;

    const id = setInterval(() => {
      setIndex((i) => (i + 1) % phrases.length);
    }, interval);
    return () => clearInterval(id);
  }, [phrases.length, interval]);

  return (
    <span className="rotating-word relative inline-block align-top">
      {/* Invisible sizer: reserves space for the widest phrase so the
          layout never shifts as words cycle. */}
      <span aria-hidden="true" className="invisible whitespace-nowrap">
        {phrases.reduce((a, b) => (b.length > a.length ? b : a), "")}
      </span>
      <span
        key={index}
        aria-live="polite"
        className={`rotating-word-item absolute inset-0 whitespace-nowrap ${className}`}
      >
        {phrases[index]}
      </span>
    </span>
  );
}
