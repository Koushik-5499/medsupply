export interface SkeletonProps {
  lines?: number;
  width?: string;
  height?: string;
  circle?: boolean;
  label?: string;
}

export function Skeleton({
  lines = 1,
  width = '100%',
  height = '1rem',
  circle = false,
  label = 'Loading content',
}: Readonly<SkeletonProps>) {
  const count = Math.max(1, lines);
  return (
    <div className="skeleton-group" role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: count }).map((_, idx) => {
        const lineWidth = count > 1 && idx === count - 1 && !circle ? '72%' : width;
        return (
          <span
            key={idx}
            className={`skeleton-box ${circle ? 'skeleton-box--circle' : ''}`}
            style={{ width: lineWidth, height }}
            aria-hidden="true"
          />
        );
      })}
      <span className="sr-only">{label}</span>
    </div>
  );
}
