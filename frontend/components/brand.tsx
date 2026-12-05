// Brand components. No "use client": they render on the server and in client components alike.
import clsx from "clsx";

/**
 * Hive Code product lockup: the official Drone Hive Studios emblem (unaltered, from the
 * supplied logo files in /public/brand) next to the HIVE CODE wordmark.
 */
export function Logo({ size = 28, withText = true, className, tone = "light" }: { size?: number; withText?: boolean; className?: string; tone?: "light" | "dark" }) {
  return (
    <span className={clsx("inline-flex items-center gap-2.5", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={tone === "light" ? "/brand/emblem-white.png" : "/brand/emblem-black.png"}
        width={size}
        height={Math.round(size * 1.017)}
        alt={withText ? "" : "Hive Code by Drone Hive Studios"}
        className="shrink-0"
        style={{ width: size, height: "auto" }}
      />
      {withText && (
        <span className="flex flex-col leading-none">
          <span className={clsx("text-[15px] font-bold uppercase tracking-[0.16em]", tone === "light" ? "text-ink" : "text-onaccent")}>
            Hive <span className="text-accent">Code</span>
          </span>
          {size >= 26 && (
            <span className={clsx("mt-[5px] text-[8.5px] font-medium uppercase tracking-[0.32em]", tone === "light" ? "text-mute" : "text-[#55524a]")}>
              Drone Hive Studios
            </span>
          )}
        </span>
      )}
    </span>
  );
}

/** The full official Drone Hive Studios logo (emblem + wordmark), exactly as supplied. */
export function DroneHiveLogo({ width = 180, tone = "light", className }: { width?: number; tone?: "light" | "dark"; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={tone === "light" ? "/brand/dronehive-studios-white.png" : "/brand/dronehive-studios-black.png"}
      alt="Drone Hive Studios"
      width={width}
      height={Math.round(width * 0.669)}
      className={className}
      style={{ width, height: "auto" }}
    />
  );
}

export function DroneHiveCredit({ compact = false }: { compact?: boolean }) {
  return (
    <a
      href="/#studio"
      className="group inline-flex items-center gap-2 text-[11px] text-mute transition-colors hover:text-ink"
      title="Drone Hive Studios | Developer ndrone40"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/emblem-white.png" alt="" width={16} height={16} className="opacity-70 transition-opacity group-hover:opacity-100" style={{ width: 16, height: "auto" }} />
      <span className="uppercase tracking-[0.18em]">{compact ? "Drone Hive Studios" : "Drone Hive Studios · ndrone40"}</span>
    </a>
  );
}

/** A small pointy-top hexagon holding an icon: the hive motif used across the app. */
export function HexIcon({ icon: Icon, size = 36, tone = "accent", className }: { icon: React.ElementType; size?: number; tone?: "accent" | "neutral"; className?: string }) {
  return (
    <span
      className={clsx("relative inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: Math.round(size * 1.12) }}
      aria-hidden
    >
      <svg viewBox="0 0 100 112" className="absolute inset-0 h-full w-full">
        <path
          d="M50 3 96 29.5v53L50 109 4 82.5v-53Z"
          fill={tone === "accent" ? "rgba(211,142,11,0.10)" : "rgba(242,240,233,0.03)"}
          stroke={tone === "accent" ? "rgba(211,142,11,0.55)" : "rgba(242,240,233,0.16)"}
          strokeWidth="3"
          strokeLinejoin="round"
        />
      </svg>
      <Icon className={clsx("relative", tone === "accent" ? "text-accent" : "text-mute")} style={{ width: size * 0.42, height: size * 0.42 }} strokeWidth={1.75} />
    </span>
  );
}

