"use client";
import type { ReactNode } from "react";
import { X } from "lucide-react";
export function RecoveryNotice({ message, closeLabel, onClose, children }: {
  message: string;
  closeLabel: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  return <div className="manager-recovery-notice" role="status">
    <div className="manager-recovery-notice-content"><p>{message}</p><div className="manager-recovery-notice-actions">{children}</div></div>
    <button type="button" className="om-icon-button" aria-label={closeLabel} onClick={onClose}><X size={18} aria-hidden="true" /></button>
  </div>;
}
