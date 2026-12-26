import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { fmtPct } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * A price move: green/red AND an arrow icon, so direction never rides on colour
 * alone. `children` replaces the default percentage text (e.g. a USD delta).
 * `plain` drops the colour, for use on a coloured ground; the arrow still says it.
 */
export function Change({
  value,
  className,
  iconSize = 14,
  plain = false,
  children,
}: {
  value: number | null | undefined;
  className?: string;
  iconSize?: number;
  plain?: boolean;
  children?: React.ReactNode;
}) {
  const known = value !== null && value !== undefined && Number.isFinite(value);
  // The arrow agrees with the rounded text beside it.
  const move = known && children === undefined ? Number(value.toFixed(2)) : value;
  const dir = !known || !move ? "flat" : move > 0 ? "up" : "down";
  const Icon = dir === "up" ? ArrowUpRight : dir === "down" ? ArrowDownRight : Minus;

  return (
    <span
      className={cn(
        "num inline-flex items-center gap-0.5 whitespace-nowrap",
        !plain && dir === "up" && "text-up",
        !plain && dir === "down" && "text-down",
        !plain && dir === "flat" && "text-muted-foreground",
        className,
      )}
    >
      <Icon size={iconSize} strokeWidth={1.75} aria-hidden />
      <span className="sr-only">{dir === "up" ? "up" : dir === "down" ? "down" : "unchanged"}</span>
      {children ?? fmtPct(value)}
    </span>
  );
}
