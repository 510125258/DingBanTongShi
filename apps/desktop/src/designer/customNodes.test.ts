import { afterEach, describe, expect, it } from 'vitest';

import { addStep, createDraft, stepAction, toWorkflow } from './model';
import { customNodeActionId, customNodeActions, installCustomNodes } from './customNodes';

const plugin = {
  id: 'acme.demo',
  name: 'Demo Plugin',
  version: '1.0.0',
  nodes: [
    {
      id: 'greet',
      name: 'Greet',
      description: 'Greet a name',
      actionId: 'greet',
      fields: [
        { key: 'name', label: 'Name', kind: 'text' as const, required: true },
        { key: 'times', label: 'Times', kind: 'number' as const },
      ],
      output: { name: 'greeting' as const, type: 'string' as const },
    },
  ],
};

afterEach(() => installCustomNodes([]));

describe('custom plugin nodes', () => {
  it('registers a plugin node as a designer action', () => {
    installCustomNodes([plugin]);
    const actionId = customNodeActionId('acme.demo', 'greet');
    expect(customNodeActions().map((action) => action.id)).toContain(actionId);

    const draft = addStep(createDraft('custom'), actionId, {
      name: 'Ada',
      times: '2',
    });
    const action = stepAction(draft.steps[0]!);
    expect(action.icon).toBe('🧩');
    expect(action.questions.map((question) => question.key)).toEqual(['name', 'times']);
    expect(action.buildParams(draft.steps[0]!.answers)).toEqual({
      pluginId: 'acme.demo',
      actionId: 'greet',
      input: '{"name":"Ada","times":2}',
    });
  });

  it('compiles a custom node to code.pluginAction with its output', () => {
    installCustomNodes([plugin]);
    const draft = addStep(createDraft('custom workflow'), 'plugin-node:acme.demo:greet', {
      name: 'Ada',
    });

    const workflow = toWorkflow(draft);
    expect(workflow.nodes[0]).toMatchObject({
      type: 'code.pluginAction',
      params: {
        pluginId: 'acme.demo',
        actionId: 'greet',
        input: '{"name":"Ada"}',
        output: 'greeting_1',
      },
    });
    expect(workflow.variables?.greeting_1).toMatchObject({ type: 'string' });
  });
});
