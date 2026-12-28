import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendRoot = path.resolve(__dirname, '..');

const MOCK_MONACO = {
  languages: {
    CompletionItemKind: {
      Keyword: 17,
      Function: 1,
      Method: 0,
      Class: 6,
      Struct: 22,
      Variable: 4,
      Module: 8,
      Snippet: 27,
    },
    CompletionItemInsertTextRule: {
      InsertAsSnippet: 4,
    },
  },
};

let viteServer;
let autocompleteMod;

before(async () => {
  viteServer = await createServer({
    root: frontendRoot,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    ssr: {
      external: ['react', 'react-dom', 'react-dom/server', 'react-router-dom', 'lucide-react'],
    },
    appType: 'custom',
  });

  autocompleteMod = await viteServer.ssrLoadModule('/src/utils/editorCompletions.ts');
});

after(async () => {
  await viteServer?.close();
});

test('1. buildStaticCompletions covers all 7 non-worker languages with keywords, stdlib, and snippets', () => {
  const { CUSTOM_COMPLETION_LANGUAGES, buildStaticCompletions } = autocompleteMod;
  assert.deepEqual(CUSTOM_COMPLETION_LANGUAGES, ['c', 'cpp', 'python', 'java', 'php', 'ruby', 'go']);

  const map = buildStaticCompletions(MOCK_MONACO);
  for (const lang of CUSTOM_COMPLETION_LANGUAGES) {
    const entries = map[lang];
    assert.ok(Array.isArray(entries) && entries.length >= 20, `${lang} should have entries`);
  }

  assert.ok(map.c.some((e) => e.label === 'printf' && e.isSnippet));
  assert.ok(map.cpp.some((e) => e.label === 'push_back' && e.memberOnly));
  assert.ok(map.python.some((e) => e.label === 'enumerate' && e.isSnippet));
  assert.ok(map.java.some((e) => e.label === 'System.out.println'));
  assert.ok(map.php.some((e) => e.label === 'array_map' && e.isSnippet));
  assert.ok(map.ruby.some((e) => e.label === 'empty?' && e.memberOnly));
  assert.ok(map.go.some((e) => e.label === 'fmt.Println' && e.isSnippet));
});

test('2. extractDocumentSymbols extracts functions, params, variables, and skips comments across languages', () => {
  const { extractDocumentSymbols } = autocompleteMod;

  const cppSymbols = extractDocumentSymbols(
    `// commentVar should_ignore = 1;
int computeSum(int leftCount, int rightCount) {
  int totalSum = leftCount + rightCount, bonus = 2;
  return totalSum + bonus;
}
struct Node { int val; };`,
    'cpp'
  ).map((s) => `${s.kind}:${s.name}`);

  assert.ok(cppSymbols.includes('function:computeSum'));
  assert.ok(cppSymbols.includes('variable:leftCount'));
  assert.ok(cppSymbols.includes('variable:rightCount'));
  assert.ok(cppSymbols.includes('variable:totalSum'));
  assert.ok(cppSymbols.includes('variable:bonus'));
  assert.ok(cppSymbols.includes('type:Node'));
  assert.ok(!cppSymbols.some((s) => s.includes('should_ignore')));

  const pySymbols = extractDocumentSymbols(
    `# ignored_var = 99
def analyze(items, limit=10):
    running_total = 0
    for idx, elem in enumerate(items):
        running_total += elem
    return running_total`,
    'python'
  ).map((s) => `${s.kind}:${s.name}`);

  assert.ok(pySymbols.includes('function:analyze'));
  assert.ok(pySymbols.includes('variable:items'));
  assert.ok(pySymbols.includes('variable:limit'));
  assert.ok(pySymbols.includes('variable:running_total'));
  assert.ok(pySymbols.includes('variable:idx'));
  assert.ok(pySymbols.includes('variable:elem'));
  assert.ok(!pySymbols.some((s) => s.includes('ignored_var')));

  const goSymbols = extractDocumentSymbols(
    `type Graph struct {}
func (g *Graph) Traverse(startNode int) int {
    visitedCount := 1
    return visitedCount
}`,
    'go'
  ).map((s) => `${s.kind}:${s.name}`);

  assert.ok(goSymbols.includes('type:Graph'));
  assert.ok(goSymbols.includes('function:Traverse'));
  assert.ok(goSymbols.includes('variable:startNode'));
  assert.ok(goSymbols.includes('variable:visitedCount'));

  const phpSymbols = extractDocumentSymbols(
    `class UserRepo {}
function fetchUser($userId) {
    $activeRecord = $userId;
    return $activeRecord;
}`,
    'php'
  ).map((s) => `${s.kind}:${s.name}`);

  assert.ok(phpSymbols.includes('type:UserRepo'));
  assert.ok(phpSymbols.includes('function:fetchUser'));
  assert.ok(phpSymbols.includes('variable:$userId'));
  assert.ok(phpSymbols.includes('variable:$activeRecord'));

  const rubySymbols = extractDocumentSymbols(
    `module Helpers
  def format_score(raw_points)
    @cached_score = raw_points
  end
end`,
    'ruby'
  ).map((s) => `${s.kind}:${s.name}`);

  assert.ok(rubySymbols.includes('type:Helpers'));
  assert.ok(rubySymbols.includes('function:format_score'));
  assert.ok(rubySymbols.includes('variable:raw_points'));
  assert.ok(rubySymbols.includes('variable:@cached_score'));
});

test('3. resolveCodeSpacceSuggestions handles member access, #include anchor range, and open-tab peer symbols', () => {
  const { buildStaticCompletions, resolveCodeSpacceSuggestions } = autocompleteMod;
  const staticCompletions = buildStaticCompletions(MOCK_MONACO);

  // Member context filters out keywords and returns STL methods cleanly
  const memberItems = resolveCodeSpacceSuggestions(MOCK_MONACO, 'cpp', staticCompletions.cpp, {
    lineNumber: 5,
    column: 11,
    lineContent: '  nums.pu',
    wordStartColumn: 8,
    wordEndColumn: 10,
    sourceText: 'vector<int> nums;',
  });
  assert.ok(memberItems.some((s) => s.label === 'push_back'));
  assert.ok(!memberItems.some((s) => s.label === 'while' || s.label === 'vector'));

  // C++ pointer arrow context (->)
  const arrowItems = resolveCodeSpacceSuggestions(MOCK_MONACO, 'cpp', staticCompletions.cpp, {
    lineNumber: 5,
    column: 10,
    lineContent: '  ptr->si',
    wordStartColumn: 8,
    wordEndColumn: 10,
    sourceText: 'vector<int>* ptr;',
  });
  assert.ok(arrowItems.some((s) => s.label === 'size'));

  // #include directive anchors range.startColumn at '#' column (1)
  const includeItems = resolveCodeSpacceSuggestions(MOCK_MONACO, 'c', staticCompletions.c, {
    lineNumber: 1,
    column: 5,
    lineContent: '#inc',
    wordStartColumn: 2,
    wordEndColumn: 5,
    sourceText: '#inc',
  });
  assert.ok(includeItems.some((s) => s.label === '#include <stdio.h>'));
  assert.equal(includeItems[0].range.startColumn, 1);

  // Peer open files contribute symbols without duplicating active file symbols
  const peerItems = resolveCodeSpacceSuggestions(MOCK_MONACO, 'go', staticCompletions.go, {
    lineNumber: 4,
    column: 5,
    lineContent: '    helperFunc',
    wordStartColumn: 5,
    wordEndColumn: 15,
    sourceText: 'package main\nfunc localRun() {}',
    peerSources: ['package main\nfunc localRun() {}\nfunc sharedHelper() int { return 1 }'],
  });
  const labels = peerItems.map((s) => s.label);
  assert.equal(labels.filter((l) => l === 'localRun').length, 1);
  assert.ok(labels.includes('sharedHelper'));
  const sharedEntry = peerItems.find((s) => s.label === 'sharedHelper');
  assert.equal(sharedEntry?.detail, 'Workspace function (open file)');
});

test('4. monacoSetup integrates CUSTOM_COMPLETION_LANGUAGES and pointer arrow trigger', async () => {
  const monacoSetupSource = await fs.readFile(
    path.join(frontendRoot, 'src/utils/monacoSetup.ts'),
    'utf8'
  );
  assert.match(monacoSetupSource, /CUSTOM_COMPLETION_LANGUAGES/);
  assert.match(monacoSetupSource, /resolveCodeSpacceSuggestions/);
  assert.match(monacoSetupSource, /triggerCharacters:\s*\['\.', ':', '#', '>'\]/);
});
