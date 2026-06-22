import { useEffect } from "react";
import { RepoBar } from "./components/RepoBar";
import { PrList } from "./components/PrList";
import { PrDetail } from "./components/PrDetail";
import { ConflictRadar } from "./components/ConflictRadar";
import { useGitCloudStore } from "../../store/gitCloudStore";

export function GitSmartPage() {
  const initGitContext = useGitCloudStore((s) => s.initGitContext);

  useEffect(() => {
    void initGitContext();
  }, []);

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
