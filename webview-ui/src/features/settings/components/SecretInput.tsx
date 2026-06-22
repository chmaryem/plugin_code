import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

interface Props {
  id?: string;
  value: string;
  placeholder?: string;
  onChange?: (val: string) => void;
  readOnly?: boolean;
  masked?: boolean;
}

export function SecretInput({ id, value, placeholder, onChange, readOnly, masked = true }: Props) {
  const [revealed, setRevealed] = useState(false);
  const isSet = value && value !== "••••••" && value.length > 0;

  return (
    <div className="flex items-center gap-1">
      <div className="relative">
        <input
          id={id}
          type={revealed && !masked ? "text" : "password"}
          value={value}
          placeholder={placeholder ?? "Not configured"}
          readOnly={readOnly}
          onChange={(e) => onChange?.(e.target.value)}
          className={[
            "w-52 rounded-lg bg-caBg border border-caBorder px-3 py-1.5 text-sm text-white",
            "placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-caPrimary",
            readOnly ? "cursor-default opacity-60" : "",
          ].join(" ")}
        />
      </div>

      {!readOnly && (
        <button
          type="button"
          onClick={() => setRevealed((p) => !p)}
          className="p-1.5 rounded-lg text-slate-500 hover:text-white hover:bg-caSurface2 transition"
          aria-label={revealed ? "Hide value" : "Show value"}
        >
          {revealed ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      )}

      <span
        className={[
          "ml-1 text-xs font-medium",
          isSet ? "text-caSuccess" : "text-slate-500",
        ].join(" ")}
      >
        {isSet ? "Set" : "Not set"}
      </span>
    </div>
  );
}
