# -*- coding: utf-8 -*-
"""v3.99.4 真机探针：名称搜索字面模式归一化（需求池 #18 第四小步）。
手法：playwright + headless shell 加载 tauri-poc/frontend/index.html（绕开 IPC pending），
在真实页面上下文直调生产函数 nameSearchFilter（纯函数）与 renderSearchHits（DOM 渲染）：
全角/音标/ß 归一化命中 / 空归一化查询不命中 / 正则模式原文语义 / 标题原文回显 /
ASCII 命中高亮在场 + 全角命中无 mark（诚实边界）/ 容器不溢出 / paper+dark 双主题截图。"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path('D:/project/excerpt-reader')
HTML = ROOT / 'tauri-poc/frontend/index.html'
CHROME = Path(r'C:\Users\admin\AppData\Local\ms-playwright\chromium_headless_shell-1248\chrome-headless-shell-win64\chrome-headless-shell.exe')
SHOT_PAPER = ROOT / '_probe_v3994_name_norm_paper.png'
SHOT_DARK = ROOT / '_probe_v3994_name_norm_dark.png'

passed = 0
failed = 0


def ok(cond, label, extra=''):
    global passed, failed
    if cond:
        passed += 1
        print('  OK  ' + label + ('  ' + str(extra) if extra else ''))
    else:
        failed += 1
        print('  NG  ' + label + ('  ' + str(extra) if extra else ''))


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=str(CHROME), headless=True)
    page = browser.new_page(viewport={'width': 1280, 'height': 720})
    page.goto(HTML.as_uri(), wait_until='load')
    ok(True, '页面加载成功', HTML.name)

    page.evaluate("document.getElementById('ob-overlay')?.remove();")

    glob = page.evaluate("typeof nameSearchFilter + '/' + typeof renderSearchHits + '/' + typeof normForMatch")
    ok(glob == 'function/function/function',
      '生产函数在页面上下文可达（nameSearchFilter / renderSearchHits / normForMatch）', glob)

    # 页面里造 fixture（rel 原文不含归一化结果，防止原文兜底掩盖断言）
    page.evaluate("""window.FIX = [
      { title: 'Alpha Report', rel: 'alpha-report.md', mtime: 1 },
      { title: 'Café Notes', rel: 'notes/cafe-notes.md', mtime: 2 },
      { title: 'Straße Plan', rel: 'straße-plan.md', mtime: 3 },
      { title: 'Ｒｅｐｏｒｔ 卡', rel: 'rep-card.md', mtime: 5 },
      { title: '读书笔记', rel: 'dailies/读书笔记.md', mtime: 4 }];""")

    lit = """(kw) => nameSearchFilter(null, kw, false, FIX).map((f) => f.title);"""
    r = page.evaluate(lit, 'Ａｌｐｈａ')
    ok(r == ['Alpha Report'], '全角查询命中半角标题（旧版 escapeRegExp+i 必不命中）', str(r))
    r = page.evaluate(lit, 'cafe')
    ok(r == ['Café Notes'], '无音标查询命中带音标标题', str(r))
    r = page.evaluate(lit, 'café')
    ok(r == ['Café Notes'], '反向：带音标查询命中（双侧同表对称）', str(r))
    r = page.evaluate(lit, 'strasse')
    ok(r == ['Straße Plan'], 'ß→ss 查表命中标题', str(r))
    r = page.evaluate(lit, '\u0301')
    ok(r == [], '空归一化查询（纯组合音标）不命中——空守卫', str(r))
    r = page.evaluate(lit, '读书')
    ok(r == ['读书笔记'], '中文原样不误伤', str(r))

    re_ret = page.evaluate("""() => {
      const q = new RegExp('Al.ha', 'i');
      return nameSearchFilter(q, 'Al.ha', true, FIX).map((f) => f.title);
    }""")
    ok(re_ret == ['Alpha Report'], '正则模式点号通配语义保留', str(re_ret))
    re_ret = page.evaluate("""() => nameSearchFilter(new RegExp('ｆｕｌｌ', 'i'), 'ｆｕｌｌ', true, FIX).length""")
    ok(re_ret == 0, '正则模式全角不折（未接归一化——红线② 诚实边界）', str(re_ret))

    # renderSearchHits 名称渲染链路：标题原文回显 + 高亮诚实边界（按条目收集 text 与 mark 数）
    RENDER = """(kw) => {
      const pane = document.getElementById('search-pane');
      pane.classList.remove('hidden');
      const out = document.getElementById('search-pane-results');
      const hits = nameSearchFilter(null, kw, false, FIX)
        .map((f) => ({ file: f.rel, title: f.title, snippet: '', mtime: f.mtime || 0 }));
      renderSearchHits(out, hits, 'name', { kw: kw, useRe: false, repl: '' });
      const label = out.querySelector('.type-header');
      const items = Array.from(out.querySelectorAll('.item')).map((el) => ({
        text: el.querySelector('.t') ? el.querySelector('.t').textContent : '',
        marks: el.querySelectorAll('mark.hl').length,
        h: el.querySelector('.t') ? el.querySelector('.t').getBoundingClientRect().height : 0,
      }));
      return {
        label: label ? label.textContent : '',
        items: items,
        sw: out.scrollWidth, cw: out.clientWidth,
        count: out.querySelectorAll('.item').length,
      };
    }"""
    ra = page.evaluate(RENDER, 'alpha')
    ok(ra['label'] == '文档名命中 1 篇', '名称命中标签文案与旧版逐字一致', ra['label'])
    ok(ra['items'][0]['text'] == 'Alpha Report', '标题回显原文（不经归一化）', ra['items'][0]['text'])
    ok(ra['items'][0]['marks'] >= 1, 'ASCII 命中高亮色块在场', str(ra['items'][0]['marks']))
    ok(ra['items'][0]['h'] > 0, '标题节点有真实高度（防 0 尺寸假绿）', round(ra['items'][0]['h'], 1))
    ok(ra['sw'] <= ra['cw'] + 1, '结果容器不横向溢出', '%s/%s' % (ra['sw'], ra['cw']))
    rf = page.evaluate(RENDER, 'Ｒｅｐｏｒｔ')
    rep = [it for it in rf['items'] if it['text'] == 'Ｒｅｐｏｒｔ 卡']
    alp = [it for it in rf['items'] if it['text'] == 'Alpha Report']
    ok(len(rep) == 1 and rep[0]['marks'] == 1,
      '全角命中·标题原文含全角串 → 原文正则照常高亮', str([ (it['text'], it['marks']) for it in rf['items'] ]))
    ok(len(alp) == 1 and alp[0]['marks'] == 0,
      '全角命中·标题原文不含全角串（rel 归一化命中）→ 无 mark 列表照常显示（诚实边界）',
      str([ (it['text'], it['marks']) for it in rf['items'] ]))
    ok(rf['count'] == 2, 'Ｒｅｐｏｒｔ 查询命中 2 篇（title 全角 + rel 归一化）', str(rf['count']))

    page.evaluate("document.body.dataset.theme='paper'")
    page.evaluate(RENDER, 'alpha')
    page.screenshot(path=str(SHOT_PAPER))
    ok(SHOT_PAPER.exists(), 'paper 主题截图落盘', SHOT_PAPER.name)

    page.evaluate("document.body.dataset.theme='dark'")
    page.screenshot(path=str(SHOT_DARK))
    ok(SHOT_DARK.exists(), 'dark 主题截图落盘', SHOT_DARK.name)

    browser.close()

print('\n----- v3.99.4 名称搜索归一化真机探针：%d 通过 / %d 失败 -----' % (passed, failed))
sys.exit(0 if failed == 0 else 1)
