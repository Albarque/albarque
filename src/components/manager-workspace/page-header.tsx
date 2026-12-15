"use client";
import React from "react";
import { PageHelp } from "@/components/primitives/PageHelp";
/**
 * The one header bar every top-bar page uses: title and a short subtitle on
 * one line, then the page's own view tabs, then actions on the right.
 * `eyebrow` is the page title and `title` the subtitle (kept for old callers).
 */
export function WorkspacePageHeader({
  actions,
  className,
  eyebrow,
  tabs,
  title,
}: {
  actions?: React.ReactNode;
  className?: string;
  eyebrow: string;
  tabs?: React.ReactNode;
  title?: string;
}) {
  return (
    <div
      className={className ? `om-main-header ${className}` : "om-main-header"}
    >
      <div className="om-main-header-heading">
        {title ? (
          <>
            <h1 className="om-main-header-title">{eyebrow}</h1>
            <p className="om-main-header-description">{title}</p>
          </>
        ) : (
          <h1 className="om-main-header-eyebrow om-main-header-single-title">
            {eyebrow}
          </h1>
        )}
      </div>
      {tabs ? <div className="om-main-header-tabs">{tabs}</div> : null}
      <div className="om-main-header-spacer" />
      <div className="om-main-header-actions">
        <PageHelp />
        {actions}
      </div>
    </div>
  );
}
