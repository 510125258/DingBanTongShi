import { describe, expect, it } from 'vitest';

import {
  buildActionCatalog,
  buildGenerationPrompt,
  validateGeneratedSteps,
} from '../../src/aiGenerate';

const actions = [
  {
    id: 'browser-open',
    nodeType: 'browser.open',
    category: 'browser' as const,
    titleKey: 'businessActions.browser-open.title',
    icon: '🌐',
    summaryKey: 'businessActions.browser-open.summary',
    helpKey: 'businessActions.browser-open.help',
    risk: 'low' as const,
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.browser-open.questions.url.label',
        kind: 'text' as const,
        required: true,
      },
    ],
    buildParams: () => ({}),
    describe: () => '',
  },
  {
    id: 'browser-click',
    nodeType: 'browser.click',
    category: 'browser' as const,
    titleKey: 'businessActions.browser-click.title',
    icon: '🖱️',
    summaryKey: 'businessActions.browser-click.summary',
    helpKey: 'businessActions.browser-click.help',
    risk: 'low' as const,
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-click.questions.target.label',
        kind: 'text' as const,
        required: true,
      },
      {
        key: 'button',
        labelKey: 'businessActions.browser-click.questions.button.label',
        kind: 'select' as const,
        options: [
          {
            value: 'left',
            labelKey: 'businessActions.browser-click.questions.button.options.left.label',
          },
          {
            value: 'right',
            labelKey: 'businessActions.browser-click.questions.button.options.right.label',
          },
        ],
      },
    ],
    buildParams: () => ({}),
    describe: () => '',
  },
];

describe('AI workflow generation', () => {
  it('builds a compact catalog and prompt', () => {
    const catalog = buildActionCatalog(actions);
    expect(catalog[0]?.questions[0]?.key).toBe('url');
    const prompt = buildGenerationPrompt('打开网页并点击登录', catalog);
    expect(prompt.system).toContain('JSON');
    expect(prompt.prompt).toContain('打开网页');
  });

  it('keeps valid steps and warns about unknown actions or options', () => {
    const result = validateGeneratedSteps(
      {
        steps: [
          {
            actionId: 'browser-open',
            title: '打开登录页',
            answers: { url: 'https://example.com' },
          },
          {
            actionId: 'browser-click',
            answers: { target: '登录', button: 'middle' },
          },
          { actionId: 'not-exists', answers: {} },
        ],
        warnings: ['用户没有提供账号'],
      },
      actions,
    );

    expect(result.steps).toHaveLength(2);
    expect(result.steps[0]?.source).toBe('打开登录页');
    expect(result.steps[1]?.answers.button).toBeUndefined();
    expect(result.warnings.join(' ')).toContain('not-exists');
    expect(result.warnings.join(' ')).toContain('button');
    expect(result.warnings).toContain('用户没有提供账号');
  });

  it('warns when required fields are missing', () => {
    const result = validateGeneratedSteps(
      { steps: [{ actionId: 'browser-open', answers: {} }] },
      actions,
    );
    expect(result.warnings.join(' ')).toContain('url');
  });
});
