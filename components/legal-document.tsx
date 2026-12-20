import type { LegalSection } from "@/lib/legal-content";

/** Shared renderer for /terms, /privacy and /legal. Plain, readable, printable. */
export function LegalDocument({
  title,
  updatedAt,
  sections,
}: {
  title: string;
  updatedAt: string;
  sections: LegalSection[];
}) {
  return (
    <main className="min-h-screen bg-neutral-50 px-4 py-10 sm:px-6">
      <article className="mx-auto max-w-2xl rounded-2xl border bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-2xl font-bold text-neutral-900">{title}</h1>
        <p className="mt-1 text-xs text-neutral-500">ปรับปรุงล่าสุด: {updatedAt}</p>
        <div className="mt-6 space-y-6">
          {sections.map((section) => (
            <section key={section.heading}>
              <h2 className="text-base font-semibold text-neutral-900">{section.heading}</h2>
              {section.body.map((paragraph) => (
                <p key={paragraph} className="mt-1 text-sm leading-relaxed text-neutral-700">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
        <div className="mt-8 border-t pt-4 text-xs text-neutral-500">
          มีคำถามติดต่อ <a className="underline" href="/legal">ข้อมูลทางกฎหมายและการติดต่อ</a>
        </div>
      </article>
    </main>
  );
}
