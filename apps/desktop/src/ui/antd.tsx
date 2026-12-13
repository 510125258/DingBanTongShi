import { forwardRef } from 'react';
import {
  Button,
  Card,
  Input,
  type ButtonProps,
  type CardProps,
  type GetProps,
  type GetRef,
  type InputProps,
} from 'antd';

type TextAreaProps = GetProps<typeof Input.TextArea>;

const LEGACY_BUTTON_CLASSES = new Set([
  'primary',
  'secondary',
  'danger',
  'small',
  'icon-button',
  'text',
  'dashed',
]);

export const UiButton = forwardRef<
  GetRef<typeof Button>,
  Omit<ButtonProps, 'type'> & { type?: string }
>(function UiButton({ className = '', type: nativeType, ...props }, ref) {
  const htmlType = nativeType === 'submit' || nativeType === 'reset' ? nativeType : 'button';
  const tokens = className.split(/\s+/).filter(Boolean);
  const legacy = new Set(tokens.filter((token) => LEGACY_BUTTON_CLASSES.has(token)));
  const text =
    legacy.has('icon-button') ||
    legacy.has('text') ||
    tokens.includes('palette-fav') ||
    tokens.includes('node-icon') ||
    tokens.includes('nav-item') ||
    tokens.includes('task-tab');
  const primary = legacy.has('primary') || tokens.includes('new-task');
  const dashed = legacy.has('dashed');
  return (
    <Button
      {...props}
      ref={ref}
      htmlType={htmlType}
      type={text ? 'text' : primary ? 'primary' : dashed ? 'dashed' : 'default'}
      danger={legacy.has('danger')}
      size={props.size ?? 'middle'}
      className={tokens.filter((token) => !LEGACY_BUTTON_CLASSES.has(token)).join(' ')}
    />
  );
});

export function UiCard({ className = '', ...props }: CardProps) {
  return (
    <Card
      {...props}
      className={className
        .split(/\s+/)
        .filter((token) => token && token !== 'card')
        .join(' ')}
    />
  );
}

export function UiInput({ className = '', ...props }: InputProps) {
  return <Input {...props} className={className.replace(/\btext-input\b/g, '').trim()} />;
}

export function UiTextArea({ className = '', ...props }: TextAreaProps) {
  return (
    <Input.TextArea
      {...props}
      className={className.replace(/\b(text-input|textarea)\b/g, '').trim()}
    />
  );
}
