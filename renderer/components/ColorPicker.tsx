import React, { useState } from 'react';
import { hslToRgb, parseColor, rgbToHsl, toHex } from '../../shared/color';
import { useTranslation } from '../utils/i18nContext';
import { FieldPicker } from './FieldPicker';

interface ColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  label: string;
  className?: string;
  disabled?: boolean;
}

const channels = ['h', 's', 'l'] as const;
const rgbaOf = (value: string) => parseColor(value) ?? { r: 0, g: 0, b: 0, a: 1 };

export function ColorPicker({ value, onChange, label, className = 'accent-swatch', disabled }: ColorPickerProps) {
  const { t } = useTranslation();
  const hex = toHex(rgbaOf(value));
  const [draft, setDraft] = useState(hex);
  const [hsl, setHsl] = useState(() => rgbToHsl(rgbaOf(value)));
  const valid = /^#[a-f\d]{6}$/i.test(draft);
  const editHex = (next: string) => {
    setDraft(next);
    if (!/^#[a-f\d]{6}$/i.test(next)) return;
    setHsl(rgbToHsl(rgbaOf(next)));
    onChange(next.toLowerCase());
  };

  return <FieldPicker label={label} className={`color-picker-trigger ${className}`} disabled={disabled}
    trigger={<span style={{ background: hex }} />} panelClassName="field-picker--color"
    onOpen={() => { setDraft(hex); setHsl(rgbToHsl(rgbaOf(value))); }}>
    {() => <>
      <label className="field-picker-color-head">
        <span className="field-picker-color-sample" style={{ background: hex }} aria-hidden="true" />
        <span>HEX</span>
        <input className="field-picker-text" data-picker-focus aria-label="HEX" maxLength={7} spellCheck={false}
          value={draft} disabled={disabled} aria-invalid={!valid} onChange={event => editHex(event.target.value)} onBlur={() => setDraft(hex)} />
      </label>
      {channels.map(channel => {
        const limit = channel === 'h' ? 359 : 100;
        return <label className="field-picker-color-channel" key={channel}>
          <span>{t(`picker.color.${channel}`)}</span>
          <input type="range" min={0} max={limit} value={channel === 'h' ? hsl.h % 360 : hsl[channel]} disabled={disabled}
            onChange={event => {
              const next = { ...hsl, [channel]: Number(event.target.value) };
              const color = toHex(hslToRgb(next));
              setHsl(next);
              setDraft(color);
              onChange(color);
            }} />
        </label>;
      })}
    </>}
  </FieldPicker>;
}
