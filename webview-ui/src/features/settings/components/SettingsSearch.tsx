import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";

export function SettingsSearch() {
  const { searchQuery, setSearchQuery } = useSettingsStore();
  const [local, setLocal] = useState(searchQuery);

  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(local), 200);
    return () => clearTimeout(t);
  }, [local]);

  return (
    <div className="relative">
      <Search
        size={14}
        className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none"
      />
      <input
        value={local}
        onChange={(e) => setLocal(e.target.value)}
        placeholder="Search settings…"
        className="w-full rounded-xl bg-caSurface border border-caBorder pl-9 pr-9 py-2 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-caPrimary"
      />
      {local && (
        <button
          onClick={() => { setLocal(""); setSearchQuery(""); }}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white transition"
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
}
