import type { HTMLAttributes } from "react";
import "./Separator.css";

interface SeparatorProps extends HTMLAttributes<HTMLDivElement> {
  readonly orientation?: "horizontal" | "vertical";
}

export function Separator({
  orientation = "horizontal",
  className = "",
  ...props
}: SeparatorProps) {
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      className={`ui-separator ui-separator--${orientation} ${className}`.trim()}
      {...props}
    />
  );
}
