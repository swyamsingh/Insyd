import type { AppProps } from 'next/app';
import '../styles/globals.css';

export default function MyApp({ Component, pageProps }: AppProps) {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="mx-auto max-w-5xl px-4 h-14 flex items-center justify-between">
          <h1 className="text-lg font-semibold">Insyd</h1>
          <a href="/" className="text-sm text-blue-600 hover:underline">Home</a>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Component {...pageProps} />
      </main>
      <footer className="border-t bg-white/80">
        <div className="mx-auto max-w-5xl px-4 h-12 flex items-center justify-between text-xs text-gray-500">
          <span>Notifications demo</span>
          <a className="hover:underline" href="/api">API</a>
        </div>
      </footer>
    </div>
  );
}
