import React from "react";

interface CodeDiffPreviewProps {
  currentCode?: string;
  fixedCode?: string;
}

function CodeBlock({
  label,
  code,
  tone,
}: {
  label: string;
  code: string;
  tone: "before" | "after";
}) {
  const allLines = String(code || "").split("\n");
  const lines = allLines.slice(0, 18);

  return (
    <div className="overflow-hidden rounded-xl border border-caBorder bg-caBg">
      <div className="flex items-center justify-between border-b border-caBorder px-3 py-2">
        <span className="text-xs font-semibold text-slate-300">{label}</span>
        <span
          className={[
            "rounded-full px-2 py-0.5 text-[10px] font-bold",
            tone === "before"
              ? "bg-red-500/10 text-red-200"
              : "bg-emerald-500/10 text-emerald-200",
          ].join(" ")}
        >
          {tone === "before" ? "CURRENT" : "AI FIX"}
        </span>
      </div>

      <pre
        className={[
          "max-h-72 overflow-auto p-3 text-xs leading-5",
          tone === "before"
            ? "bg-red-950/10 text-red-100"
            : "bg-emerald-950/10 text-emerald-100",
        ].join(" ")}
      >
        <code>
          {lines.map((line, index) => (
            <div
              key={`${tone}-${index}`}
              className="grid grid-cols-[2.5rem_1fr] gap-3"
            >
              <span className="select-none text-right text-slate-500">
                {index + 1}
              </span>
              <span className="whitespace-pre-wrap break-words">
                {line || " "}
              </span>
            </div>
          ))}

          {allLines.length > lines.length ? (
            <div className="mt-2 text-slate-500">
              ... preview truncated ...
            </div>
          ) : null}
        </code>
      </pre>
    </div>
  );
}

export function CodeDiffPreview({
  currentCode,
  fixedCode,
}: CodeDiffPreviewProps) {
  if (!currentCode && !fixedCode) {
    return (
      <div className="rounded-xl border border-dashed border-caBorder bg-caBg p-3 text-xs text-slate-500">
        No direct code replacement is attached to this issue yet. Use Ask AI to
        prepare a fix.
      </div>
    );
  }

  return (
    <div className="grid gap-3 xl:grid-cols-2">
      {currentCode ? (
        <CodeBlock label="Current code" code={currentCode} tone="before" />
      ) : null}

      {fixedCode ? (
        <CodeBlock label="Suggested fix" code={fixedCode} tone="after" />
      ) : null}
    </div>
  );
}

export default CodeDiffPreview;