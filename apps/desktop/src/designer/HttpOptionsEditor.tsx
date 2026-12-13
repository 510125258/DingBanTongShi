import { AutoComplete, Select, Typography } from 'antd';
import { useEffect, useState } from 'react';

import { UiButton, UiInput } from '../ui/antd';
import { t } from '../i18n';
import type { VariableOption } from './model';
import { variableOptionLabel } from './VariablePicker';

interface PairRow {
  key: string;
  value: string;
}

type AuthMode = 'none' | 'basic' | 'bearer' | 'apiKey' | 'oauth2';

interface HttpOptionsState {
  headers: PairRow[];
  form: PairRow[];
  cookies: PairRow[];
  authMode: AuthMode;
  username: string;
  password: string;
  token: string;
  apiKeyName: string;
  apiKeyValue: string;
  apiKeyIn: 'header' | 'query';
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  scope: string;
}

const AUTH_MODES: AuthMode[] = ['none', 'basic', 'bearer', 'apiKey', 'oauth2'];

function authModeLabel(mode: AuthMode): string {
  switch (mode) {
    case 'none':
      return t('ui.designer.httpOptions.authModes.none');
    case 'basic':
      return t('ui.designer.httpOptions.authModes.basic');
    case 'bearer':
      return t('ui.designer.httpOptions.authModes.bearer');
    case 'apiKey':
      return t('ui.designer.httpOptions.authModes.apiKey');
    case 'oauth2':
      return t('ui.designer.httpOptions.authModes.oauth2');
    default:
      return mode;
  }
}

function pairsFromObject(value: unknown): PairRow[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>).map(([key, item]) => ({
    key,
    value: item === null || item === undefined ? '' : String(item),
  }));
}

function objectFromPairs(rows: PairRow[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const row of rows) {
    if (row.key.trim()) result[row.key.trim()] = row.value.trim();
  }
  return result;
}

function parseOptions(value: string): HttpOptionsState {
  const fallback: HttpOptionsState = {
    headers: [],
    form: [],
    cookies: [],
    authMode: 'none',
    username: '',
    password: '',
    token: '',
    apiKeyName: '',
    apiKeyValue: '',
    apiKeyIn: 'header',
    tokenUrl: '',
    clientId: '',
    clientSecret: '',
    scope: '',
  };
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    const auth =
      parsed.auth && typeof parsed.auth === 'object' && !Array.isArray(parsed.auth)
        ? (parsed.auth as Record<string, unknown>)
        : {};
    const mode = String(auth.mode ?? 'none') as AuthMode;
    return {
      headers: pairsFromObject(parsed.headers),
      form: pairsFromObject(parsed.form),
      cookies: pairsFromObject(parsed.cookies),
      authMode: AUTH_MODES.includes(mode) ? mode : 'none',
      username: String(auth.username ?? ''),
      password: String(auth.password ?? ''),
      token: String(auth.token ?? ''),
      apiKeyName: String(auth.apiKeyName ?? ''),
      apiKeyValue: String(auth.apiKeyValue ?? ''),
      apiKeyIn: auth.apiKeyIn === 'query' ? 'query' : 'header',
      tokenUrl: String(auth.tokenUrl ?? ''),
      clientId: String(auth.clientId ?? ''),
      clientSecret: String(auth.clientSecret ?? ''),
      scope: String(auth.scope ?? ''),
    };
  } catch {
    return fallback;
  }
}

function serializeOptions(state: HttpOptionsState): string {
  const payload: Record<string, unknown> = {};
  const headers = objectFromPairs(state.headers);
  const form = objectFromPairs(state.form);
  const cookies = objectFromPairs(state.cookies);
  if (Object.keys(headers).length > 0) payload.headers = headers;
  if (Object.keys(form).length > 0) payload.form = form;
  if (Object.keys(cookies).length > 0) payload.cookies = cookies;
  if (state.authMode !== 'none') {
    const auth: Record<string, unknown> = { mode: state.authMode };
    if (state.authMode === 'basic') {
      auth.username = state.username;
      auth.password = state.password;
    } else if (state.authMode === 'bearer') {
      auth.token = state.token;
    } else if (state.authMode === 'apiKey') {
      auth.apiKeyName = state.apiKeyName;
      auth.apiKeyValue = state.apiKeyValue;
      auth.apiKeyIn = state.apiKeyIn;
    } else if (state.authMode === 'oauth2') {
      auth.tokenUrl = state.tokenUrl;
      auth.clientId = state.clientId;
      auth.clientSecret = state.clientSecret;
      if (state.scope) auth.scope = state.scope;
    }
    payload.auth = auth;
  }
  return Object.keys(payload).length > 0 ? JSON.stringify(payload) : '';
}

interface HttpOptionsEditorProps {
  value: string;
  options: VariableOption[];
  onChange: (value: string) => void;
}

export function HttpOptionsEditor({ value, options, onChange }: HttpOptionsEditorProps) {
  const [state, setState] = useState<HttpOptionsState>(() => parseOptions(value));

  useEffect(() => {
    setState(parseOptions(value));
  }, [value]);

  const variableOptions = options.map((option) => ({
    value: `{{${option.name}}}`,
    label: variableOptionLabel(option, true),
  }));

  function update(next: HttpOptionsState): void {
    setState(next);
    onChange(serializeOptions(next));
  }

  function updatePairs(section: 'headers' | 'form' | 'cookies', rows: PairRow[]): void {
    update({ ...state, [section]: rows });
  }

  function renderPairs(section: 'headers' | 'form' | 'cookies', label: string): JSX.Element {
    return (
      <div className="http-option-section">
        <Typography.Text strong>{label}</Typography.Text>
        {state[section].map((row, index) => (
          <div className="http-option-row" key={`${section}-${index}`}>
            <UiInput
              value={row.key}
              onChange={(event) => {
                const next = [...state[section]];
                next[index] = { ...row, key: event.target.value };
                updatePairs(section, next);
              }}
              placeholder={t('ui.designer.httpOptions.name')}
            />
            <AutoComplete
              value={row.value}
              options={variableOptions}
              onChange={(nextValue: string) => {
                const next = [...state[section]];
                next[index] = { ...row, value: nextValue };
                updatePairs(section, next);
              }}
              placeholder={t('ui.designer.httpOptions.value')}
              filterOption={(input, option) => {
                const labelText = typeof option?.label === 'string' ? option.label : '';
                return `${String(option?.value ?? '')} ${labelText}`
                  .toLowerCase()
                  .includes(input.toLowerCase());
              }}
              style={{ flex: '1 1 180px', minWidth: 0 }}
            />
            <UiButton
              type="button"
              className="danger small"
              onClick={() =>
                updatePairs(
                  section,
                  state[section].filter((_, rowIndex) => rowIndex !== index),
                )
              }
            >
              {t('ui.designer.httpOptions.remove')}
            </UiButton>
          </div>
        ))}
        <UiButton
          type="button"
          className="dashed"
          block
          onClick={() => updatePairs(section, [...state[section], { key: '', value: '' }])}
        >
          {t('ui.designer.httpOptions.add')}
        </UiButton>
      </div>
    );
  }

  return (
    <div className="http-options-editor">
      {renderPairs('headers', t('ui.designer.httpOptions.headers'))}
      {renderPairs('form', t('ui.designer.httpOptions.form'))}
      {renderPairs('cookies', t('ui.designer.httpOptions.cookies'))}

      <div className="http-option-section">
        <div className="http-option-section-head">
          <Typography.Text strong>{t('ui.designer.httpOptions.auth')}</Typography.Text>
          <Select
            size="small"
            value={state.authMode}
            options={AUTH_MODES.map((mode) => ({
              value: mode,
              label: authModeLabel(mode),
            }))}
            onChange={(mode) => update({ ...state, authMode: mode as AuthMode })}
            style={{ width: 160, flex: 'none' }}
          />
        </div>
        {state.authMode === 'basic' ? (
          <div className="http-option-row">
            <UiInput
              value={state.username}
              onChange={(event) => update({ ...state, username: event.target.value })}
              placeholder={t('ui.designer.httpOptions.username')}
            />
            <UiInput
              value={state.password}
              onChange={(event) => update({ ...state, password: event.target.value })}
              placeholder={t('ui.designer.httpOptions.password')}
            />
          </div>
        ) : null}
        {state.authMode === 'bearer' ? (
          <div className="http-option-row">
            <UiInput
              value={state.token}
              onChange={(event) => update({ ...state, token: event.target.value })}
              placeholder={t('ui.designer.httpOptions.token')}
            />
          </div>
        ) : null}
        {state.authMode === 'apiKey' ? (
          <div className="http-option-row">
            <UiInput
              value={state.apiKeyName}
              onChange={(event) => update({ ...state, apiKeyName: event.target.value })}
              placeholder={t('ui.designer.httpOptions.apiKeyName')}
            />
            <UiInput
              value={state.apiKeyValue}
              onChange={(event) => update({ ...state, apiKeyValue: event.target.value })}
              placeholder={t('ui.designer.httpOptions.value')}
            />
            <Select
              value={state.apiKeyIn}
              options={[
                { value: 'header', label: t('ui.designer.httpOptions.header') },
                { value: 'query', label: t('ui.designer.httpOptions.query') },
              ]}
              onChange={(next) => update({ ...state, apiKeyIn: next as 'header' | 'query' })}
              style={{ width: 100 }}
            />
          </div>
        ) : null}
        {state.authMode === 'oauth2' ? (
          <>
            <div className="http-option-row">
              <UiInput
                value={state.tokenUrl}
                onChange={(event) => update({ ...state, tokenUrl: event.target.value })}
                placeholder={t('ui.designer.httpOptions.tokenUrl')}
              />
            </div>
            <div className="http-option-row">
              <UiInput
                value={state.clientId}
                onChange={(event) => update({ ...state, clientId: event.target.value })}
                placeholder={t('ui.designer.httpOptions.clientId')}
              />
              <UiInput
                value={state.clientSecret}
                onChange={(event) => update({ ...state, clientSecret: event.target.value })}
                placeholder={t('ui.designer.httpOptions.clientSecret')}
              />
            </div>
            <div className="http-option-row">
              <UiInput
                value={state.scope}
                onChange={(event) => update({ ...state, scope: event.target.value })}
                placeholder={t('ui.designer.httpOptions.scope')}
              />
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
