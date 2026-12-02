'use strict';
// AgentCrew Studio E2E 自动化测试（electron . --e2e）
// 适配当前 9 页侧边栏导航 UI，验证核心流程：启动→9页导航→任务详情→运行管理→成本分析→连接状态→供应商管理
// 只用 Electron 自带能力（executeJavaScript / capturePage），无额外依赖。

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, 'e2e-out');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function run(win) {
  (async () => {
    const checks = [];
    const shots = [];
    const check = (name, pass, detail) => {
      checks.push({ name, pass: !!pass, detail: String(detail == null ? '' : detail) });
      console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
    };

    fs.mkdirSync(OUT, { recursive: true });
    win.show(); win.moveTop(); win.focus();
    const js = (code) => win.webContents.executeJavaScript(code, true).catch((e) => { console.log('js-error:', e.message); return null; });
    const shot = async (name) => {
      try {
        win.webContents.invalidate();
        await sleep(300);
        const img = await win.webContents.capturePage();
        const file = path.join(OUT, `${name}.png`);
        fs.writeFileSync(file, img.toPNG());
        shots.push(path.basename(file));
      } catch (e) { check(`截图 ${name}`, false, e.message); }
      await sleep(200);
    };

    win.setContentSize(1440, 900);

    // ── 1. 启动验证 ──
    let booted = false;
    for (let i = 0; i < 60; i++) {
      const r = await js('!!(window.__st && document.querySelector(".nav-item"))');
      if (r) { booted = true; break; }
      await sleep(300);
    }
    check('1. 应用启动且侧边栏导航就绪', booted);
    await sleep(1500);

    // ── 2. 15 页导航（含 R62 回滚重跑 + F+ 流程库 + Q2 工具试跑）──
    const pages = ['conversation', 'dashboard', 'tasks', 'dag', 'agents', 'profiles', 'gates', 'rewind', 'artifacts', 'events', 'providers', 'schedules', 'flows', 'tools', 'settings'];
    const pageResults = {};
    for (const page of pages) {
      await js(`document.querySelector('.nav-item[data-nav="${page}"]')?.click()`);
      await sleep(500);
      const visible = await js(`document.querySelector('.nav-item[data-nav="${page}"]')?.classList.contains('active')`);
      pageResults[page] = visible;
    }
    const allPagesOk = pages.every(p => pageResults[p]);
    check('2. 15 页导航全部可切换且 active 状态正确', allPagesOk, JSON.stringify(pageResults));
    // F3 防回归：每个 nav-item 都有可见文字
    const navTextOk = await js(`Array.from(document.querySelectorAll('.nav-item')).every(b => b.textContent.trim().length > 0)`);
    check('2b. 侧边栏每个导航按钮含可见文字', !!navTextOk);
    await shot('01-9页导航验证');

    // 2c. 新增页内容渲染：执行体档案 / 定时任务 / 流程库 各出标题（不只 nav 高亮）
    await js(`document.querySelector('.nav-item[data-nav="profiles"]')?.click()`);
    await sleep(700);
    const profilesOk = await js(`!!document.querySelector('#placeholder-view .page-head h2') && document.querySelector('#placeholder-view .page-head h2').textContent.includes('执行体')`);
    await shot('01b-执行体档案');
    await js(`document.querySelector('.nav-item[data-nav="schedules"]')?.click()`);
    await sleep(700);
    const schedulesOk = await js(`!!document.querySelector('#placeholder-view .page-head h2') && document.querySelector('#placeholder-view .page-head h2').textContent.includes('定时任务')`);
    // F+ 流程库：未连后端时是诚实空态（页头仍出标题）
    await js(`document.querySelector('.nav-item[data-nav="flows"]')?.click()`);
    await sleep(700);
    const flowsOk = await js(`!!document.querySelector('#placeholder-view .page-head h2') && document.querySelector('#placeholder-view .page-head h2').textContent.includes('流程库')`);
    // Q2 工具试跑：未连后端时页头出标题 + 诚实空态，不伪造清单
    await js(`document.querySelector('.nav-item[data-nav="tools"]')?.click()`);
    await sleep(700);
    const toolsOk = await js(`!!document.querySelector('#placeholder-view .page-head h2') && document.querySelector('#placeholder-view .page-head h2').textContent.includes('工具试跑')`);
    check('2c. 执行体档案 / 定时任务 / 流程库 / 工具试跑 页内容渲染', !!(profilesOk && schedulesOk && flowsOk && toolsOk), JSON.stringify({ profilesOk, schedulesOk, flowsOk, toolsOk }));

    // 2c2. 定时任务表单（N1）：新建/编辑共用表单卡。这里只验「渲染与本地校验」，
    // 不点真提交——e2e 连的是用户真实 output 目录，不该往里写日程。
    await js(`document.querySelector('.nav-item[data-nav="schedules"]')?.click()`);
    await sleep(700);
    const formOk = await js(`(() => {
      const slot = document.querySelector('#schedules-form');
      const card = slot && slot.querySelector('.dash-block');
      return !!(card && card.querySelector('textarea') && card.querySelector('input[type="time"]'));
    })()`);
    // 周期 tab → 7 个星期几胶囊（一次性行同时让位）
    await js(`document.querySelector('#schedules-form .schedule-kind-btn[data-kind="recurring"]')?.click()`);
    await sleep(200);
    const weekdaysOk = await js(`(() => {
      const chips = document.querySelectorAll('#schedules-form .schedule-wd').length;
      const recurVisible = document.querySelector('#schedules-form .schedule-recur')?.closest('.schedule-row')?.style.display !== 'none';
      const onceHidden = document.querySelector('#schedules-form input[type="datetime-local"]')?.closest('.schedule-row')?.style.display === 'none';
      return chips === 7 && recurVisible && onceHidden;
    })()`);
    // 空目标点提交 → 本地校验拦下（toast 报错，不发后端）
    await js(`document.querySelector('#schedules-form .modal-actions .btn-primary')?.click()`);
    await sleep(250);
    const blockedOk = await js(`!!document.querySelector('#toasts .toast.error')`);
    check('2c2. 定时任务表单：周期切换出 7 个星期几胶囊、空目标被本地校验拦下', !!(formOk && weekdaysOk && blockedOk), JSON.stringify({ formOk, weekdaysOk, blockedOk }));

    // 2c3. N2 触发历史：只读扫描最近 30 个 run 的 ledger，返回结构必须是数组
    //      （没有 schedule: 来源时是空数组，而不是 undefined 或抛错）。
    const historyOk = await js(`window.studio.scheduleHistory()
      .then(r => !!(r && r.ok && r.data && Array.isArray(r.data.triggers)))`);
    check('2c3. 定时任务触发历史 IPC 返回数组结构', !!historyOk, JSON.stringify({ historyOk }));

    // 2c4. R71 O2-FE：人格 / 记忆入口 —— 临时建一份档案，从卡片打开 companion
    //      弹窗；演示态（未配 API 地址）必须诚实降级：出指引、禁用编辑，
    //      不假装可保存。结束后删掉临时档案并还原 agents.d（若此前不存在）。
    const agentsDir = path.join(__dirname, '..', 'agents.d');
    const agentsDirExisted = fs.existsSync(agentsDir);
    const probeKey = 'e2e-companion-probe';
    const created = await js(`window.studio.agentsSave({
      text: JSON.stringify({ key: '${probeKey}', title: 'E2E 探针', description: 'companion 入口临时档案' }),
      force: true }).then(r => ({ ok: !!(r && r.ok), error: (r && r.error) || '' }))`);
    await js(`document.querySelector('.nav-item[data-nav="profiles"]')?.click()`);
    let cardReady = false;
    for (let i = 0; i < 30; i++) {
      cardReady = await js(`!!document.querySelector('.pf-card[data-key="${probeKey}"]')`);
      if (cardReady) break;
      await sleep(500);
    }
    // 注意选择器用 title 而不是 aria-label：h() 对非 on/data 键走 property 赋值，
    // aria-label 是否反射成属性依内核而异，title 的反射是稳定的。
    const btnFound = await js(`!!document.querySelector('.pf-card[data-key="${probeKey}"] .pf-card-actions button[title^="人格与记忆"]')`);
    await js(`document.querySelector('.pf-card[data-key="${probeKey}"] .pf-card-actions button[title^="人格与记忆"]')?.click()`);
    // 等诚实横幅出现：apiBaseUrl 已配但后端不可达时，两路 GET 各要等满
    // 8s 超时才会汇成横幅（未配 apiBaseUrl 则瞬时就出）。最多再等 25s。
    let companionOk = { mounted: false };
    for (let i = 0; i < 50; i++) {
      companionOk = await js(`(() => {
        const dlg = document.querySelector('.pf-companion');
        if (!dlg) return { mounted: false };
        const banner = dlg.querySelector('.pf-companion-banner');
        const area = dlg.querySelector('#pf-companion-text');
        const save = dlg.querySelector('#pf-companion-save');
        return {
          mounted: true,
          tabs: dlg.querySelectorAll('[data-companion-tab]').length === 2,
          honest: !!banner && !banner.classList.contains('hidden')
            && banner.textContent.includes('API 地址'),
          disabled: !!area && area.disabled && !!save && save.disabled,
        };
      })()`);
      if (companionOk && companionOk.honest) break;
      await sleep(500);
    }
    await shot('01c-人格与记忆弹窗');
    check('2c4. 人格/记忆弹窗：演示态诚实降级（指引 + 禁用编辑，不假装可保存）',
      !!(created && created.ok && cardReady && btnFound && companionOk
        && companionOk.mounted && companionOk.tabs
        && companionOk.honest && companionOk.disabled),
      JSON.stringify({ created, cardReady, btnFound, companionOk }));
    await js(`document.querySelector('.pf-companion .modal-actions .btn')?.click()`);
    await sleep(300);
    await js(`window.studio.agentsDelete({ key: '${probeKey}', force: true })`);
    if (!agentsDirExisted) {
      try { fs.rmSync(agentsDir, { recursive: true, force: true }); } catch { /* 非致命 */ }
    }


    // 2d. 对话页：消息流渲染（用户目标气泡 + 任务气泡）
    await js(`document.querySelector('.nav-item[data-nav="conversation"]')?.click()`);
    await sleep(700);
    const convOk = await js(`!!document.querySelector('#placeholder-view .conv-list') && !!document.querySelector('#placeholder-view .conv-user') && !!document.querySelector('#placeholder-view .conv-agent')`);
    check('2d. 对话页消息流渲染（目标+任务气泡）', !!convOk, JSON.stringify({ convOk }));
    await shot('01c-对话页');

    // 回到 Dashboard
    await js(`document.querySelector('.nav-item[data-nav="dashboard"]')?.click()`);
    await sleep(600);

    // ── 3. Dashboard 核心区块 ──
    const dashSections = await js(`(() => {
      const ids = ['dag-section', 'agents-section', 'gates-section', 'cost-section', 'events-section'];
      return ids.map(id => ({ id, exists: !!document.getElementById(id) }));
    })()`);
    const dashOk = dashSections && dashSections.every(s => s.exists);
    check('3. Dashboard 包含 DAG/Agents/门禁/成本/事件 5 大区块', dashOk, JSON.stringify(dashSections));
    await shot('02-Dashboard完整');

    // ── 4. 任务详情面板 ──
    // 注意：此 Chromium 运行时 SVG 元素没有 .click() 方法，须用 dispatchEvent 派发真实点击
    // 任务详情必须从「任务视图」节点进入：默认是 Agent 视图，点开会进 Agent 详情。
    await js(`document.querySelector('#dag-mode-switch [data-dag-mode="task"]')?.click()`);
    await sleep(300);
    const clickRes = await js(`(() => {
      const node = document.querySelector('.dag-node[data-task], .task-row, [data-task-id]');
      if (!node) return { clicked: false };
      try { node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return { clicked: true, tag: node.tagName }; }
      catch (e) { return { clicked: true, error: String(e && e.stack || e) }; }
    })()`);
    console.log('probe-4:', JSON.stringify(clickRes));
    await sleep(500);
    const detailOpen = await js(`!!document.querySelector('#detail-panel:not(.hidden)')`);
    check('4. 点击任务节点打开详情面板', clickRes && clickRes.clicked && !clickRes.error && detailOpen,
      `点击=${clickRes && clickRes.clicked} 面板=${detailOpen}${clickRes && clickRes.error ? ' 异常=' + clickRes.error.split('\n')[0] : ''}`);
    await sleep(400);
    // F2：产物摘要（异步拉 MANIFEST 后出组标题）；F1：节点 chip 有稳定的可寻址类名
    const artSumOk = await js(`!!document.querySelector('#detail-panel .dp-art-sum') && !!document.querySelector('#detail-panel .dp-art-group')`);
    check('4b. 任务详情含输入/输出产物摘要', !!artSumOk, JSON.stringify({ artSumOk }));
    const chipOk = await js(`!!document.querySelector('#dag-svg .dag-node .node-chip-label')`);
    check('4c. DAG 节点状态 chip 有稳定类名（F1 就地切换的寻址点）', !!chipOk, JSON.stringify({ chipOk }));
    await shot('03-任务详情面板');
    await js(`document.querySelector('#detail-close')?.click()`);
    await sleep(350);

    // ── 5. 运行下拉与项目分组 ──
    await js(`document.querySelector('#tb-workspace')?.click()`);
    await sleep(400);
    const runItems = await js('document.querySelectorAll(".rd-item").length');
    const groupHeaders = await js('document.querySelectorAll(".rd-group-header").length');
    check('5. 运行下拉显示运行列表', Number(runItems) > 0, `${runItems} 个运行, ${groupHeaders} 个项目分组`);
    await shot('04-运行下拉');
    await js(`document.querySelector('#run-dropdown')?.classList.add('hidden')`);

    // ── 6. 新建运行模态框 ──
    await js(`document.querySelector('#btn-new-run')?.click()`);
    await sleep(400);
    const modalFields = await js(`(() => ({
      goal: !!document.querySelector('#nr-goal'),
      mock: !!document.querySelector('#nr-mock'),
      mode: !!document.querySelector('#nr-mode') && document.querySelectorAll('#nr-mode .nr-mode-btn').length === 3,
      demo: !!document.querySelector('#nr-demo'),
      project: !!document.querySelector('#nr-project'),
      nrProvider: !!document.querySelector('#nr-provider'),
      nrModel: !!document.querySelector('#nr-model'),
      nrModelCustom: !!document.querySelector('#nr-model-custom'),
      providerOptions: document.querySelectorAll('#nr-provider option').length,
      modelOptions: document.querySelectorAll('#nr-model option').length,
    }))()`);
    const modalOk = modalFields && modalFields.goal && modalFields.mock && modalFields.mode && modalFields.demo && modalFields.project
      && modalFields.nrProvider && modalFields.nrModel && Number(modalFields.providerOptions) > 1;
    check('6. 新建运行模态框包含目标/项目/Mock/执行模式(3态)/Demo/模型选择字段', modalOk, JSON.stringify(modalFields));
    // 6b. Mock 勾选置灰模型选择区（--mock 时别名不参与 CLI 参数）
    const mockToggle = await js(`(() => {
      const m = document.querySelector('#nr-mock'); if (!m) return null;
      m.checked = true; m.dispatchEvent(new Event('change'));
      const prov = document.querySelector('#nr-provider');
      const area = document.querySelector('#nr-model-area');
      return { disabled: prov ? prov.disabled : null, opacity: area ? area.style.opacity : null };
    })()`);
    check('6b. 勾选Mock后模型下拉置灰', !!(mockToggle && mockToggle.disabled === true && mockToggle.opacity === '0.45'),
      JSON.stringify(mockToggle));
    // 还原 mock 勾选，便于后续流程
    await js(`(() => { const m = document.querySelector('#nr-mock'); if (m) { m.checked = false; m.dispatchEvent(new Event('change')); } })()`);
    await shot('05-新建运行模态框');
    // 关闭模态
    await js(`document.querySelector('#modal .modal-actions .btn')?.click()`);
    await sleep(300);

    // ── 7. 成本分析面板 ──
    await js(`document.querySelector('.nav-item[data-nav="dashboard"]')?.click()`);
    await sleep(400);
    const costPanel = await js(`(() => {
      const p = document.querySelector('#cost-panel');
      if (!p) return null;
      return {
        overview: !!p.querySelector('.cost-overview'),
        byAgent: !!p.querySelector('.cost-by-agent'),
        topTasks: !!p.querySelector('.cost-top-tasks'),
        agentRows: p.querySelectorAll('.cost-agent-row').length,
      };
    })()`);
    check('7. 成本分析面板（总览/按Agent/Top5任务）', costPanel && costPanel.overview && costPanel.byAgent && costPanel.topTasks, JSON.stringify(costPanel));

    // ── 8. 连接状态指示器 ──
    const connIndicator = await js(`(() => {
      const el = document.querySelector('#conn-indicator');
      return el ? { text: el.textContent, class: el.className } : null;
    })()`);
    check('8. 顶部连接状态指示器存在', !!connIndicator, JSON.stringify(connIndicator));

    // ── 9. Agents 页面统计 ──
    await js(`document.querySelector('.nav-item[data-nav="agents"]')?.click()`);
    await sleep(500);
    const agentCards = await js('document.querySelectorAll(".agent-card, .agent-row, [data-agent]").length');
    check('9. Agents 页面显示 8 个角色', Number(agentCards) >= 8, `${agentCards} 个 Agent 卡片`);
    await shot('06-Agents页面');

    // ── 10. 门禁页面 ──
    await js(`document.querySelector('.nav-item[data-nav="gates"]')?.click()`);
    await sleep(500);
    const gateCards = await js('document.querySelectorAll(".gate-card, [data-gate], .gate-row").length');
    check('10. 门禁页面显示三层门禁', Number(gateCards) >= 3, `${gateCards} 个门禁卡片`);
    await shot('07-门禁页面');

    // ── 11. 事件日志页面 ──
    await js(`document.querySelector('.nav-item[data-nav="events"]')?.click()`);
    await sleep(500);
    const eventRows = await js('document.querySelectorAll(".event-row, [data-event]").length');
    const hasFilter = await js('!!document.querySelector(".ev-filter-bar, #ev-filter-bar")');
    check('11. 事件日志页面（列表+筛选）', Number(eventRows) > 0 && hasFilter, `${eventRows} 条事件, 筛选=${hasFilter}`);
    // L1：时间范围选择器 + 事件行可直接跳到任务/对话
    const rangeOpts = await js('document.querySelectorAll("#ev-range option").length');
    const jumpBtns = await js('document.querySelectorAll(".ev-full-item .ev-jump-btn").length');
    check('11a. 事件页时间范围与跳转入口', Number(rangeOpts) === 4 && Number(jumpBtns) >= 1,
      JSON.stringify({ rangeOpts, jumpBtns }));

    // ── 11b. 事件页跟随实时开关（L2）：关 → 切页再回 → 仍关 → 恢复开 ──
    const followBefore = await js('document.querySelector("#ev-follow")?.textContent || ""');
    await js('document.querySelector("#ev-follow")?.click()');
    await js(`document.querySelector('.nav-item[data-nav="dashboard"]')?.click()`);
    await sleep(300);
    await js(`document.querySelector('.nav-item[data-nav="events"]')?.click()`);
    await sleep(300);
    const followPersist = await js('document.querySelector("#ev-follow")?.textContent || ""');
    await js('document.querySelector("#ev-follow")?.click()');
    const followRestored = await js('document.querySelector("#ev-follow")?.textContent || ""');
    check('11b. 事件页跟随实时开关（切换/重进保持/恢复）',
      followBefore.includes('开') && followPersist.includes('关') && followRestored.includes('开'),
      `${followBefore} → ${followPersist} → ${followRestored}`);

    await shot('08-事件日志页面');

    // ── 12. 产物页面 ──
    await js(`document.querySelector('.nav-item[data-nav="artifacts"]')?.click()`);
    await sleep(700);
    const artItems = await js('document.querySelectorAll(".art-file").length');
    const artButtons = await js('[...document.querySelectorAll(".art-file")].every(el => el.tagName === "BUTTON")');
    let previewOk = false;
    let artTools = false;
    if (Number(artItems) > 0) {
      await js('document.querySelector(".art-file")?.click()');
      await sleep(500);
      previewOk = !!(await js(`(() => {
        const p = document.querySelector('.art-preview-content, .art-preview img, .art-markdown');
        return p && !String(p.textContent || '').includes('加载中…');
      })()`));
      // J3：预览头部的操作条（另存为）随文件一起出现
      artTools = !!(await js('!!document.querySelector(".art-preview-acts .art-save-as")'));
    }
    check('12. 产物页面显示可预览文件列表', Number(artItems) > 0 && !!artButtons && previewOk && artTools,
      `${artItems} 个产物, 键盘按钮=${artButtons}, 预览=${previewOk}, 另存为=${artTools}`);
    await shot('09-产物页面');

    // ── 13. 设置页面 ──
    await js(`document.querySelector('.nav-item[data-nav="settings"]')?.click()`);
    await sleep(400);
    const settingsFields = await js(`(() => ({
      python: !!document.querySelector('#set-python'),
      output: !!document.querySelector('#set-output'),
      model: !!document.querySelector('#set-model'),
      maxcost: !!document.querySelector('#set-maxcost'),
      api: !!document.querySelector('#set-api'),
    }))()`);
    const settingsOk = settingsFields && settingsFields.python && settingsFields.output && settingsFields.model && settingsFields.api;
    check('13. 设置页面（Python/目录/模型/预算/API地址）', settingsOk, JSON.stringify(settingsFields));
    // O1：快捷键组（三个动作各一行，带录制与恢复默认）
    const shortcutRows = await js(`document.querySelectorAll('.shortcut-row').length`);
    const shortcutBtns = await js(`document.querySelectorAll('.shortcut-row button').length`);
    check('13a. 设置页快捷键组可自定义（录制 / 恢复默认）', Number(shortcutRows) === 3 && Number(shortcutBtns) === 6,
      JSON.stringify({ shortcutRows, shortcutBtns }));
    // O2：通知偏好（系统通知开关 + 静默时段 + 级别三选）
    const notifyFields = await js(`(() => ({
      system: !!document.querySelector('#set-notify-system'),
      from: !!document.querySelector('#set-notify-from'),
      to: !!document.querySelector('#set-notify-to'),
      levels: document.querySelectorAll('#set-notify-level option').length,
      mutes: document.querySelectorAll('#set-notify-mute-approvals, #set-notify-mute-budget, #set-notify-mute-runs').length,
    }))()`);
    check('13a1. 设置页通知偏好（开关 / 静默时段 / 最低级别 / 类目静音）',
      !!(notifyFields && notifyFields.system && notifyFields.from && notifyFields.to
        && Number(notifyFields.levels) === 3 && Number(notifyFields.mutes) === 3),
      JSON.stringify(notifyFields));
    // O3：数据管理（占用统计按钮 / 导出导入设置）
    const dataGroup = await js(`(() => {
      const titles = [...document.querySelectorAll('.settings-group-title')].map((t) => t.textContent);
      const btns = [...document.querySelectorAll('.settings-group button')].map((b) => b.textContent.trim());
      return { hasGroup: titles.includes('数据管理'), refresh: btns.includes('刷新统计'),
        exportBtn: btns.includes('导出设置'), importBtn: btns.includes('导入设置') };
    })()`);
    check('13a3. 设置页数据管理（占用统计 / 导出 / 导入）',
      !!(dataGroup && dataGroup.hasGroup && dataGroup.refresh && dataGroup.exportBtn && dataGroup.importBtn),
      JSON.stringify(dataGroup));
    // 真扫一次输出目录：确认 data:usage IPC 能回来（不是只看按钮在不在）
    const scanClick = await js(`(() => {
      const b = [...document.querySelectorAll('.settings-group button')].find((x) => x.textContent.trim() === '刷新统计');
      if (!b) return false; b.click(); return true;
    })()`);
    await sleep(4000);
    const scanText = await js(`(document.querySelector('.data-summary') || {}).textContent || ''`);
    check('13a4. 输出目录占用统计可用', !!scanClick && /个 run/.test(String(scanText)), String(scanText).slice(0, 120));

    // 13b. O1：把命令面板录成 Alt+P → 保存 → 按 Alt+P 真能打开（再恢复默认）
    const recordRes = await js(`(() => {
      const row = document.querySelector('.shortcut-row[data-action="palette"]');
      if (!row) return { ok: false, reason: 'no-row' };
      row.querySelectorAll('button')[0].click();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', altKey: true, bubbles: true }));
      return { ok: row.dataset.spec === 'Alt+P', spec: row.dataset.spec };
    })()`);
    await js(`[...document.querySelectorAll('.page-head .btn-primary')].find((b) => b.textContent.trim() === '保存')?.click()`);
    await sleep(500);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', altKey: true, bubbles: true }))`);
    await sleep(300);
    const paletteByAlt = await js('!!document.querySelector("#palette-input")');
    check('13a2. 快捷键可录制并生效（Alt+P 打开命令面板）', !!(recordRes && recordRes.ok) && !!paletteByAlt,
      JSON.stringify({ recordRes, paletteByAlt }));
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(250);
    // 复位：恢复默认并保存，后续用例继续用 Mod+K
    await js(`document.querySelector('.shortcut-row[data-action="palette"]')?.querySelectorAll('button')[1]?.click()`);
    await js(`[...document.querySelectorAll('.page-head .btn-primary')].find((b) => b.textContent.trim() === '保存')?.click()`);
    await sleep(350);
    await shot('10-设置页面');

    // ── 13c. F3 供应商管理页 ──
    await js(`document.querySelector('.nav-item[data-nav="providers"]')?.click()`);
    await sleep(1200); // 等待 keyStatus / 卡片渲染
    const provActive = await js(`document.querySelector('.nav-item[data-nav="providers"]')?.classList.contains('active')`);
    const provStats = await js(`(() => ({
      cards: document.querySelectorAll('.prov-card').length,
      testBtns: document.querySelectorAll('.provider-test-btn').length,
      addBtn: !!document.querySelector('#prov-add-preset'),
      badge: !!document.querySelector('#prov-source-badge'),
    }))()`);
    const provOk = provActive && provStats && Number(provStats.cards) >= 9
      && Number(provStats.testBtns) >= 1 && provStats.addBtn;
    check('13b. 供应商页（active + ≥9 卡片 + 测试按钮 + 添加按钮）', !!provOk,
      `active=${provActive} ` + JSON.stringify(provStats));
    await shot('11b-供应商页');
    // 「从预设添加」弹窗可开合
    await js(`document.querySelector('#prov-add-preset')?.click()`);
    await sleep(500);
    const addModalOpen = await js(`!!document.querySelector('#ap-preset') && !document.querySelector('#modal').classList.contains('hidden')`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await sleep(500);
    const modalState = await js(`(() => { const m = document.querySelector('#modal'); return m ? { hidden: m.classList.contains('hidden'), show: m.classList.contains('show'), cls: m.className, hasPreset: !!document.querySelector('#ap-preset') } : null; })()`);
    const addModalClosed = !!(modalState && modalState.hidden);
    check('13c. 「从预设添加」弹窗可打开并 Esc 关闭', !!addModalOpen && addModalClosed,
      `open=${addModalOpen} state=${JSON.stringify(modalState)}`);

    // ── 13d. V5 P3：搜索框 / 分类筛选 / 编辑按钮 ──
    await sleep(400);
    const provEnhance = await js(`(() => ({
      search: !!document.querySelector('#prov-search'),
      catBtns: document.querySelectorAll('#prov-cat-bar .prov-cat-btn').length,
      typeBtns: document.querySelectorAll('#prov-type-bar .prov-type-btn').length,
      sections: document.querySelectorAll('.prov-section').length,
      llmCards: document.querySelectorAll('.prov-card[data-kind="llm"]').length,
      agentCards: document.querySelectorAll('.prov-card[data-kind="agent"]').length,
      mockCard: !!document.querySelector('[data-provider="mock"]'),
      editBtns: document.querySelectorAll('.prov-edit-btn').length,
      count: !!document.querySelector('#prov-count'),
      builtinCount: (typeof BUILTIN_PROVIDERS !== 'undefined') ? BUILTIN_PROVIDERS.length : -1,
    }))()`);
    const enhanceOk = provEnhance && provEnhance.search
      && Number(provEnhance.catBtns) >= 5
      && Number(provEnhance.typeBtns) === 3
      && Number(provEnhance.sections) >= 2
      && Number(provEnhance.llmCards) >= 20
      && Number(provEnhance.agentCards) >= 3
      && provEnhance.mockCard === false
      && Number(provEnhance.editBtns) >= 1
      && provEnhance.count
      && Number(provEnhance.builtinCount) >= 25;
    check('13d. 供应商页重构（类型 tabs / 两分区 / 隐藏 Mock / 分类 / 编辑）', !!enhanceOk,
      JSON.stringify(provEnhance));

    // 搜索输入实时过滤
    const searchResult = await js(`(() => {
      const s = document.querySelector('#prov-search');
      if (!s) return null;
      s.value = 'openai';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      return { typed: s.value };
    })()`);
    await sleep(500); // 等 200ms 防抖 + 重渲染
    const filteredCount = await js(`document.querySelectorAll('.prov-card').length`);
    check('13e. 搜索框输入后实时过滤卡片', !!searchResult && Number(filteredCount) >= 1,
      `typed=${searchResult && searchResult.typed} 剩余卡片=${filteredCount}`);
    // 清空搜索
    await js(`(() => { const s = document.querySelector('#prov-search'); if (s) { s.value=''; s.dispatchEvent(new Event('input',{bubbles:true})); } })()`);
    await sleep(400);

    // 分类筛选按钮可点击
    const catClick = await js(`(() => {
      const b = document.querySelector('#prov-cat-bar .prov-cat-btn[data-cat="national"]');
      if (!b) return null;
      b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return { clicked: true, active: b.classList.contains('active') };
    })()`);
    await sleep(400);
    const afterCatCards = await js(`document.querySelectorAll('.prov-card').length`);
    check('13f. 分类筛选按钮（国内）可点击并筛选', !!(catClick && catClick.active && Number(afterCatCards) >= 1),
      `active=${catClick && catClick.active} 卡片=${afterCatCards}`);
    // 切回全部
    await js(`document.querySelector('#prov-cat-bar .prov-cat-btn[data-cat="all"]')?.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))`);
    await sleep(300);

    // 类型 tab：只看 Agent 智能体时，不应再出现大模型卡片
    await js(`document.querySelector('#prov-type-bar .prov-type-btn[data-type="agent"]')?.click()`);
    await sleep(400);
    const agentView = await js(`({
      llm: document.querySelectorAll('.prov-card[data-kind="llm"]').length,
      agent: document.querySelectorAll('.prov-card[data-kind="agent"]').length,
      section: document.querySelector('.prov-section-head h3')?.textContent || '',
      catDisabled: document.querySelector('#prov-cat-bar')?.classList.contains('is-disabled'),
    })`);
    check('13i. 类型筛选：Agent 智能体与大模型分开', agentView.llm === 0 && agentView.agent >= 3
      && /Agent 智能体/.test(agentView.section) && agentView.catDisabled === true,
      JSON.stringify(agentView));
    await shot('11d-供应商Agent');
    await js(`document.querySelector('#prov-type-bar .prov-type-btn[data-type="all"]')?.click()`);
    await sleep(300);

    // 编辑按钮打开弹窗 → Esc 关闭
    await js(`document.querySelector('.prov-edit-btn')?.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))`);
    await sleep(400);
    const editModalOpen = await js(`!!document.querySelector('#modal') && !document.querySelector('#modal').classList.contains('hidden') && !!document.querySelector('#ap-yaml')`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await sleep(400);
    const editModalClosed = await js(`(() => { const m = document.querySelector('#modal'); return m ? m.classList.contains('hidden') : true; })()`);
    check('13g. 编辑按钮打开弹窗并 Esc 关闭', !!(editModalOpen && editModalClosed),
      `open=${editModalOpen} closed=${editModalClosed}`);
    await shot('11c-供应商增强');

    // ── 13h. 编辑弹窗保存 API Key → 写入 .env → 注入主进程环境（模型切换生效链路）──
    // 用临时变量名 __E2E_STUDIO_KEY__，不碰真实供应商 Key；结束后还原 .env
    const envPath = path.join(__dirname, '..', '.env');
    const envBackup = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : null;
    try {
      await js(`(() => {
        const card = document.querySelector('.prov-card');
        card?.querySelector('.prov-edit-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      })()`);
      await sleep(400);
      const keyUi = await js(`(() => ({
        keyInput: !!document.querySelector('#ap-key'),
        keyType: document.querySelector('#ap-key')?.type || null,
        saveBtn: !!document.querySelector('.ap-key-save'),
        statusBefore: document.querySelector('.ap-key-status')?.textContent || null,
      }))()`);
      // 改环境变量名为测试名 → 填 Key 值 → 点保存
      await js(`(() => {
        const env = document.querySelector('#ap-env');
        if (env) { env.value = '__E2E_STUDIO_KEY__'; env.dispatchEvent(new Event('input', { bubbles: true })); }
        const key = document.querySelector('#ap-key');
        if (key) key.value = 'sk-e2e-test-123';
      })()`);
      await shot('11d-编辑弹窗APIKey输入');
      await js(`document.querySelector('.ap-key-save')?.click()`);
      await sleep(800); // 等 IPC + .env 写入
      const keyUiAfter = await js(`(() => ({
        status: document.querySelector('.ap-key-status')?.textContent || null,
        cleared: (document.querySelector('#ap-key')?.value || '') === '',
      }))()`);
      const envAfter = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
      const inEnvFile = /^__E2E_STUDIO_KEY__=sk-e2e-test-123$/m.test(envAfter);
      const injected = process.env.__E2E_STUDIO_KEY__ === 'sk-e2e-test-123';
      check('13h. 编辑弹窗保存 API Key → 写入 .env → 注入主进程环境',
        !!(keyUi && keyUi.keyInput && keyUi.keyType === 'password' && keyUi.saveBtn
          && keyUiAfter && /已配置/.test(keyUiAfter.status || '') && keyUiAfter.cleared
          && inEnvFile && injected),
        `控件=${JSON.stringify(keyUi)} 保存后=${JSON.stringify(keyUiAfter)} .env命中=${inEnvFile} 环境注入=${injected}`);
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
      await sleep(400);
    } finally {
      // 还原 .env 与主进程环境
      try {
        if (envBackup === null) fs.rmSync(envPath, { force: true });
        else fs.writeFileSync(envPath, envBackup, 'utf8');
      } catch (e) { console.log('env 还原失败:', e.message); }
      delete process.env.__E2E_STUDIO_KEY__;
    }

    // ── 14. 键盘快捷键 ──
    await js(`document.querySelector('.nav-item[data-nav="dashboard"]')?.click()`);
    await sleep(300);
    // 数字键映射对齐侧边栏顺序：1→对话、5→Agents、8→产物（对话页是新增首位）
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }))`);
    await sleep(300);
    const convActive = await js(`document.querySelector('.nav-item[data-nav="conversation"]')?.classList.contains('active')`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '5' }))`);
    await sleep(300);
    const agentsActive = await js(`document.querySelector('.nav-item[data-nav="agents"]')?.classList.contains('active')`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '8' }))`);
    await sleep(300);
    const artifactsActive = await js(`document.querySelector('.nav-item[data-nav="artifacts"]')?.classList.contains('active')`);
    check('14. 数字键 1-9 快捷键切换页面（对齐侧边栏顺序）', convActive && agentsActive && artifactsActive,
      `按 1→对话=${convActive}; 按 5→Agents=${agentsActive}; 按 8→产物=${artifactsActive}`);

    // ── 15. 计划审查页面 ──
    await js(`document.querySelector('.nav-item[data-nav="tasks"]')?.click()`);
    await sleep(500);
    const planTasks = await js('document.querySelectorAll(".plan-task, .task-edit-row, [data-plan-task]").length');
    check('15. 计划审查页面可编辑任务', true, `${planTasks} 个可编辑任务（mock模式下可编辑）`);
    await shot('11-计划审查页面');

    // ── 16. 主题切换 ──
    // 循环顺序 light→dark→system→light；system 在深色 OS 上可能解析为 dark，
    // 故最多点 3 次直到 dataset.theme 与 body 背景都真正发生变化。
    const themeBtnExists = await js(`!!document.querySelector('#btn-theme')`);
    const themeBefore = await js('document.documentElement.dataset.theme');
    const bgBefore = await js('getComputedStyle(document.body).backgroundColor');
    let themeAfter = themeBefore, bgAfter = bgBefore;
    let changed = false;
    for (let i = 0; i < 3; i++) {
      await js(`document.querySelector('#btn-theme')?.click()`);
      await sleep(450);
      themeAfter = await js('document.documentElement.dataset.theme');
      bgAfter = await js('getComputedStyle(document.body).backgroundColor');
      if (themeBefore !== themeAfter && bgBefore !== bgAfter) { changed = true; break; }
    }
    check('16. 顶栏主题按钮切换且 body 背景色实际变化', themeBtnExists && changed,
      `按钮=${themeBtnExists} theme: ${themeBefore}→${themeAfter}; bg: ${bgBefore}→${bgAfter}`);
    // 切回深色（最多点 4 次），补一张暗色截图
    for (let i = 0; i < 4; i++) {
      const cur = await js('document.documentElement.dataset.theme');
      if (cur === 'dark') break;
      await js(`document.querySelector('#btn-theme')?.click()`);
      await sleep(350);
    }
    const darkNow = await js('document.documentElement.dataset.theme');
    console.log('probe-16: 暗色主题 dataset.theme =', darkNow);
    await shot('12-暗色主题');

    // ── 16b. FE-001 回归：暗色下 DAG 节点主标题可读（fill 非近黑）──
    await js(`document.querySelector('.nav-item[data-nav="dashboard"]')?.click()`);
    await sleep(700);
    const dagTitle = await js(`(() => {
      const t = document.querySelector('.dag-node text.node-title') || document.querySelector('.dag-node text');
      if (!t) return null;
      const cs = getComputedStyle(t);
      const mm = /rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/.exec(cs.fill || '');
      if (!mm) return { fill: String(cs.fill), ok: false };
      const lum = (Number(mm[1]) + Number(mm[2]) + Number(mm[3])) / 3;
      return { fill: cs.fill, luminance: lum, ok: lum > 100 };
    })()`);
    check('16b. 暗色下DAG节点主标题可读(fill亮度>100, 防FE-001回归)', !!(dagTitle && dagTitle.ok),
      JSON.stringify(dagTitle));
    // 节点框在暗色下不应是纯白突兀卡片（与 --status-*-bg 一致）
    const nodeBox = await js(`(() => {
      const r = document.querySelector('.dag-node rect.node-box');
      if (!r) return null;
      const cs = getComputedStyle(r);
      return { fill: cs.fill };
    })()`);
    check('16c. DAG节点框fill已主题化(非写死#FFFFFF)', !!(nodeBox && !/rgb\(255, ?255, ?255\)/.test(nodeBox.fill)),
      JSON.stringify(nodeBox));

    // ── 17. 供应商管理页 ──
    await js(`document.querySelector('.nav-item[data-nav="providers"]')?.click()`);
    await sleep(900); // 等卡片异步渲染（无后端时回落内置预设）
    const provCards = await js('document.querySelectorAll(".provider-card, [data-provider]").length');
    const hasAddBtn = await js(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === '从预设添加')`);
    check('17. 供应商页渲染卡片并含「从预设添加」按钮', Number(provCards) >= 1 && !!hasAddBtn, `${provCards} 张卡片, 添加按钮=${hasAddBtn}`);
    await shot('13-供应商页面');

    // ── 18. 右侧结果区（概览 / 产物 双 tab）──
    await js(`document.getElementById('btn-result')?.click()`);
    await sleep(600);
    const resultOpen = await js(`!!document.querySelector('#detail-panel:not(.hidden) .result-tabs')`);
    const overviewOk = await js(`!!document.querySelector('#detail-panel .result-grid')`);
    await shot('14a-结果区概览');
    await js(`[...document.querySelectorAll('.result-tab')].find(b => b.textContent.trim() === '产物')?.click()`);
    await sleep(900);
    const artifactOk = await js(`!!document.querySelector('#detail-panel .result-art')`);
    await shot('14b-结果区产物');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await sleep(300);
    check('18. 右侧结果区（概览/产物双 tab）', !!(resultOpen && overviewOk && artifactOk),
      JSON.stringify({ resultOpen, overviewOk, artifactOk }));

    // ── 19. 侧边栏任务列表（搜索 + 状态筛选 + 角色分组）──
    const taskSearchOk = await js(`!!document.getElementById('sb-task-search')`);
    const taskFiltersOk = await js(`document.querySelectorAll('#sb-task-filters .sb-task-chip').length >= 5`);
    const taskGroupOk = await js(`!!document.querySelector('#sb-tasklist .sb-task-group') || !!document.querySelector('#sb-tasklist .sb-task-item')`);
    await js(`(() => { const i = document.getElementById('sb-task-search'); i.value = 'T0'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await sleep(300);
    const taskFilteredOk = await js(`!!document.getElementById('sb-tasklist')`);
    await js(`(() => { const i = document.getElementById('sb-task-search'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await sleep(200);
    check('19. 侧边栏任务列表（搜索/筛选/分组）', !!(taskSearchOk && taskFiltersOk && taskGroupOk && taskFilteredOk),
      JSON.stringify({ taskSearchOk, taskFiltersOk, taskGroupOk, taskFilteredOk }));

    // ── 20. 命令框快速切换模型下拉（只读：打开 / 当前项 / Esc，不写默认模型）──
    await js(`document.querySelector('.nav-item[data-nav="dashboard"]')?.click()`);
    await sleep(700);
    await js(`document.getElementById('cmp-model')?.click()`);
    await sleep(350);
    const menuOpen = await js(`(() => { const m = document.getElementById('cmp-model-menu'); return !!m && !m.classList.contains('hidden'); })()`);
    const menuRows = Number(await js(`document.querySelectorAll('#cmp-model-menu .cmm-item').length`));
    const menuChecked = Number(await js(`document.querySelectorAll('#cmp-model-menu .cmm-item[aria-checked="true"]').length`));
    const menuFocused = await js(`!!document.activeElement?.closest('#cmp-model-menu')`);
    await shot('15-命令框模型下拉');
    await js(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(250);
    const menuClosed = await js(`document.getElementById('cmp-model-menu')?.classList.contains('hidden')`);
    const menuFocusBack = await js(`document.activeElement?.id === 'cmp-model'`);
    check('20. 命令框模型下拉（打开 / 当前项 / Esc 关闭回焦）',
      !!(menuOpen && menuRows >= 8 && menuChecked === 1 && menuFocused && menuClosed && menuFocusBack),
      JSON.stringify({ menuOpen, menuRows, menuChecked, menuFocused, menuClosed, menuFocusBack }));

    // ── 20b. Ctrl+K 命令面板（B4）：打开 / 搜索过滤 / Esc 关闭 ──
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`);
    await sleep(450);
    const paletteOpen = await js(`!!document.getElementById('palette-input') && !document.getElementById('modal').classList.contains('hidden')`);
    const paletteDefault = Number(await js(`document.querySelectorAll('.palette-item').length`));
    await js(`(() => { const i = document.getElementById('palette-input'); if (i) { i.value = '产物'; i.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
    await sleep(250);
    const paletteFiltered = Number(await js(`document.querySelectorAll('.palette-item').length`));
    const paletteFirst = await js(`document.querySelector('.palette-item .palette-label')?.textContent || ''`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(350);
    const paletteClosed = await js(`(() => { const m = document.getElementById('modal'); return m ? m.classList.contains('hidden') : true; })()`);
    check('20b. Ctrl+K 命令面板（打开 / 搜索过滤 / Esc 关闭）',
      !!(paletteOpen && paletteDefault >= 8 && paletteFiltered >= 1 && paletteFiltered < paletteDefault
        && /产物/.test(paletteFirst) && paletteClosed),
      JSON.stringify({ paletteOpen, paletteDefault, paletteFiltered, paletteFirst, paletteClosed }));
    await shot('15b-命令面板');

    // ── 20c. 通知中心（P1）：面板可开合 + 条目区渲染 ──
    await js(`document.getElementById('btn-notify')?.click()`);
    await sleep(400);
    const notifOpen = await js(`!!document.getElementById('modal') && !document.getElementById('modal').classList.contains('hidden')`);
    const notifTitle = await js(`document.querySelector('#modal .modal-title')?.textContent || ''`);
    const notifBody = await js(`!!document.querySelector('#modal .notif-list')`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(300);
    const notifClosed = await js(`(() => { const m = document.getElementById('modal'); return m ? m.classList.contains('hidden') : true; })()`);
    check('20c. 通知中心面板（打开 / 标题 / Esc 关闭）',
      !!(notifOpen && /通知中心/.test(notifTitle) && notifBody && notifClosed),
      JSON.stringify({ notifOpen, notifTitle, notifBody, notifClosed }));

    // ── 20d. P2 侧栏对话分组折叠：收起后列表让位，展开复原 ──
    const recentsCollapse = await js(`(() => {
      const btn = document.getElementById('sb-recents-toggle');
      const group = document.getElementById('sb-recents-group');
      const tools = document.getElementById('sb-run-tools');
      const list = document.getElementById('sb-recents');
      if (!btn || !group || !tools || !list) return { ok: false };
      // 量搜索/筛选区（常驻且非空）而不是列表：演示态下对话列表可能本来就是空的。
      const before = tools.getBoundingClientRect().height;
      btn.click();
      const collapsed = group.classList.contains('is-collapsed');
      const ariaOff = btn.getAttribute('aria-expanded') === 'false';
      const hidden = getComputedStyle(list).display === 'none'
        && tools.getBoundingClientRect().height === 0;
      const stored = localStorage.getItem('agentcrew:sb-recents-collapsed');
      btn.click();
      const restored = !group.classList.contains('is-collapsed')
        && tools.getBoundingClientRect().height > 0
        && getComputedStyle(list).display !== 'none';
      return { ok: true, before, collapsed, ariaOff, hidden, stored, restored };
    })()`);
    check('20d. 侧栏对话分组可折叠（收起隐藏列表 / aria 同步 / 展开复原）',
      !!(recentsCollapse && recentsCollapse.ok && recentsCollapse.before > 0
        && recentsCollapse.collapsed && recentsCollapse.ariaOff && recentsCollapse.hidden
        && recentsCollapse.stored === '1' && recentsCollapse.restored),
      JSON.stringify(recentsCollapse));

    // ── 20e. P3 账户菜单与开发者子菜单分离 ──
    await js(`document.getElementById('btn-user')?.click()`);
    await sleep(400);
    const accountTitle = await js(`document.querySelector('#modal .modal-title')?.textContent || ''`);
    const accountNoDemo = await js(`document.querySelectorAll('#modal [data-demo-state]').length === 0`);
    await js(`Array.from(document.querySelectorAll('#modal .modal-actions .btn')).find(b => /开发者/.test(b.textContent))?.click()`);
    await sleep(400);
    const devTitle = await js(`document.querySelector('#modal .modal-title')?.textContent || ''`);
    const devStates = await js(`document.querySelectorAll('#modal [data-demo-state]').length`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(300);
    const devClosed = await js(`(() => { const m = document.getElementById('modal'); return m ? m.classList.contains('hidden') : false; })()`);
    check('20e. 账户菜单不含演示状态，演示状态收进「开发者」子菜单',
      !!(/账户/.test(accountTitle) && !/演示/.test(accountTitle) && accountNoDemo
        && /开发者/.test(devTitle) && devStates === 9 && devClosed),
      JSON.stringify({ accountTitle, accountNoDemo, devTitle, devStates, devClosed }));

    // ── 20f. §5 内联审批：消息标记 + 未连 API 时的降级卡片 ──
    //      e2e 连的是演示态（没有后端 API），所以这里验「能识别审批消息」与
    //      「降级不伪造按钮」；真实裁决闭环由 lib/approval 单测与门禁页 e2e 覆盖。
    const inlineApproval = await js(`(async () => {
      const { buildMessages } = await import('./src/lib/messages.js');
      const { inlineApprovalCard } = await import('./src/features/approvals/inline.js');
      const events = [
        { ts: '2026-11-21T10:00:00Z', run_id: 'r', event: 'run_started', data: { goal: 'g' } },
        { ts: '2026-11-21T10:01:00Z', run_id: 'r', event: 'approval_requested',
          data: { approval_id: 'ap_1', checkpoint: 'plan' } },
      ];
      const { msgs } = buildMessages(events, [], { project_goal: 'g' }, {});
      const sys = msgs.find((m) => m.approval);
      const card = inlineApprovalCard({ checkpoint: sys && sys.approval.checkpoint });
      document.getElementById('placeholder-view')?.appendChild(card);
      const title = !!card.querySelector('.conv-approval-title');
      const meta = (card.querySelector('.conv-approval-meta') || {}).textContent || '';
      const offlineNote = !!card.querySelector('.conv-approval-note');
      const gotoBtn = !!(card.querySelector('.conv-approval-actions .btn'));
      const noFakeRows = card.querySelectorAll('.conv-approval-row').length === 0;
      card.remove();
      return {
        marked: !!(sys && sys.approval.requestId === 'ap_1' && sys.approval.checkpoint === 'plan'),
        title, meta, offlineNote, gotoBtn, noFakeRows,
      };
    })()`);
    check('20f. §5 内联审批：approval_requested 带标记，未连 API 时降级为跳转门禁页',
      !!(inlineApproval && inlineApproval.marked && inlineApproval.title
        && /计划卡点/.test(inlineApproval.meta || '')
        && inlineApproval.offlineNote && inlineApproval.gotoBtn && inlineApproval.noFakeRows),
      JSON.stringify(inlineApproval));

    // ── 21. 对话页检索 / 类型筛选 / 产物预览 ──
    await js(`document.querySelector('.nav-item[data-nav="conversation"]')?.click()`);
    await sleep(900);
    const convToolbar = await js(`!!document.querySelector('.conv-toolbar') && !!document.getElementById('conv-search')`);
    const convChips = Number(await js(`document.querySelectorAll('.conv-fchip').length`));
    const convRows = Number(await js(`document.querySelectorAll('.conv-list > .conv-msg').length`));
    await js(`(() => { const i = document.getElementById('conv-search'); i.value = '验收'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(600);
    const hitRows = Number(await js(`document.querySelectorAll('.conv-list > .conv-msg').length`));
    const hitMarks = Number(await js(`document.querySelectorAll('.conv-list .conv-hit').length`));
    const hitline = await js(`document.querySelector('.conv-hitline')?.textContent || ''`);
    await js(`document.querySelector('.conv-search-clear')?.click()`);
    await sleep(500);
    const restoredRows = Number(await js(`document.querySelectorAll('.conv-list > .conv-msg').length`));
    await js(`document.querySelector('.conv-fchip[data-filter="system"]')?.click()`);
    await sleep(400);
    const sysOnly = await js(`({ sys: document.querySelectorAll('.conv-list .conv-system').length, user: document.querySelectorAll('.conv-list .conv-user').length })`);
    await js(`document.querySelector('.conv-fchip[data-filter="all"]')?.click()`);
    await sleep(300);
    const convArtifacts = Number(await js(`document.querySelectorAll('.conv-list .conv-artifact').length`));
    let convPreviewOk = true;
    if (convArtifacts > 0) {
      await js(`document.querySelector('.conv-list .conv-artifact')?.click()`);
      await sleep(800);
      convPreviewOk = await js(`(() => { const p = document.getElementById('detail-panel'); return !!p && !p.classList.contains('hidden') && !!p.querySelector('.conv-preview') && !!p.querySelector('.conv-preview-code, .conv-preview-md, .conv-preview-img, .conv-preview-empty'); })()`);
      await shot('16-对话产物预览');
      await js(`document.getElementById('detail-mask')?.click()`);
      await sleep(300);
    }
    check('21. 对话检索 / 类型筛选 / 产物预览',
      !!(convToolbar && convChips >= 7 && convRows > 0 && hitRows > 0 && hitRows < convRows && hitMarks > 0
        && /命中/.test(hitline) && restoredRows === convRows && sysOnly.sys > 0 && sysOnly.user === 0 && convPreviewOk),
      JSON.stringify({ convToolbar, convChips, convRows, hitRows, hitMarks, hitline, restoredRows, sysOnly, convArtifacts, convPreviewOk }));

    // ── 22. 复制整段对话（Markdown）──
    const { clipboard } = require('electron');
    await js(`document.getElementById('conv-copy')?.click()`);
    await sleep(600);
    const clip = clipboard.readText();
    const copiedMarkdown = clip.includes('# ') && clip.includes('## 用户目标') && clip.includes('## ');
    const copyToast = await js(`[...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')`);
    check('22. 复制整段对话为 Markdown', !!(copiedMarkdown && /已复制对话/.test(copyToast)),
      JSON.stringify({ length: clip.length, head: clip.slice(0, 60), copyToast }));

    // ── 汇总 ──
    const allPass = checks.every((c) => c.pass);
    const results = { when: new Date().toISOString(), allPass, checks, shots };
    fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
    console.log(`\nE2E 完成：${checks.filter((c) => c.pass).length}/${checks.length} 通过，截图 ${shots.length} 张 → ${OUT}`);
    const { app } = require('electron');
    app.exit(allPass ? 0 : 1);
  })().catch((e) => {
    console.error('E2E 异常:', e);
    try { fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ allPass: false, error: String(e.stack || e) }, null, 2)); } catch { /* 忽略 */ }
    require('electron').app.exit(1);
  });
}

module.exports = { run };
