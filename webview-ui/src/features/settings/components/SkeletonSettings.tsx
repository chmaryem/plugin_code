export function SkeletonSettings() {
  return (
    <div className="animate-pulse space-y-6 p-6">
      <div className="h-4 w-32 rounded bg-caSurface2" />
      <div className="h-8 w-48 rounded bg-caSurface2" />

      <div className="flex gap-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-6 w-24 rounded-full bg-caSurface2" />
        ))}
      </div>

      <div className="h-10 w-full rounded-xl bg-caSurface2" />

      <div className="flex gap-6">
        <div className="w-52 space-y-2 shrink-0">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-10 rounded-xl bg-caSurface2" />
          ))}
        </div>
        <div className="flex-1 space-y-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex justify-between py-4 border-b border-caBorder/30">
              <div className="space-y-1.5">
                <div className="h-4 w-40 rounded bg-caSurface2" />
                <div className="h-3 w-64 rounded bg-caSurface2/60" />
              </div>
              <div className="h-5 w-9 rounded-full bg-caSurface2" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
