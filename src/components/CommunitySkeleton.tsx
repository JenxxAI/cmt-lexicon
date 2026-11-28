import { RequestStatus } from "./RequestStatus";

/** Match the real card proportions so slow requests do not shift the page. */
export function CommunitySkeleton({ detail = false }: { detail?: boolean }) {
  return (
    <div
      aria-busy="true"
      aria-label={detail ? "Loading project" : "Loading projects"}
    >
      <RequestStatus pending>
        {detail ? "Loading project…" : "Loading projects…"}
      </RequestStatus>
      {detail ? (
        <div
          aria-hidden="true"
          className="space-y-5 rounded-[28px] bg-surface p-6"
        >
          <div className="community-skeleton h-4 w-28 rounded" />
          <div className="community-skeleton h-9 w-3/4 rounded-lg" />
          <div className="community-skeleton h-4 w-full rounded" />
          <div className="community-skeleton h-4 w-2/3 rounded" />
          <div className="community-skeleton aspect-[16/10] w-full rounded-2xl" />
        </div>
      ) : (
        <div
          aria-hidden="true"
          className="grid gap-5 md:grid-cols-2 lg:grid-cols-3"
        >
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="min-w-0 rounded-[24px] bg-surface p-3">
              <div className="community-skeleton aspect-[4/3] rounded-2xl" />
              <div className="flex min-h-14 items-center px-2 pt-2">
                <div className="community-skeleton h-5 w-2/3 rounded" />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
