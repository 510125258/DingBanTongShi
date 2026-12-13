export interface OfficialTemplateSeed {
  id: string;
  version: string;
  name: string;
  summary: string;
  icon: string;
  estimate: string;
  workflow: Record<string, unknown>;
}

/** Cloud-maintained official templates seeded into a fresh store. */
export const OFFICIAL_TEMPLATE_SEEDS: OfficialTemplateSeed[] = [
  {
    id: 'template-finance',
    version: '3',
    name: '财务账单整理',
    summary: '打开银行或支付平台，把流水整理成 Excel 和 CSV，并复制一份备份。',
    icon: '🏦',
    estimate: '约 2 分钟/次',
    workflow: {
      schemaVersion: '0.1',
      workflowId: 'template-finance',
      name: '财务账单整理',
      description: '在顶班同事客户端中编排的任务',
      variables: {
        table_2: {
          type: 'table',
          description: '读取银行流水',
        },
      },
      startNodeId: 'step-1',
      nodes: [
        {
          id: 'step-1',
          type: 'browser.open',
          title: '打开银行流水页面',
          params: {
            url: 'https://bank.example.com/transactions',
            waitFor: '流水',
          },
        },
        {
          id: 'step-2',
          type: 'browser.readTable',
          title: '读取银行流水',
          params: {
            target: '流水明细',
            output: 'table_2',
          },
        },
        {
          id: 'step-3',
          type: 'data.excel.write',
          title: '生成对账 Excel',
          params: {
            path: 'C:\\DingBanTongShi\\财务对账\\银行流水.xlsx',
            sheet: '流水',
            values: '{{table_2}}',
          },
        },
        {
          id: 'step-4',
          type: 'data.csv.write',
          title: '生成对账 CSV',
          params: {
            path: 'C:\\DingBanTongShi\\财务对账\\银行流水.csv',
            values: '{{table_2}}',
            encoding: 'utf-8-sig',
          },
        },
        {
          id: 'step-5',
          type: 'file.copy',
          title: '复制一份备份',
          params: {
            from: 'C:\\DingBanTongShi\\财务对账\\银行流水.xlsx',
            to: 'C:\\DingBanTongShi\\财务对账\\备份\\银行流水.xlsx',
            overwrite: true,
          },
        },
      ],
      edges: [
        {
          from: 'step-1',
          to: 'step-2',
        },
        {
          from: 'step-2',
          to: 'step-3',
        },
        {
          from: 'step-3',
          to: 'step-4',
        },
        {
          from: 'step-4',
          to: 'step-5',
        },
      ],
    },
  },
  {
    id: 'template-ecommerce',
    version: '2',
    name: '电商订单汇总',
    summary: '从订单后台读取订单表，生成 Excel 和兼容旧系统的 GBK CSV。',
    icon: '🛒',
    estimate: '约 1 分钟/次',
    workflow: {
      schemaVersion: '0.1',
      workflowId: 'template-ecommerce',
      name: '电商订单汇总',
      description: '在顶班同事客户端中编排的任务',
      variables: {
        table_2: {
          type: 'table',
          description: '读取订单表',
        },
      },
      startNodeId: 'step-1',
      nodes: [
        {
          id: 'step-1',
          type: 'browser.open',
          title: '打开订单后台',
          params: {
            url: 'https://shop.example.com/orders',
            waitFor: '订单列表',
          },
        },
        {
          id: 'step-2',
          type: 'browser.readTable',
          title: '读取订单表',
          params: {
            target: '订单列表',
            output: 'table_2',
          },
        },
        {
          id: 'step-3',
          type: 'data.excel.write',
          title: '生成订单 Excel',
          params: {
            path: 'C:\\DingBanTongShi\\电商订单\\订单汇总.xlsx',
            sheet: 'Orders',
            values: '{{table_2}}',
          },
        },
        {
          id: 'step-4',
          type: 'data.csv.write',
          title: '生成 GBK CSV',
          params: {
            path: 'C:\\DingBanTongShi\\电商订单\\订单汇总.csv',
            values: '{{table_2}}',
            encoding: 'gbk',
          },
        },
      ],
      edges: [
        {
          from: 'step-1',
          to: 'step-2',
        },
        {
          from: 'step-2',
          to: 'step-3',
        },
        {
          from: 'step-3',
          to: 'step-4',
        },
      ],
    },
  },
  {
    id: 'template-finance-reconcile',
    version: '1',
    name: '银行流水对账',
    summary:
      '读取银行流水和财务台账，按单号关联后输出对账结果和未匹配明细。默认按流水的日期/摘要/金额/单号四列、台账的单号/科目/金额三列编排。',
    icon: '🧾',
    estimate: '约 2 分钟/次',
    workflow: {
      schemaVersion: '0.1',
      workflowId: 'template-finance-reconcile',
      name: '银行流水对账',
      description: '银行流水与财务台账按单号关联，输出对账结果和未匹配流水。',
      variables: {
        bankFile: {
          type: 'string',
          description: '银行流水 Excel 路径',
          input: true,
          value: 'C:\\DingBanTongShi\\财务对账\\银行流水.xlsx',
        },
        ledgerFile: {
          type: 'string',
          description: '财务台账 Excel 路径',
          input: true,
          value: 'C:\\DingBanTongShi\\财务对账\\财务台账.xlsx',
        },
        outputFile: {
          type: 'string',
          description: '对账结果输出路径',
          input: true,
          value: 'C:\\DingBanTongShi\\财务对账\\对账结果.xlsx',
        },
        unmatchedFile: {
          type: 'string',
          description: '未匹配流水输出路径',
          input: true,
          value: 'C:\\DingBanTongShi\\财务对账\\未匹配流水.xlsx',
        },
        bankTable: {
          type: 'table',
          description: '银行流水表',
        },
        ledgerTable: {
          type: 'table',
          description: '财务台账表',
        },
        joined: {
          type: 'table',
          description: '关联后的对账表',
        },
        unmatched: {
          type: 'table',
          description: '未匹配流水',
          input: false,
        },
      },
      startNodeId: 'step-1',
      nodes: [
        {
          id: 'step-1',
          type: 'data.excel.read',
          title: '读取银行流水',
          params: {
            path: '{{bankFile}}',
            sheet: '流水',
            output: 'bankTable',
          },
        },
        {
          id: 'step-2',
          type: 'data.excel.read',
          title: '读取财务台账',
          params: {
            path: '{{ledgerFile}}',
            sheet: '明细',
            output: 'ledgerTable',
          },
        },
        {
          id: 'step-3',
          type: 'data.join',
          title: '按单号关联',
          params: {
            left: '{{bankTable}}',
            right: '{{ledgerTable}}',
            leftKey: 0,
            rightKey: 0,
            joinType: 'left',
            output: 'joined',
          },
        },
        {
          id: 'step-4',
          type: 'data.filter',
          title: '筛出未匹配流水',
          params: {
            table: '{{joined}}',
            columnIndex: 4,
            compare: 'empty',
            output: 'unmatched',
          },
        },
        {
          id: 'step-5',
          type: 'data.excel.write',
          title: '输出对账结果',
          params: {
            path: '{{outputFile}}',
            sheet: '对账',
            values: '{{joined}}',
          },
        },
        {
          id: 'step-6',
          type: 'data.excel.write',
          title: '输出未匹配明细',
          params: {
            path: '{{unmatchedFile}}',
            sheet: '未匹配',
            values: '{{unmatched}}',
          },
        },
      ],
      edges: [
        {
          from: 'step-1',
          to: 'step-2',
        },
        {
          from: 'step-2',
          to: 'step-3',
        },
        {
          from: 'step-3',
          to: 'step-4',
        },
        {
          from: 'step-4',
          to: 'step-5',
        },
        {
          from: 'step-5',
          to: 'step-6',
        },
      ],
    },
  },
  {
    id: 'template-ecommerce-multi-store',
    version: '1',
    name: '多店铺订单汇总',
    summary:
      '读取两个店铺的订单表，合并后按店铺汇总金额并输出 Excel。默认按店铺/订单号/商品/数量/金额五列编排。',
    icon: '🛍️',
    estimate: '约 1 分钟/次',
    workflow: {
      schemaVersion: '0.1',
      workflowId: 'template-ecommerce-multi-store',
      name: '多店铺订单汇总',
      description: '合并两个店铺的订单表，按店铺汇总金额并输出。',
      variables: {
        shopAFile: {
          type: 'string',
          description: '店铺 A 订单 Excel 路径',
          input: true,
          value: 'C:\\DingBanTongShi\\电商订单\\店铺A.xlsx',
        },
        shopBFile: {
          type: 'string',
          description: '店铺 B 订单 Excel 路径',
          input: true,
          value: 'C:\\DingBanTongShi\\电商订单\\店铺B.xlsx',
        },
        outputFile: {
          type: 'string',
          description: '汇总结果输出路径',
          input: true,
          value: 'C:\\DingBanTongShi\\电商订单\\多店铺汇总.xlsx',
        },
        shopA: {
          type: 'table',
          description: '店铺 A 订单',
        },
        shopB: {
          type: 'table',
          description: '店铺 B 订单',
        },
        allOrders: {
          type: 'table',
          description: '合并后的订单',
        },
        summary: {
          type: 'table',
          description: '按店铺汇总',
        },
        sorted: {
          type: 'table',
          description: '按金额降序排序',
        },
      },
      startNodeId: 'step-1',
      nodes: [
        {
          id: 'step-1',
          type: 'data.excel.read',
          title: '读取店铺 A 订单',
          params: {
            path: '{{shopAFile}}',
            sheet: '订单',
            output: 'shopA',
          },
        },
        {
          id: 'step-2',
          type: 'data.excel.read',
          title: '读取店铺 B 订单',
          params: {
            path: '{{shopBFile}}',
            sheet: '订单',
            output: 'shopB',
          },
        },
        {
          id: 'step-3',
          type: 'data.merge',
          title: '合并订单',
          params: {
            table: '{{shopA}}',
            otherTable: '{{shopB}}',
            output: 'allOrders',
          },
        },
        {
          id: 'step-4',
          type: 'data.group',
          title: '按店铺汇总金额',
          params: {
            table: '{{allOrders}}',
            groupColumn: 0,
            valueColumn: 4,
            aggregate: 'sum',
            output: 'summary',
          },
        },
        {
          id: 'step-5',
          type: 'data.sort',
          title: '按金额降序',
          params: {
            table: '{{summary}}',
            columnIndex: 1,
            descending: true,
            output: 'sorted',
          },
        },
        {
          id: 'step-6',
          type: 'data.excel.write',
          title: '输出汇总 Excel',
          params: {
            path: '{{outputFile}}',
            sheet: '汇总',
            values: '{{sorted}}',
          },
        },
      ],
      edges: [
        {
          from: 'step-1',
          to: 'step-2',
        },
        {
          from: 'step-2',
          to: 'step-3',
        },
        {
          from: 'step-3',
          to: 'step-4',
        },
        {
          from: 'step-4',
          to: 'step-5',
        },
        {
          from: 'step-5',
          to: 'step-6',
        },
      ],
    },
  },
  {
    id: 'template-hr-attendance',
    version: '1',
    name: '考勤汇总',
    summary:
      '读取考勤表，按员工汇总加班小时，并单独输出迟到明细。默认按员工/日期/状态/加班小时/备注五列编排。',
    icon: '🗂️',
    estimate: '约 1 分钟/次',
    workflow: {
      schemaVersion: '0.1',
      workflowId: 'template-hr-attendance',
      name: '考勤汇总',
      description: '汇总员工加班小时并输出迟到明细。',
      variables: {
        attendanceFile: {
          type: 'string',
          description: '考勤 Excel 路径',
          input: true,
          value: 'C:\\DingBanTongShi\\HR\\考勤.xlsx',
        },
        outputFile: {
          type: 'string',
          description: '加班汇总输出路径',
          input: true,
          value: 'C:\\DingBanTongShi\\HR\\加班汇总.xlsx',
        },
        lateFile: {
          type: 'string',
          description: '迟到明细输出路径',
          input: true,
          value: 'C:\\DingBanTongShi\\HR\\迟到明细.xlsx',
        },
        attendance: {
          type: 'table',
          description: '考勤表',
        },
        overtime: {
          type: 'table',
          description: '加班汇总',
        },
        late: {
          type: 'table',
          description: '迟到明细',
        },
      },
      startNodeId: 'step-1',
      nodes: [
        {
          id: 'step-1',
          type: 'data.excel.read',
          title: '读取考勤表',
          params: {
            path: '{{attendanceFile}}',
            sheet: '考勤',
            output: 'attendance',
          },
        },
        {
          id: 'step-2',
          type: 'data.group',
          title: '按员工汇总加班',
          params: {
            table: '{{attendance}}',
            groupColumn: 0,
            valueColumn: 3,
            aggregate: 'sum',
            output: 'overtime',
          },
        },
        {
          id: 'step-3',
          type: 'data.excel.write',
          title: '输出加班汇总',
          params: {
            path: '{{outputFile}}',
            sheet: '加班',
            values: '{{overtime}}',
          },
        },
        {
          id: 'step-4',
          type: 'data.filter',
          title: '筛出迟到记录',
          params: {
            table: '{{attendance}}',
            columnIndex: 2,
            compare: 'equals',
            value: '迟到',
            output: 'late',
          },
        },
        {
          id: 'step-5',
          type: 'data.excel.write',
          title: '输出迟到明细',
          params: {
            path: '{{lateFile}}',
            sheet: '迟到',
            values: '{{late}}',
          },
        },
      ],
      edges: [
        {
          from: 'step-1',
          to: 'step-2',
        },
        {
          from: 'step-2',
          to: 'step-3',
        },
        {
          from: 'step-3',
          to: 'step-4',
        },
        {
          from: 'step-4',
          to: 'step-5',
        },
      ],
    },
  },
  {
    id: 'template-it-inspection',
    version: '1',
    name: '系统巡检',
    summary: '调用健康检查接口，把响应写入巡检报告，并通过企业 IM 发送巡检结果。',
    icon: '🖥️',
    estimate: '约 30 秒/次',
    workflow: {
      schemaVersion: '0.1',
      workflowId: 'template-it-inspection',
      name: '系统巡检',
      description: '调用健康检查接口并输出巡检报告，通过企业 IM 通知。',
      variables: {
        healthUrl: {
          type: 'string',
          description: '健康检查接口地址',
          input: true,
          value: 'http://127.0.0.1:8080/health',
        },
        webhook: {
          type: 'string',
          description: '企业 IM 机器人 Webhook',
          input: true,
          value: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=replace-me',
        },
        reportPath: {
          type: 'string',
          description: '巡检报告输出路径',
          input: true,
          value: 'C:\\DingBanTongShi\\IT巡检\\巡检报告.json',
        },
        healthBody: {
          type: 'string',
          description: '健康检查响应',
        },
      },
      startNodeId: 'step-1',
      nodes: [
        {
          id: 'step-1',
          type: 'integration.http',
          title: '调用健康检查',
          params: {
            method: 'GET',
            url: '{{healthUrl}}',
            timeoutMs: 15000,
            failOnError: false,
            output: 'healthBody',
          },
        },
        {
          id: 'step-2',
          type: 'file.writeText',
          title: '写入巡检报告',
          params: {
            path: '{{reportPath}}',
            text: '{{healthBody}}',
            append: false,
            encoding: 'utf-8',
          },
        },
        {
          id: 'step-3',
          type: 'integration.im',
          title: '发送巡检通知',
          params: {
            provider: 'wecom',
            webhook: '{{webhook}}',
            title: '系统巡检',
            message: '系统巡检完成：\\n{{healthBody}}',
          },
        },
      ],
      edges: [
        {
          from: 'step-1',
          to: 'step-2',
        },
        {
          from: 'step-2',
          to: 'step-3',
        },
      ],
    },
  },
];
