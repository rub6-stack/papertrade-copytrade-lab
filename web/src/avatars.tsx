export function Avatar({ id }: { id: string }) {
  const kind = id.includes("doom") ? "doom"
    : id.includes("illuminati") ? "eye"
    : id.includes("ebvloed") ? "tide"
    : id.includes("dwerg") ? "dwarf"
    : id.includes("gg30") ? "gann"
    : id.includes("maan") || id.includes("thun") ? "moon"
    : id.includes("nummer") ? "num"
    : id.includes("munt") ? "coin"
    : id.includes("squeeze") || id.includes("liq") ? "skull"
    : "ape";
  return (
    <svg className={`avatar ${kind}`} viewBox="0 0 64 64" aria-hidden="true">
      {kind === "doom" && <g><circle cx="32" cy="34" r="18" /><path d="M22 30h6M36 30h6M24 42h16" stroke="currentColor" strokeWidth="2" /><path d="M32 8l4 10h-8z" /></g>}
      {kind === "eye" && <g><path d="M8 32l24-16 24 16-24 16z" /><circle cx="32" cy="32" r="6" /></g>}
      {kind === "tide" && <g><path d="M6 40c6-8 10-8 16 0s10 8 16 0 10-8 16 0" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="46" cy="16" r="6" /></g>}
      {kind === "dwarf" && <g><circle cx="24" cy="28" r="8" /><path d="M34 22h18v22H34z" /><path d="M34 28h18" stroke="currentColor" /></g>}
      {kind === "gann" && <g><path d="M32 8c10 8 18 14 18 24a18 18 0 1 1-28-15" fill="none" stroke="currentColor" strokeWidth="3" /></g>}
      {kind === "moon" && <g><path d="M36 12a16 16 0 1 0 0 40 12 12 0 1 1 0-40z" /></g>}
      {kind === "skull" && <g><circle cx="32" cy="28" r="14" /><path d="M24 44h16v8H24z" /><circle cx="26" cy="28" r="3" /><circle cx="38" cy="28" r="3" /></g>}
      {kind === "num" && <text x="18" y="42" fontSize="28" fill="currentColor">5</text>}
      {kind === "coin" && <g><circle cx="32" cy="32" r="16" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M32 20v24M24 32h16" stroke="currentColor" /></g>}
      {kind === "ape" && <g><circle cx="32" cy="34" r="14" /><circle cx="16" cy="34" r="6" /><circle cx="48" cy="34" r="6" /><circle cx="27" cy="32" r="2" /><circle cx="37" cy="32" r="2" /></g>}
    </svg>
  );
}
