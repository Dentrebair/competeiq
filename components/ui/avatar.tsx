import { SOFT, hueOf } from "@/components/ui/hue";

/** A competitor's initials in a square of its own colour, standing in for a logo the app does not have. */
export function Avatar({ name, className = "size-9 text-xs" }: { name: string; className?: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join("");
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-lg font-semibold ${SOFT[hueOf(name)]} ${className}`}>
      {initials || "?"}
    </span>
  );
}
