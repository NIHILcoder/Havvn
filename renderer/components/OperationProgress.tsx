import React from 'react';
import { ProgressBar } from './ProgressBar';

export function OperationProgress({ label, detail, note, value, variant = 'default' }: {
  label: string;
  detail?: string;
  note?: string;
  /** Undefined hides the bar. Null indicates active work with no measured fraction. */
  value?: number | null;
  variant?: 'default' | 'success' | 'warning' | 'error';
}) {
  return <div className="operation-progress">
    <div className="operation-status-heading" role="status">
      <div>{label}</div>
      {detail && <span>{detail}</span>}
    </div>
    {value !== undefined && <ProgressBar value={value} size="sm" label={label} variant={variant} />}
    {note && <p className="operation-status-reason">{note}</p>}
  </div>;
}
