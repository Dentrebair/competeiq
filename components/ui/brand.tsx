/** The product's own mark: an eye on the competition, with the yellow dot that ends every heading for a pupil. */
export const BrandMark = ({ className = "size-8" }: { className?: string }) => (
  <svg aria-hidden viewBox="0 0 32 32" className={`shrink-0 ${className}`}>
    <rect width="32" height="32" rx="7" fill="var(--hero)" />
    <path d="M4.6 16S9.2 8.4 16 8.4 27.4 16 27.4 16 22.8 23.6 16 23.6 4.6 16 4.6 16Z" fill="#fff" />
    <circle cx="16" cy="16" r="4.3" fill="var(--hero)" />
    <circle cx="16" cy="16" r="1.9" fill="var(--sun)" />
  </svg>
);

/** A heading's full stop. */
const Dot = () => <span className="text-sun">.</span>;

/** The words of a heading, which end in the yellow dot unless they already end in something. */
export const Headline = ({ children }: { children: string }) => (
  <>
    {children}
    {/[.?!…]$/.test(children) ? null : <Dot />}
  </>
);

/** Radar lines, and one thing found on them. Our own drawing, for whatever opens on blue. */
export const Rings = ({ className = "" }: { className?: string }) => (
  <svg aria-hidden viewBox="0 0 400 400" fill="none" stroke="currentColor" className={`pointer-events-none text-on-solid ${className}`}>
    <g strokeWidth="1" opacity="0.22">
      {[40, 80, 120, 160, 199].map((radius) => (
        <circle key={radius} cx="200" cy="200" r={radius} />
      ))}
      <path d="M200 1v398M1 200h398" />
    </g>
    <circle cx="313" cy="241" r="5" fill="var(--sun)" stroke="none" className="hidden @5xl:block" />
  </svg>
);
