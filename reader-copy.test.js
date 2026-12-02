// Run with ./node_modules/.bin/electron reader-copy.test.js.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-reader-copy-'));
const profile = path.join(root, 'profile');
const library = path.join(root, 'library');
fs.mkdirSync(profile);
fs.mkdirSync(library);
app.setPath('userData', profile);
const markdown = [
  '## Heading', '', 'Plain **bold** [link](https://example.com).', '',
  '3. First', '4. Second', '', '> Quote', '',
  '| Head | Value |', '| --- | --- |', '| **Left** | [Right](https://example.com) |', '',
  '```js', 'const value = 1;', 'const next = 2;', '```', '',
  'Extensions [[Reference]] and ==highlight==.', '',
  'Math $x^2$ and ![image](./local.png).', '', '<!-- invisible -->', '',
].join('\n');
fs.writeFileSync(path.join(library, 'fixture.md'), markdown);
fs.writeFileSync(path.join(library, 'plain.txt'), '# literal text\n');
fs.writeFileSync(path.join(library, 'local.png'), Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAQ3Fp1QAAAAASUVORK5CYII=', 'base64'));
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
  libraries: [{ id: 'test', name: 'Test', path: library }],
  activeLibraryId: 'test',
  lastFile: { libraryId: 'test', rel: 'fixture.md' },
}));

app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const result = await win.webContents.executeJavaScript(`(async () => {
        const article = document.getElementById('content');
        for (let i = 0; i < 100 && !article.querySelector('h2'); i++) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        const selection = getSelection();
        const select = (selector, start, end) => {
          const node = article.querySelector(selector);
          const range = document.createRange();
          if (start === undefined) range.selectNodeContents(node);
          else {
            range.setStart(node.firstChild, start);
            range.setEnd(node.firstChild, end);
          }
          selection.removeAllRanges();
          selection.addRange(range);
        };
        const copy = (target = article) => {
          const clipboardData = new DataTransfer();
          const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData });
          target.dispatchEvent(event);
          return event.defaultPrevented ? clipboardData.getData('text/plain') : null;
        };
        article.focus();
        select('h2');
        const heading = copy();
        select('p', 0, 5);
        const plain = copy();
        select('p strong');
        const bold = copy();
        select('p a');
        const link = copy();
        let toolbar;
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { toolbar = text; } } });
        readSelText = 'link';
        buildReadSelbar().children[1].click();
        select('ol li:nth-child(2)');
        const list = copy();
        select('blockquote');
        const quote = copy();
        select('table');
        const table = copy();
        select('.pre-lines');
        const code = copy();
        select('.pre-lc .hljs-keyword', 1, 4);
        const partialCode = copy();
        const paragraphs = article.querySelectorAll(':scope > p');
        selection.selectAllChildren(paragraphs[paragraphs.length - 2]);
        const extensions = copy();
        select(':scope > p:last-of-type');
        const mathAndImage = copy();
        const locator = document.querySelector('input[type="text"], input[type="search"]');
        const otherInput = copy(locator);
        const selectAll = () => article.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'a', [navigator.platform.includes('Mac') ? 'metaKey' : 'ctrlKey']: true,
          bubbles: true, cancelable: true,
        }));
        selectAll();
        const whole = copy();
        await setMode('markdown');
        const editing = copy(document.getElementById('editor'));
        await setMode('edit');
        const strong = article.querySelector('p strong');
        strong.textContent = 'unsaved';
        select('p strong');
        const wysiwygSelection = copy(strong);
        const wysiwygInput = copy(locator);
        selectAll();
        const wysiwygWhole = copy();
        const syncSelection = () => document.dispatchEvent(new Event('selectionchange'));
        const visibleAiButtons = () => ['ai-wys-ask', 'ai-wys-rewrite'].filter((id) => {
          const button = document.getElementById(id);
          return button && !button.classList.contains('hidden');
        }).length;
        select('p strong');
        syncSelection();
        const aiButtonsSelected = visibleAiButtons();
        selection.collapseToStart();
        syncSelection();
        const aiButtonsCollapsed = visibleAiButtons();
        select('p strong');
        syncSelection();
        await setMode('preview');
        const aiButtonsInPreview = visibleAiButtons();
        await openFile('plain.txt');
        selection.selectAllChildren(article);
        return { heading, plain, bold, link, toolbar, list, quote, table, code, partialCode,
          extensions, mathAndImage, otherInput, whole, editing, wysiwygSelection, wysiwygInput,
          wysiwygWhole: wysiwygWhole?.includes('## Heading') &&
            wysiwygWhole.includes('Plain **unsaved** [link](https://example.com).') &&
            !wysiwygWhole.includes('**bold**'),
          aiButtonsSelected, aiButtonsCollapsed, aiButtonsInPreview, txt: copy() };
      })()`);
      assert.deepEqual(result, {
        heading: '## Heading',
        plain: 'Plain',
        bold: '**bold**',
        link: '[link](https://example.com)',
        toolbar: '[link](https://example.com)',
        list: '4.  Second',
        quote: '> Quote',
        table: '| Head | Value |\n| --- | --- |\n| **Left** | [Right](https://example.com) |',
        code: '```js\nconst value = 1;\nconst next = 2;\n```',
        partialCode: '```js\nons\n```',
        extensions: 'Extensions [[Reference]] and ==highlight==.',
        mathAndImage: 'Math $x^2$ and ![image](./local.png).',
        otherInput: null,
        whole: markdown,
        editing: null,
        wysiwygSelection: '**unsaved**',
        wysiwygInput: null,
        wysiwygWhole: true,
        aiButtonsSelected: 2,
        aiButtonsCollapsed: 0,
        aiButtonsInPreview: 0,
        txt: null,
      });
      assert.equal(fs.readFileSync(path.join(library, 'fixture.md'), 'utf8'), markdown);
      console.log('Reader Markdown copy passed');
      win.destroy();
      app.quit();
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
app.once('quit', () => fs.rmSync(root, { recursive: true, force: true }));
require('./main');
