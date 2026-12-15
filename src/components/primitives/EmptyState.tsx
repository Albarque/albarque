"use client";
import type { ReactNode } from "react";
export function EmptyState({
  icon,
  title,
  description,
  actions
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="om-empty">
      <div className="om-empty-icon" aria-hidden="true">{icon ?? "✦"}</div>
      <h2 className="om-empty-title">{title}</h2>
      <p className="om-empty-description">{description}</p>
      {actions ? <div className="om-empty-actions">{actions}</div> : null}
    </div>
  );
}
