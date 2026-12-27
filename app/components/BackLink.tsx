import Link from "next/link";
import type { ReactNode } from "react";

type BackLinkProps = {
  children: ReactNode;
  href?: string;
  variant?: "default" | "on-plum";
  className?: string;
  title?: string;
  ariaLabel?: string;
};

export default function BackLink({
  children,
  href = "/",
  variant = "default",
  className = "",
  title,
  ariaLabel,
}: BackLinkProps) {
  const surface = variant === "on-plum"
    ? "border-white/20 bg-white/10 text-[#FAF7F1] hover:border-white/35 hover:bg-white/20 focus-visible:outline-[#FAF7F1]"
    : "border-[#D6C6D8] bg-white text-[#3A0F3D] hover:border-[#B794F4] hover:bg-[#F4EDFB] focus-visible:outline-[#8F63C9]";
  const iconSurface = variant === "on-plum" ? "bg-white/10 group-hover:bg-white/20" : "bg-[#B794F4]/20 group-hover:bg-[#B794F4]/35";

  return (
    <Link
      href={href}
      title={title}
      aria-label={ariaLabel}
      className={`group inline-flex min-h-11 items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 active:translate-y-0 ${surface} ${className}`}
    >
      <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-base transition ${iconSurface}`}>
        ←
      </span>
      <span>{children}</span>
    </Link>
  );
}
