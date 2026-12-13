import { describe, expect, it } from 'vitest';

import { evaluateCondition, WorkflowExecutionError } from '../src/index';

const variables = {
  amount: 100,
  flag: true,
  status: '成功',
  name: 'DingBanTongShi',
};

describe('evaluateCondition', () => {
  it('evaluates numeric and boolean comparisons', () => {
    expect(evaluateCondition('{{amount}} > 100', variables)).toBe(false);
    expect(evaluateCondition('{{amount}} >= 100 && {{flag}} == true', variables)).toBe(true);
    expect(evaluateCondition('{{amount}} == 100 || {{flag}} == false', variables)).toBe(true);
  });

  it('supports parentheses and negation', () => {
    expect(evaluateCondition('!({{amount}} > 200) && {{flag}}', variables)).toBe(true);
    expect(evaluateCondition('({{amount}} < 50) || ({{flag}} == true)', variables)).toBe(true);
  });

  it('supports text operators', () => {
    expect(evaluateCondition('{{status}} contains "成功"', variables)).toBe(true);
    expect(evaluateCondition('{{name}} startsWith "DingBan"', variables)).toBe(true);
    expect(evaluateCondition('{{name}} endsWith "TongShi"', variables)).toBe(true);
  });

  it('rejects missing variables', () => {
    expect(() => evaluateCondition('{{missing}} == 1', variables)).toThrow(WorkflowExecutionError);
  });

  it('rejects malformed conditions', () => {
    expect(() => evaluateCondition('{{amount}} >', variables)).toThrow(WorkflowExecutionError);
    expect(() => evaluateCondition('({{amount}} > 1', variables)).toThrow(WorkflowExecutionError);
    expect(() => evaluateCondition('unknownWord', variables)).toThrow(WorkflowExecutionError);
  });
});
