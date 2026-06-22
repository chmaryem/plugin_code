import { useEffect, useRef, useState } from "react";
import { ChevronUp, LogOut, Settings, User } from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { useUiStore } from "../../store/uiStore";

function MenuItem({
  icon,
  label,
  onClick,
  danger = false,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={[
        "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition",
        danger
          ? "text-slate-400 hover:bg-caDanger/10 hover:text-caDanger"
          : "text-slate-300 hover:bg-caSurface2 hover:text-white",
      ].join(" ")}
    >
      {icon}
      {label}
    </button>
  );
}

export function UserMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const setActivePage = useUiStore((s) => s.setActivePage);

  const displayName = user?.name || user?.email?.split("@")[0] || "—";
  const role = user?.role || "Developer";
  const initials = displayName.slice(0, 2).toUpperCase();

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  function navigate(page: "settings") {
    setOpen(false);
    setActivePage(page);
  }

  return (
    <div ref={ref} className="relative border-t border-caBorder p-3">
      {/* Dropdown — opens upward */}
      {open && (
        <div className="absolute bottom-full left-3 right-3 mb-2 overflow-hidden rounded-2xl border border-caBorder bg-caSurface shadow-xl shadow-black/50">
          {/* Identity header */}
          <div className="flex items-center gap-3 px-4 py-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-caPrimary/20 text-xs font-black text-caPrimary">
              {initials}
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-white">{displayName}</p>
              <p className="text-[10px] text-slate-500">{role}</p>
            </div>
          </div>

          <div className="border-t border-caBorder" />

          <div className="p-1">
            <MenuItem
              icon={<User size={13} />}
              label="Profile"
              onClick={() => navigate("settings")}
            />
            <MenuItem
              icon={<Settings size={13} />}
              label="Settings"
              onClick={() => navigate("settings")}
            />
          </div>

          <div className="border-t border-caBorder" />

          <div className="p-1">
            <MenuItem
              icon={<LogOut size={13} />}
              label="Log out"
              danger
              onClick={() => { setOpen(false); void logout(); }}
            />
          </div>
        </div>
      )}

      {/* Trigger button */}
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 rounded-2xl bg-caBg px-3 py-2.5 transition hover:bg-caSurface2"
      >
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-caPrimary/20 text-xs font-black text-caPrimary">
          {initials}
        </div>
        <div className="min-w-0 flex-1 text-left">
          <p className="truncate text-xs font-bold text-white">{displayName}</p>
          <p className="text-[10px] text-slate-500">{role} · logged in</p>
        </div>
        <ChevronUp
          size={13}
          className={`shrink-0 text-slate-500 transition-transform duration-200 ${open ? "" : "rotate-180"}`}
        />
      </button>
    </div>
  );
}
