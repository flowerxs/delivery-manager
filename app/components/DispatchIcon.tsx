type IconName = "order" | "rider" | "check" | "arrow" | "search" | "list" | "close" | "map";
export default function DispatchIcon({ name }: { name: IconName }) {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === "order" && <><path d="M5 7h14l1 14H4L5 7Z" /><path d="M8 8V6a4 4 0 0 1 8 0v2" /></>}
    {name === "rider" && <><circle cx="5" cy="18" r="3" /><circle cx="19" cy="18" r="3" /><path d="m5 18 5-9 4 5h5l-2-5h-3M8 18h6l-4-9H7M16 5h3" /><circle cx="12" cy="4" r="2" /></>}
    {name === "check" && <path d="m5 12 4 4L19 6" />}
    {name === "arrow" && <path d="M4 12h16m-6-6 6 6-6 6" />}
    {name === "search" && <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>}
    {name === "list" && <><path d="M9 6h12M9 12h12M9 18h12M3 6h.01M3 12h.01M3 18h.01" /></>}
    {name === "close" && <path d="m6 6 12 12M6 18 18 6" />}
    {name === "map" && <path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2V5Zm6-2v16m6-14v16" />}
  </svg>;
}
