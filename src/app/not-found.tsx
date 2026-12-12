import Link from "next/link";

export default function NotFound() {
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-5 text-center">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <Link href="/" className="mt-4 text-cyan-300 underline focus:outline-none focus:ring-2 focus:ring-cyan-300">
        Go to the registration form
      </Link>
    </main>
  );
}
