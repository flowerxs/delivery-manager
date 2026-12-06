import type { ReactNode } from "react";
import BackLink from "./BackLink";

type SectionHeaderProps = {
  eyebrow: string;
  title: string;
  description: string;
  backLabel?: string | null;
  aside?: ReactNode;
};

export default function SectionHeader({
  eyebrow,
  title,
  description,
  backLabel = "Inicio",
  aside,
}: SectionHeaderProps) {
  return (
    <header className="section-header relative mb-6 overflow-hidden rounded-[2rem] bg-[#3A0F3D] px-5 py-6 text-[#FAF7F1] shadow-[0_20px_60px_-30px_rgba(58,15,61,0.6)] sm:px-8 sm:py-8">
      <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-28 h-72 w-72 rounded-full border-[36px] border-[#B794F4]/20" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 right-32 h-56 w-56 rounded-full bg-[#FF8F7A]/10 blur-2xl" />
      <div className="section-header-content relative z-10 flex flex-wrap items-start justify-between gap-6">
        <div className="section-header-copy max-w-2xl">
          {backLabel !== null && <BackLink variant="on-plum" className="mb-6">{backLabel}</BackLink>}
          <p className="section-header-eyebrow text-xs font-bold uppercase tracking-[0.24em] text-[#FF8F7A]">{eyebrow}</p>
          <h1 className="section-header-title mt-2 text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
          <p className="section-header-description mt-3 max-w-xl text-sm leading-6 text-[#FAF7F1]/75 sm:text-base">{description}</p>
        </div>
        {aside}
      </div>
    </header>
  );
}
