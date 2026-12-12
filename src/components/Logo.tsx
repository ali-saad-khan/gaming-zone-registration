/** Placeholder logo. Replace this SVG with the client's logo. */
export function Logo({ className = "h-12 w-12" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} role="img" aria-label="Gaming zone logo placeholder">
      <defs>
        <linearGradient id="lg" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="12" fill="url(#lg)" />
      <path
        d="M15 18h18a6 6 0 0 1 5.8 7.4l-1.2 5a3.5 3.5 0 0 1-6 1.4L29 29h-10l-2.6 2.8a3.5 3.5 0 0 1-6-1.4l-1.2-5A6 6 0 0 1 15 18Z"
        fill="#0b0b14"
      />
      <path d="M17 21.5v5M14.5 24h5" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="31" cy="22.5" r="1.3" fill="#8b5cf6" />
      <circle cx="34" cy="25.5" r="1.3" fill="#8b5cf6" />
    </svg>
  );
}
