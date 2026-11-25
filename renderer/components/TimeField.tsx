import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from '../utils/i18nContext';
import Icon from './Icon';
import { FieldPicker } from './FieldPicker';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const twoDigits = (value: number) => String(value).padStart(2, '0');

interface TimeFieldProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  className?: string;
  disabled?: boolean;
  invalid?: boolean;
}

export function TimeField({ value, onChange, label, className, disabled, invalid }: TimeFieldProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(value);
  const [hour, setHour] = useState('00');
  const [minute, setMinute] = useState('00');
  const lastEmitted = useRef(value);
  useEffect(() => {
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    setDraft(value);
  }, [value]);

  const edit = (input: string) => {
    setDraft(input);
    const next = TIME.test(input) ? input : '';
    if (value !== next) {
      lastEmitted.current = next;
      onChange(next);
    }
  };

  return <div className={`time-field${className ? ` ${className}` : ''}`}>
    <input type="text" aria-label={label} value={draft} placeholder="00:00" maxLength={5} disabled={disabled}
      spellCheck={false} aria-invalid={invalid || (!!draft && !TIME.test(draft))}
      onChange={event => edit(event.target.value)} />
    <FieldPicker className="field-picker-icon" panelClassName="field-picker--time" disabled={disabled}
      label={`${t('picker.time.choose')} · ${label}`} trigger={<Icon name="clock" size={16} />}
      onOpen={() => {
        const [h, m] = TIME.test(value) ? value.split(':') : ['00', '00'];
        setHour(h);
        setMinute(m);
      }}>
      {close => {
        const time = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
        const commit = () => { if (hour && minute && TIME.test(time)) { edit(time); close(); } };
        return <>
          <div className="field-picker-time-parts">
            {[
              { label: t('picker.time.hour'), value: hour, set: setHour, max: 23 },
              { label: t('picker.time.minute'), value: minute, set: setMinute, max: 59 },
            ].map((part, index) => <div className="field-picker-time-part" key={part.label}>
              <span className="field-picker-time-caption" aria-hidden="true">{part.label}</span>
              <button type="button" className="field-picker-icon" aria-label={`${part.label} +1`}
                onClick={() => part.set(twoDigits((Number(part.value) + 1) % (part.max + 1)))}><Icon name="chevron-up" size={15} /></button>
              <input className="field-picker-text" data-picker-focus={index === 0 ? '' : undefined} type="text" inputMode="numeric" maxLength={2}
                aria-label={part.label} value={part.value} onChange={event => part.set(event.target.value.replace(/\D/g, ''))}
                onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
              <button type="button" className="field-picker-icon" aria-label={`${part.label} −1`}
                onClick={() => part.set(twoDigits((Number(part.value) + part.max) % (part.max + 1)))}><Icon name="chevron-down" size={15} /></button>
            </div>)}
          </div>
          <button className="field-picker-action" type="button" onClick={commit} disabled={!hour || !minute || !TIME.test(time)}>{t('picker.apply')}</button>
        </>;
      }}
    </FieldPicker>
  </div>;
}
