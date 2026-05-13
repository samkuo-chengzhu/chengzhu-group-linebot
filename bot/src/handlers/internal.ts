// 內部管理群訊息：admin 指令路由
// 指令清單見 ARCHITECTURE.md §7-F

import { LineClient, text } from '../line/client';
import type { Env, LineMessageEvent } from '../types';
import type { SourceContext } from './context';

export async function handleInternalGroupMessage(
  event: LineMessageEvent,
  _ctx: Extract<SourceContext, { kind: 'internal_group' }>,
  _env: Env,
  line: LineClient
): Promise<void> {
  if (event.message.type !== 'text') return;
  const body = event.message.text.trim();

  if (!body.startsWith('#')) return; // 非指令 → 靜默

  // TODO: 解析指令並 dispatch 到對應 admin handler
  // const [cmd, ...args] = body.slice(1).split(/\s+/);
  // switch (cmd) {
  //   case '開團':    return adminOpenCampaign(...);
  //   case '列團':    return adminListCampaigns(...);
  //   case '改截止':  return adminChangeDeadline(...);
  //   case '截止':    return adminCloseCampaign(...);
  //   case '出貨單':  return adminExportCsv(...);
  //   case '改單':    return adminEditOrder(...);
  //   case '取消':    return adminCancelOrder(...);
  //   case '查':      return adminQueryCustomer(...);
  // }

  await line.reply(event.replyToken, [
    text(`收到指令「${body}」(v1 stub — admin handler 待實作)`),
  ]);
}
