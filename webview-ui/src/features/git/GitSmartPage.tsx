import { RepoBar } from "./components/RepoBar";
import { PrList } from "./components/PrList";
import { PrDetail } from "./components/PrDetail";
import { ConflictRadar } from "./components/ConflictRadar";

export function GitSmartPage() {
  return (
    <div className="flex h-full flex-col overflow-hidden bg-caBg">
      <RepoBar />

      <div className="flex min-h-0 flex-1">
        <PrList />
        <PrDetail />
      </div>

      <ConflictRadar />
    </div>
  );
}
