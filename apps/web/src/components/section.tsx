import { useId, type ReactNode } from 'react';

/** Titled card used by the admin forms. */
export function Section({
  title,
  help,
  children,
}: {
  title: string;
  help?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="space-y-4 rounded-2xl border bg-card p-5 shadow-card sm:p-6"
    >
      <div className="space-y-1">
        <h2 id={id} className="text-lg font-semibold tracking-tight">
          {title}
        </h2>
        {help && <p className="text-[0.9375rem] text-muted-foreground">{help}</p>}
      </div>
      {children}
    </section>
  );
}
