import { describe, expect, it } from 'vitest';

import { generateSigningKeyPair } from '@dingbantongshi/cloud-domain';
import { parseWorkflowJson } from '@dingbantongshi/workflow-schema';

import { CloudStore } from '../src/store';
import { OFFICIAL_TEMPLATE_SEEDS } from '../src/templateSeeds';

describe('official industry templates', () => {
  it('ships a valid workflow for every template', () => {
    for (const template of OFFICIAL_TEMPLATE_SEEDS) {
      const parsed = parseWorkflowJson(JSON.stringify(template.workflow));
      expect(parsed.valid, `${template.name}: ${JSON.stringify(parsed.issues)}`).toBe(true);
      expect(template.workflow.workflowId).toBe(template.id);
    }
  });

  it('covers finance, e-commerce, HR and IT scenarios with unique names', () => {
    const names = OFFICIAL_TEMPLATE_SEEDS.map((template) => template.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(
      expect.arrayContaining(['银行流水对账', '多店铺订单汇总', '考勤汇总', '系统巡检']),
    );
  });

  it('merges new official templates into an existing store once', () => {
    const store = new CloudStore(generateSigningKeyPair());
    const count = store.syncOfficialTemplates();
    expect(count).toBe(OFFICIAL_TEMPLATE_SEEDS.length);
    expect(store.syncOfficialTemplates()).toBe(0);

    const names = store.content
      .filter((record) => record.tenantId === null && record.type === 'template')
      .map((record) => record.name);
    for (const template of OFFICIAL_TEMPLATE_SEEDS) {
      expect(names).toContain(template.name);
    }
  });
});
