import {
  Bot,
  ChevronRight,
  Database,
  GitBranch,
  Globe,
  Layers,
  Lock,
  Palette,
  Rocket,
} from "lucide-react";
import type { SettingsSection } from "../../../store/settingsStore";

interface NavItem {
  section: SettingsSection;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  description: string;
}

const NAV: NavItem[] = [
  { section: "overview",  label: "Overview",       icon: Globe,      description: "System status" },
  { section: "ai",        label: "AI Behavior",    icon: Bot,        description: "ChatAgent config" },
  { section: "git",       label: "GitHub & Git",   icon: GitBranch,  description: "Repository context" },
  { section: "cicd",      label: "CI/CD",          icon: Rocket,     description: "Pipeline config" },
  { section: "storage",   label: "Storage",        icon: Database,   description: "PostgreSQL & Redis" },
  { section: "security",  label: "Security",       icon: Lock,       description: "Sessions & auth" },
  { section: "ui",        label: "UI Preferences", icon: Palette,    description: "Appearance" },
  { section: "advanced",  label: "Advanced",       icon: Layers,     description: "Danger zone" },
];

interface Props {
  active: SettingsSection;
  searchQuery: string;
  onChange: (s: SettingsSection) => void;
}

export function SettingsSideNav({ active, searchQuery, onChange }: Props) {
  const filtered = searchQuery
    ? NAV.filter(
        (n) =>
          n.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
          n.description.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : NAV;

  return (
    <nav className="w-52 shrink-0 space-y-0.5">
      {filtered.map((item) => {
        const Icon = item.icon;
        const isActive = active === item.section;
        return (
          <button
            key={item.section}
            onClick={() => onChange(item.section)}
            className={[
              "w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition group",
              isActive
                ? "bg-caPrimary/10 border border-caPrimary/20 text-white"
                : "text-slate-400 hover:bg-caSurface2 hover:text-white border border-transparent",
            ].join(" ")}
          >
            <Icon
              size={16}
              className={isActive ? "text-caPrimary" : "text-slate-500 group-hover:text-slate-300"}
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium leading-tight">{item.label}</span>
              <span className="block text-[11px] text-slate-500 leading-tight mt-0.5">
                {item.description}
              </span>
            </span>
            {isActive && (
              <ChevronRight size={13} className="text-caPrimary/60 shrink-0" />
            )}
          </button>
        );
      })}
    </nav>
  );
}
