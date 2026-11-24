import React from 'react';
import { useTranslation } from '../utils/i18nContext';
import { minimizeDockWindow, toggleMaximizeDockWindow, useDockWindowMaximized } from '../pages/rooms/dock/dockWindowChrome';
import { IS_MAC, WindowControls } from './WindowControls';

export function PopoutWindowControls({ frameName, onClose, closeDisabled }: {
  frameName: string;
  onClose: () => void;
  closeDisabled?: boolean;
}) {
  const { t } = useTranslation();
  const maximized = useDockWindowMaximized(frameName, !IS_MAC);
  return <WindowControls
    maximized={maximized}
    labels={{ minimize: t('window.minimize'), maximize: t('window.maximize'), restore: t('window.restore'), close: t('common.close') }}
    onMinimize={() => minimizeDockWindow(frameName)}
    onToggleMaximize={() => toggleMaximizeDockWindow(frameName)}
    onClose={onClose}
    closeDisabled={closeDisabled}
  />;
}
