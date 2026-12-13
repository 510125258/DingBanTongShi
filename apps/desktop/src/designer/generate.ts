import { t } from '../i18n';

export interface GeneratedStep {
  actionId: string;
  answers: Record<string, string>;
  source: string;
  /** Index of the loop step that should contain this step. */
  group?: number;
  /** Index of the try step that should contain this step. */
  tryGroup?: number;
  tryRegion?: 'try' | 'catch';
  /** Index of the if step that owns this branch. */
  branchGroup?: number;
  branchRegion?: 'then' | 'else' | 'switch';
  /** Zero-based switch case index for switch branches. */
  switchCase?: number;
}

export interface GenerationResult {
  steps: GeneratedStep[];
  warnings: string[];
}

const ACTION_PREFIX =
  /^(?:首先|然后|接着|之后|最后|再|请|帮我|帮忙|我要|需要|先|一下|页面上的|页面上)\s*/;

const SENTENCE_SPLIT =
  /[。；;\n]+|(?:，|,)\s*(?=(?:然后|接着|之后|最后|再|请|帮我|点击|单击|点一下|右键|输入|填写|填入|在|往|把|将|打开|访问|进入|等待|等|截图|截屏|保存|写入|导出|读取|确认|发送|调用|请求|接口|API|POST|GET|PUT|DELETE|PATCH|设置|如果|否则|不然|逐行|循环|结束|完成))/;

function clean(value: string): string {
  return value
    .trim()
    .replace(/^[「"'“”‘’《【[(]+/, '')
    .replace(/[」"'“”‘’》】\])]+$/, '')
    .trim();
}

function cleanTarget(value: string): string {
  return clean(value)
    .replace(/^(?:页面上的|页面上|网页上的|网页上)/, '')
    .replace(/(?:这个|那个)?(?:按钮|链接|输入框|文本框|下拉框)$/, '')
    .trim();
}

function firstPath(text: string, extensions: string): string | undefined {
  const match = new RegExp(
    `([A-Za-z]:\\\\[^，。；;\\n]*?\\.(?:${extensions})|\\/[^，。；;\\n]*?\\.(?:${extensions}))`,
    'i',
  ).exec(text);
  return match?.[1] ? clean(match[1]) : undefined;
}

function firstUrl(text: string): string | undefined {
  return /https?:\/\/[^\s，。；;]+/i.exec(text)?.[0];
}

function httpMethod(text: string): string {
  const explicit = /\b(GET|POST|PUT|PATCH|DELETE)\b/i.exec(text)?.[1];
  if (explicit) {
    return explicit.toUpperCase();
  }
  return /(提交|发送|创建|新增|更新|修改)/.test(text) ? 'POST' : 'GET';
}

function parseSentence(
  raw: string,
  index: number,
): { step: GeneratedStep; warning?: undefined } | { step?: undefined; warning: string } {
  const sentence = clean(raw.replace(ACTION_PREFIX, ''));
  if (!sentence) {
    return { warning: '' };
  }
  const url = firstUrl(sentence);
  const xlsxPath = firstPath(sentence, 'xlsx|xls');
  const csvPath = firstPath(sentence, 'csv');
  const imagePath = firstPath(sentence, 'png|jpg|jpeg');

  if (url && /(请求|调用|接口|API|POST|GET|PUT|DELETE|PATCH)/i.test(sentence)) {
    return {
      step: {
        actionId: 'integration-http',
        answers: { request: `${httpMethod(sentence)} ${url}` },
        source: sentence,
      },
    };
  }

  if (xlsxPath) {
    if (/(保存|写入|导出|另存)/.test(sentence)) {
      return {
        step: {
          actionId: 'excel-write',
          answers: { path: xlsxPath, sheet: 'Sheet1' },
          source: sentence,
        },
      };
    }
    return {
      step: {
        actionId: 'excel-read',
        answers: { path: xlsxPath },
        source: sentence,
      },
    };
  }

  if (csvPath) {
    if (/(保存|写入|导出|追加)/.test(sentence)) {
      return {
        step: {
          actionId: 'csv-write',
          answers: { path: csvPath },
          source: sentence,
        },
      };
    }
    return {
      step: {
        actionId: 'csv-read',
        answers: { path: csvPath },
        source: sentence,
      },
    };
  }

  if (url) {
    return {
      step: {
        actionId: 'browser-open',
        answers: { url },
        source: sentence,
      },
    };
  }

  const waitDuration = /(?:等待|等|暂停)\s*(\d+(?:\.\d+)?)\s*(毫秒|秒钟|秒|分钟)/.exec(sentence);
  if (waitDuration) {
    const amount = Number(waitDuration[1]);
    const unit = waitDuration[2];
    const seconds = unit === '毫秒' ? amount / 1000 : unit === '分钟' ? amount * 60 : amount;
    return {
      step: {
        actionId: 'logic-wait',
        answers: {
          seconds: String(Number.isInteger(seconds) ? seconds : Number(seconds.toFixed(3))),
        },
        source: sentence,
      },
    };
  }

  const waitText = /(?:等待|等)[「"'“]?(.+?)[」"'”]?(?:出现|加载|显示)/.exec(sentence);
  if (waitText) {
    return {
      step: {
        actionId: 'browser-wait',
        answers: { target: cleanTarget(waitText[1]!), timeoutMs: '15' },
        source: sentence,
      },
    };
  }

  const screenshot = /(?:网页)?(?:截图|截屏)/.test(sentence);
  if (screenshot) {
    return {
      step: {
        actionId: 'browser-screenshot',
        answers: {
          path: imagePath ?? `C:\\DingBanTongShi\\截图\\页面截图-${Date.now()}-${index}.png`,
          scope: /可视区域|当前屏幕/.test(sentence) ? 'viewport' : 'full',
        },
        source: sentence,
      },
    };
  }

  const click =
    /(?:点击|单击|点一下)(.+?)(?:这个|那个)?(?:按钮|链接)?$/.exec(sentence) ??
    /(?:点击|单击|点一下)\s*[「"'“]?(.+?)[」"'”]?$/.exec(sentence);
  if (click) {
    const target = cleanTarget(click[1]!);
    if (target) {
      return {
        step: {
          actionId: 'browser-click',
          answers: { target, button: 'left' },
          source: sentence,
        },
      };
    }
  }

  const typeInto =
    /(?:在|往)[「"'“]?(.+?)[」"'”]?(?:中|里|内)?(?:输入|填写|填入)[「"'“]?(.+?)[」"'”]?$/.exec(
      sentence,
    );
  if (typeInto) {
    const target = cleanTarget(typeInto[1]!);
    const value = clean(typeInto[2]!);
    if (target && value) {
      return {
        step: {
          actionId: 'browser-type',
          answers: { target, value },
          source: sentence,
        },
      };
    }
  }

  const typeValue =
    /(?:把|将)[「"'“]?(.+?)[」"'”]?(?:输入|填写|填入)(?:到|在)[「"'“]?(.+?)[」"'”]?$/.exec(
      sentence,
    );
  if (typeValue) {
    const value = clean(typeValue[1]!);
    const target = cleanTarget(typeValue[2]!);
    if (target && value) {
      return {
        step: {
          actionId: 'browser-type',
          answers: { target, value },
          source: sentence,
        },
      };
    }
  }

  if (/(人工确认|人工审核|确认|审核|审批)/.test(sentence)) {
    return {
      step: {
        actionId: 'human-confirm',
        answers: { prompt: sentence, timeoutSeconds: '300' },
        source: sentence,
      },
    };
  }

  const setVariable =
    /(?:设置|把)变量\s*[「"'“]?(.+?)[」"'”]?\s*(?:为|设为|等于|设置为)\s*[「"'“]?(.+?)[」"'”]?$/.exec(
      sentence,
    );
  if (setVariable) {
    const name = clean(setVariable[1]!);
    const value = clean(setVariable[2]!);
    if (name && value) {
      return {
        step: {
          actionId: 'logic-set-variable',
          answers: { name, value },
          source: sentence,
        },
      };
    }
  }

  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(sentence)?.[0];
  if (email && /(邮件|邮箱|发送给)/.test(sentence)) {
    const subject =
      /主题[:：]\s*([^，,。；;]+)/.exec(sentence)?.[1] ??
      t('ui.designer.generateTs.dingbantongshiNotification');
    return {
      step: {
        actionId: 'integration-email',
        answers: {
          to: email,
          content: `${subject}|${sentence}`,
        },
        source: sentence,
      },
    };
  }

  const condition = /如果(.+?)(?:就|则|，|,)/.exec(sentence);
  if (condition) {
    return {
      step: {
        actionId: 'logic-if',
        answers: { condition: clean(condition[1]!) },
        source: sentence,
      },
    };
  }

  const loopTable = /\{\{[^{}]+\}\}/.exec(sentence)?.[0];
  if (/(逐行|逐条|每一行|遍历|循环)/.test(sentence)) {
    if (loopTable) {
      return {
        step: {
          actionId: 'logic-for-each',
          answers: { items: loopTable, itemVariable: 'row' },
          source: sentence,
        },
      };
    }
    return { warning: t('ui.designer.generateTs.missingLoopTableVariable', { sentence }) };
  }

  return { warning: t('ui.designer.generateTs.cannotRecognizeSentence', { sentence }) };
}

export function generateSteps(text: string): GenerationResult {
  const steps: GeneratedStep[] = [];
  const warnings: string[] = [];
  const sentences = text
    .split(/(?:然后|接着|之后|最后)(?=\S)/)
    .flatMap((part) => part.split(SENTENCE_SPLIT))
    .map((part) => part.trim())
    .filter(Boolean);

  const loopStack: number[] = [];
  let tryState: { index: number; region: 'try' | 'catch' } | undefined;
  let lastIf: number | undefined;

  const pushStep = (
    step: GeneratedStep,
    extra: Pick<
      GeneratedStep,
      'tryGroup' | 'tryRegion' | 'branchGroup' | 'branchRegion' | 'switchCase'
    > = {},
  ): void => {
    const next: GeneratedStep = { ...step, ...extra };
    const parent = loopStack[loopStack.length - 1];
    if (parent !== undefined) {
      next.group = parent;
    }
    if (tryState && !extra.tryGroup && next.actionId !== 'logic-try') {
      next.tryGroup = tryState.index;
      next.tryRegion = tryState.region;
    }
    steps.push(next);
    if (next.actionId === 'logic-for-each') {
      loopStack.push(steps.length - 1);
    }
  };

  for (const [index, sentence] of sentences.entries()) {
    if (/^(结束循环|循环结束|结束遍历|完成循环)/.test(sentence)) {
      loopStack.pop();
      continue;
    }
    if (/^(结束尝试|尝试结束|结束异常处理)/.test(sentence)) {
      tryState = undefined;
      continue;
    }
    const failure = /^(?:如果失败|失败时|出错时|异常时)[，,]?\s*(?:就|则)?\s*(.*)$/.exec(sentence);
    if (failure && tryState) {
      tryState = { index: tryState.index, region: 'catch' };
      const action = failure[1]?.trim();
      if (action) {
        const parsed = parseSentence(action, index);
        if (parsed.step) {
          pushStep(parsed.step, {
            tryGroup: tryState.index,
            tryRegion: 'catch',
          });
        } else if (parsed.warning) {
          warnings.push(parsed.warning);
        }
      }
      continue;
    }
    const attempt = /^(?:开始尝试|尝试)[，,]?\s*(.*)$/.exec(sentence);
    if (attempt) {
      const tryIndex = steps.length;
      pushStep({
        actionId: 'logic-try',
        answers: {},
        source: sentence,
      });
      tryState = { index: tryIndex, region: 'try' };
      const action = attempt[1]?.trim();
      if (action && !/^(以下|下面|执行)/.test(action)) {
        const parsed = parseSentence(action, index);
        if (parsed.step) {
          pushStep(parsed.step, {
            tryGroup: tryIndex,
            tryRegion: 'try',
          });
        } else if (parsed.warning) {
          warnings.push(parsed.warning);
        }
      }
      continue;
    }
    const switchSentence = /^根据(.+?)[：:]\s*(.+)$/.exec(sentence);
    if (switchSentence) {
      const cases: string[] = [];
      const branches: Array<{ index: number; action: string }> = [];
      for (const part of switchSentence[2]!.split(/[，,]/).map((item) => item.trim())) {
        const matched = /^(.+?)(?:执行|则|就)(.+)$/.exec(part);
        if (!matched) continue;
        cases.push(clean(matched[1]!));
        branches.push({ index: cases.length - 1, action: matched[2]!.trim() });
      }
      if (cases.length === 0) {
        warnings.push(t('ui.designer.generateTs.cannotRecognizeSentence', { sentence }));
        continue;
      }
      const switchIndex = steps.length;
      pushStep({
        actionId: 'logic-switch',
        answers: { expression: clean(switchSentence[1]!), cases: cases.join(',') },
        source: sentence,
      });
      for (const branch of branches) {
        const parsed = parseSentence(branch.action, index);
        if (parsed.step) {
          pushStep(parsed.step, {
            branchGroup: switchIndex,
            branchRegion: 'switch',
            switchCase: branch.index,
          });
        } else if (parsed.warning) {
          warnings.push(parsed.warning);
        }
      }
      continue;
    }
    const otherwise = /^(?:否则|不然)[，,]?\s*(.+)$/.exec(sentence);
    if (otherwise && lastIf !== undefined) {
      const parsed = parseSentence(otherwise[1]!, index);
      if (parsed.step) {
        pushStep(parsed.step, {
          branchGroup: lastIf,
          branchRegion: 'else',
        });
      } else if (parsed.warning) {
        warnings.push(parsed.warning);
      }
      continue;
    }
    const ifThen = /^如果(.+?)(?:就|则)[，,]?\s*(.+)$/.exec(sentence);
    if (ifThen) {
      const ifIndex = steps.length;
      pushStep({
        actionId: 'logic-if',
        answers: { condition: clean(ifThen[1]!) },
        source: sentence,
      });
      lastIf = ifIndex;
      const parsed = parseSentence(ifThen[2]!, index);
      if (parsed.step) {
        pushStep(parsed.step, {
          branchGroup: ifIndex,
          branchRegion: 'then',
        });
      } else if (parsed.warning) {
        warnings.push(parsed.warning);
      }
      continue;
    }
    const parsed = parseSentence(sentence, index);
    if (parsed.step) {
      pushStep(parsed.step);
      if (parsed.step.actionId === 'logic-if') {
        lastIf = steps.length - 1;
      }
    } else if (parsed.warning) {
      warnings.push(parsed.warning);
    }
  }

  if (sentences.length === 0) {
    warnings.push(t('ui.designer.generateTs.writeADescriptionFirst'));
  }

  return { steps, warnings };
}
