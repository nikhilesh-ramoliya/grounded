import { Brand } from "@/components/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-5 py-12">
      <Brand size="lg" />
      <p className="mt-4 font-serif text-[1.0625rem] leading-relaxed text-ink-soft">
        Ask questions of your own documents. Every sentence of an answer is backed by lines copied from them. When they
        do not contain the answer, it says “not found” instead of guessing.
      </p>
      <div className="mt-8">{children}</div>
    </main>
  );
}
