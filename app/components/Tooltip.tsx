"use client";
import { useId, type ReactNode } from "react";

export function Tip({ text, children }: { text: string; children: ReactNode }) {
  const id = useId();
  return (
    <span className="tip">
      {children}
      <button type="button" className="tip-trigger" aria-describedby={id} aria-label="Explanation">
        ?
      </button>
      <span className="tip-body" id={id} role="tooltip">
        {text}
      </span>
    </span>
  );
}
