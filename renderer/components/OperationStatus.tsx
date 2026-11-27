import React from 'react';
import type { OperationState } from '../../shared/operations';
import { isOperationActive, operationPercent } from '../../shared/operations';
import { useTranslation } from '../utils/i18nContext';
import { OperationProgress } from './OperationProgress';

/** Uses the same translated owner state for detailed rows and settings exports. */
export function useOperationText(operation: OperationState) {
  const { t } = useTranslation();
  return {
    stage: t(`operation.stage.${operation.stage}`),
    status: t(`operation.status.${operation.status}`),
    reason: operation.waitingFor ? t(`operation.wait.${operation.waitingFor}`) : null,
    percent: operationPercent(operation),
  };
}
export const OperationStatus: React.FC<{ operation: OperationState; showProgress?: boolean; explanation?: string }> = ({ operation, showProgress = true, explanation }) => {
  const { t } = useTranslation();
  const text = useOperationText(operation);
  const value = showProgress && (isOperationActive(operation) || text.percent !== null)
    ? text.percent === null ? null : text.percent / 100 : undefined;
  return <div className="operation-status" data-operation-stage={operation.stage} data-operation-status={operation.status}>
    <OperationProgress label={text.stage} detail={text.status + (text.percent === null ? '' : ` · ${text.percent.toFixed(0)}%`)}
      value={value} note={explanation ?? text.reason ?? undefined}
      variant={operation.status === 'failed' ? 'error' : operation.status === 'succeeded' ? 'success' : 'default'} />
    {operation.lastResult && <p className="operation-status-result">{t('operation.lastResult')}: {t(`operation.stage.${operation.lastResult.stage}`)} · {t(`operation.status.${operation.lastResult.status}`)}</p>}
  </div>;
};
