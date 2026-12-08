"use client";

export default function OperationalPagination({ label, page, total, onChange }: {
  label: string;
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  if (total <= 1) return null;

  return (
    <nav className="operational-pagination" aria-label={label}>
      <button type="button" disabled={page === 0} onClick={() => onChange(page - 1)}>Anterior</button>
      <span role="status">{page + 1} de {total}</span>
      <button type="button" disabled={page + 1 >= total} onClick={() => onChange(page + 1)}>Siguiente</button>
    </nav>
  );
}
