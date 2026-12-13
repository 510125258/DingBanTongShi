import { Select } from 'antd';

import { UiTextArea } from '../ui/antd';
import { t } from '../i18n';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

interface HttpRequestLineInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export function parseRequestLine(value: string): { method: string; url: string } {
  const text = value.trim();
  if (!text) return { method: 'POST', url: '' };
  const separator = text.indexOf(' ');
  if (separator > 0) {
    const method = text.slice(0, separator).trim().toUpperCase();
    if (METHODS.includes(method)) {
      return { method, url: text.slice(separator + 1).trim() };
    }
  }
  return { method: 'POST', url: text };
}

export function HttpRequestLineInput({ value, onChange, placeholder }: HttpRequestLineInputProps) {
  const { method, url } = parseRequestLine(value);

  return (
    <div className="http-request-line">
      <Select
        value={method}
        options={METHODS.map((item) => ({ value: item, label: item }))}
        onChange={(next) => onChange(`${next} ${url}`.trim())}
        popupMatchSelectWidth={96}
        style={{ width: 88, minWidth: 0 }}
      />
      <UiTextArea
        className="text-input textarea"
        rows={1}
        value={url}
        onChange={(event) => onChange(`${method} ${event.target.value}`.trim())}
        placeholder={placeholder ?? t('ui.designer.httpRequestLine.urlPlaceholder')}
        style={{ flex: 1, minWidth: 0 }}
      />
    </div>
  );
}
