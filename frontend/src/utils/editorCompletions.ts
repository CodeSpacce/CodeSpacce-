import type * as monacoType from 'monaco-editor/editor/editor.api';

export type CustomCompletionLanguageId = 'c' | 'cpp' | 'python' | 'java';

export interface LanguageCompletionEntry {
  label: string;
  insertText: string;
  detail: string;
  documentation: string;
  kind: monacoType.languages.CompletionItemKind;
  isSnippet?: boolean;
  memberOnly?: boolean;
}

export function buildStaticCompletions(
  monacoInstance: typeof monacoType
): Record<CustomCompletionLanguageId, ReadonlyArray<LanguageCompletionEntry>> {
  const { CompletionItemKind } = monacoInstance.languages;

  const cKeywords = [
    'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do',
    'double', 'else', 'enum', 'extern', 'float', 'for', 'if', 'int', 'long',
    'register', 'return', 'short', 'signed', 'sizeof', 'static', 'struct',
    'switch', 'typedef', 'union', 'unsigned', 'void', 'volatile', 'while',
  ].map<LanguageCompletionEntry>((kw) => ({
    label: kw,
    insertText: kw,
    detail: 'C keyword',
    documentation: `C language keyword '${kw}'.`,
    kind: CompletionItemKind.Keyword,
  }));

  const cppKeywords = [
    ...cKeywords.map((entry) => ({ ...entry, detail: 'C++ keyword' })),
    ...[
      'bool', 'catch', 'class', 'constexpr', 'delete', 'explicit',
      'false', 'friend', 'inline', 'namespace', 'new', 'noexcept', 'nullptr',
      'operator', 'override', 'private', 'protected', 'public', 'template',
      'this', 'throw', 'true', 'try', 'typename', 'using', 'virtual',
    ].map<LanguageCompletionEntry>((kw) => ({
      label: kw,
      insertText: kw,
      detail: 'C++ keyword',
      documentation: `C++ language keyword '${kw}'.`,
      kind: CompletionItemKind.Keyword,
    })),
  ];

  const pythonKeywords = [
    'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue',
    'def', 'del', 'elif', 'else', 'except', 'False', 'finally', 'for',
    'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'None',
    'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'True', 'try',
    'while', 'with', 'yield',
  ].map<LanguageCompletionEntry>((kw) => ({
    label: kw,
    insertText: kw,
    detail: 'Python keyword',
    documentation: `Python language keyword '${kw}'.`,
    kind: CompletionItemKind.Keyword,
  }));

  const javaKeywords = [
    'abstract', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class',
    'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final',
    'finally', 'float', 'for', 'if', 'implements', 'import', 'instanceof',
    'int', 'interface', 'long', 'new', 'null', 'package', 'private',
    'protected', 'public', 'return', 'short', 'static', 'super', 'switch',
    'this', 'throw', 'throws', 'try', 'void', 'while',
  ].map<LanguageCompletionEntry>((kw) => ({
    label: kw,
    insertText: kw,
    detail: 'Java keyword',
    documentation: `Java language keyword '${kw}'.`,
    kind: CompletionItemKind.Keyword,
  }));

  return {
    c: [
      ...cKeywords,
      {
        label: 'printf',
        insertText: 'printf("${1:%s}\\n"${2:, value});',
        detail: '<stdio.h>',
        documentation: 'Write formatted output to stdout.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'scanf',
        insertText: 'scanf("${1:%d}", &${2:var});',
        detail: '<stdio.h>',
        documentation: 'Read formatted input from stdin.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'fgets',
        insertText: 'fgets(${1:buffer}, sizeof(${1:buffer}), stdin);',
        detail: '<stdio.h>',
        documentation: 'Read a line safely from stdin.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'malloc',
        insertText: '(${1:int} *)malloc(${2:count} * sizeof(${1:int}))',
        detail: '<stdlib.h>',
        documentation: 'Allocate dynamic memory on the heap.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'free',
        insertText: 'free(${1:ptr});',
        detail: '<stdlib.h>',
        documentation: 'Release heap memory.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'strlen',
        insertText: 'strlen(${1:str})',
        detail: '<string.h>',
        documentation: 'Return length of a null-terminated string.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'main',
        insertText: 'int main(void) {\n    ${1:// code}\n    return 0;\n}',
        detail: 'Entry point',
        documentation: 'Standard C main function template.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'for-loop',
        insertText: 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n    ${3}\n}',
        detail: 'Control flow',
        documentation: 'Indexed C for-loop snippet.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: '#include <stdio.h>',
        insertText: '#include <stdio.h>',
        detail: 'Header',
        documentation: 'Standard input/output library.',
        kind: CompletionItemKind.Module,
      },
      {
        label: '#include <stdlib.h>',
        insertText: '#include <stdlib.h>',
        detail: 'Header',
        documentation: 'General utilities and memory management.',
        kind: CompletionItemKind.Module,
      },
      {
        label: '#include <string.h>',
        insertText: '#include <string.h>',
        detail: 'Header',
        documentation: 'C string manipulation utilities.',
        kind: CompletionItemKind.Module,
      },
      {
        label: 'memset',
        insertText: 'memset(${1:ptr}, ${2:0}, ${3:size});',
        detail: '<string.h>',
        documentation: 'Fill block of memory with a constant byte.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'while-loop',
        insertText: 'while (${1:condition}) {\n    ${2}\n}',
        detail: 'Control flow',
        documentation: 'Standard C while loop.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
    ],
    cpp: [
      ...cppKeywords,
      {
        label: 'cout',
        insertText: 'cout << ${1:value} << endl;',
        detail: '<iostream>',
        documentation: 'Print to standard output stream.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'cin',
        insertText: 'cin >> ${1:var};',
        detail: '<iostream>',
        documentation: 'Read from standard input stream.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'vector',
        insertText: 'vector<${1:int}> ${2:vec};',
        detail: '<vector>',
        documentation: 'STL dynamic array container.',
        kind: CompletionItemKind.Class,
        isSnippet: true,
      },
      {
        label: 'unordered_map',
        insertText: 'unordered_map<${1:string}, ${2:int}> ${3:counts};',
        detail: '<unordered_map>',
        documentation: 'Hash map container in C++ STL.',
        kind: CompletionItemKind.Class,
        isSnippet: true,
      },
      {
        label: 'string',
        insertText: 'string ${1:text} = "${2}";',
        detail: '<string>',
        documentation: 'Standard C++ string.',
        kind: CompletionItemKind.Class,
        isSnippet: true,
      },
      {
        label: 'sort',
        insertText: 'sort(${1:vec}.begin(), ${1:vec}.end());',
        detail: '<algorithm>',
        documentation: 'Sort container range in ascending order.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'main',
        insertText: 'int main() {\n    ${1:// code}\n    return 0;\n}',
        detail: 'Entry point',
        documentation: 'Standard C++ main function.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'for-range',
        insertText: 'for (const auto& ${1:item} : ${2:container}) {\n    ${3}\n}',
        detail: 'Control flow',
        documentation: 'Range-based C++ for loop.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: '#include <iostream>',
        insertText: '#include <iostream>',
        detail: 'Header',
        documentation: 'Standard C++ I/O streams.',
        kind: CompletionItemKind.Module,
      },
      {
        label: '#include <vector>',
        insertText: '#include <vector>',
        detail: 'Header',
        documentation: 'STL std::vector container.',
        kind: CompletionItemKind.Module,
      },
      {
        label: '#include <algorithm>',
        insertText: '#include <algorithm>',
        detail: 'Header',
        documentation: 'STL algorithms (sort, find, reverse).',
        kind: CompletionItemKind.Module,
      },
      {
        label: 'push_back',
        insertText: 'push_back(${1:value})',
        detail: 'STL method',
        documentation: 'Append element to the end of a container.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'size',
        insertText: 'size()',
        detail: 'STL method',
        documentation: 'Return number of elements.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'empty',
        insertText: 'empty()',
        detail: 'STL method',
        documentation: 'Check whether container has no elements.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'begin',
        insertText: 'begin()',
        detail: 'STL method',
        documentation: 'Return iterator to first element.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'end',
        insertText: 'end()',
        detail: 'STL method',
        documentation: 'Return iterator past the last element.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'emplace_back',
        insertText: 'emplace_back(${1:args})',
        detail: 'STL method',
        documentation: 'Construct element in-place at the end of vector.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'map',
        insertText: 'map<${1:string}, ${2:int}> ${3:mp};',
        detail: '<map>',
        documentation: 'Ordered associative key-value container.',
        kind: CompletionItemKind.Class,
        isSnippet: true,
      },
      {
        label: 'pair',
        insertText: 'pair<${1:int}, ${2:int}> ${3:p} = {${4:0}, ${5:0}};',
        detail: '<utility>',
        documentation: 'Pair of two values.',
        kind: CompletionItemKind.Class,
        isSnippet: true,
      },
    ],
    python: [
      ...pythonKeywords,
      {
        label: 'print',
        insertText: 'print(${1:value})',
        detail: 'built-in',
        documentation: 'Print objects to stdout.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'input',
        insertText: 'input("${1:Prompt: }")',
        detail: 'built-in',
        documentation: 'Read a line from stdin.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'range',
        insertText: 'range(${1:0}, ${2:10})',
        detail: 'built-in',
        documentation: 'Return an immutable sequence of numbers.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'len',
        insertText: 'len(${1:obj})',
        detail: 'built-in',
        documentation: 'Return the number of items in a container.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'enumerate',
        insertText: 'enumerate(${1:iterable})',
        detail: 'built-in',
        documentation: 'Yield (index, value) pairs over an iterable.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'sorted',
        insertText: 'sorted(${1:iterable})',
        detail: 'built-in',
        documentation: 'Return a new sorted list from items in iterable.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'sum',
        insertText: 'sum(${1:iterable})',
        detail: 'built-in',
        documentation: 'Sum items of an iterable.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'def-fn',
        insertText: 'def ${1:name}(${2:params}) -> ${3:None}:\n    ${4:pass}',
        detail: 'Function snippet',
        documentation: 'Define a typed Python function.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'if __name__ == "__main__"',
        insertText: 'if __name__ == "__main__":\n    ${1:main()}',
        detail: 'Entry point',
        documentation: 'Python script entry-point guard.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'append',
        insertText: 'append(${1:item})',
        detail: 'list method',
        documentation: 'Add an item to the end of the list.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'split',
        insertText: 'split(${1:" "})',
        detail: 'str method',
        documentation: 'Split string by separator into a list.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'strip',
        insertText: 'strip()',
        detail: 'str method',
        documentation: 'Return copy with leading and trailing whitespace removed.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'items',
        insertText: 'items()',
        detail: 'dict method',
        documentation: 'Return view of dictionary (key, value) pairs.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'get',
        insertText: 'get(${1:key}, ${2:None})',
        detail: 'dict method',
        documentation: 'Return value for key if present, else default.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'join',
        insertText: 'join(${1:iterable})',
        detail: 'str method',
        documentation: 'Concatenate iterable strings with separator.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'zip',
        insertText: 'zip(${1:iter_a}, ${2:iter_b})',
        detail: 'built-in',
        documentation: 'Iterate multiple iterables in parallel tuples.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'try-except',
        insertText: 'try:\n    ${1:pass}\nexcept ${2:Exception} as ${3:err}:\n    ${4:print(err)}',
        detail: 'Error handling',
        documentation: 'Python try/except block snippet.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
    ],
    java: [
      ...javaKeywords,
      {
        label: 'System.out.println',
        insertText: 'System.out.println(${1:value});',
        detail: 'java.io.PrintStream',
        documentation: 'Print a line to standard output.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
      },
      {
        label: 'psvm',
        insertText: 'public static void main(String[] args) {\n    ${1}\n}',
        detail: 'Entry point',
        documentation: 'Java main method template.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'Scanner',
        insertText: 'Scanner ${1:sc} = new Scanner(System.in);',
        detail: 'java.util.Scanner',
        documentation: 'Read input from System.in.',
        kind: CompletionItemKind.Class,
        isSnippet: true,
      },
      {
        label: 'ArrayList',
        insertText: 'ArrayList<${1:String}> ${2:list} = new ArrayList<>();',
        detail: 'java.util.ArrayList',
        documentation: 'Resizable-array List implementation.',
        kind: CompletionItemKind.Class,
        isSnippet: true,
      },
      {
        label: 'HashMap',
        insertText: 'HashMap<${1:String}, ${2:Integer}> ${3:map} = new HashMap<>();',
        detail: 'java.util.HashMap',
        documentation: 'Hash table Map implementation.',
        kind: CompletionItemKind.Class,
        isSnippet: true,
      },
      {
        label: 'StringBuilder',
        insertText: 'StringBuilder ${1:sb} = new StringBuilder();',
        detail: 'java.lang.StringBuilder',
        documentation: 'Mutable character sequence.',
        kind: CompletionItemKind.Class,
        isSnippet: true,
      },
      {
        label: 'length',
        insertText: 'length()',
        detail: 'String method',
        documentation: 'Return length of string.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'equals',
        insertText: 'equals(${1:other})',
        detail: 'Object method',
        documentation: 'Compare object equality.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'add',
        insertText: 'add(${1:item})',
        detail: 'Collection method',
        documentation: 'Append element to collection.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'charAt',
        insertText: 'charAt(${1:0})',
        detail: 'String method',
        documentation: 'Return char value at index.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'substring',
        insertText: 'substring(${1:begin}, ${2:end})',
        detail: 'String method',
        documentation: 'Extract substring between indices.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'getOrDefault',
        insertText: 'getOrDefault(${1:key}, ${2:0})',
        detail: 'Map method',
        documentation: 'Return mapped value or default when key is absent.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'Arrays.sort',
        insertText: 'Arrays.sort(${1:arr});',
        detail: 'java.util.Arrays',
        documentation: 'Sort array in ascending order.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
    ],
  };
}

interface ExtractedSymbol {
  name: string;
  kind: 'function' | 'variable' | 'type';
}

const EXCLUDED_IDENTIFIERS = new Set([
  'if', 'else', 'for', 'while', 'switch', 'return', 'catch', 'def', 'class',
  'struct', 'void', 'int', 'char', 'float', 'double', 'long', 'boolean', 'public',
  'private', 'protected', 'static', 'final', 'const', 'auto', 'using', 'namespace',
  'main', 'True', 'False', 'None',
]);

/**
 * Extracts local variables, functions, and types declared in the active buffer
 * so autocomplete surfaces file-local symbols alongside keywords/snippets.
 */
export function extractDocumentSymbols(
  source: string,
  languageId: CustomCompletionLanguageId
): ExtractedSymbol[] {
  const found = new Map<string, ExtractedSymbol>();
  const add = (name: string, kind: ExtractedSymbol['kind']) => {
    if (!name || name.length < 2 || EXCLUDED_IDENTIFIERS.has(name)) return;
    if (!found.has(name)) {
      found.set(name, { name, kind });
    }
  };

  if (languageId === 'python') {
    for (const match of source.matchAll(/^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/gm)) {
      add(match[1], 'function');
      const rawParams = match[2]?.split(',') ?? [];
      for (const param of rawParams) {
        const cleanParam = param.trim().split(/[:=]/)[0]?.replace(/^\*{1,2}/, '').trim();
        if (cleanParam && cleanParam !== 'self' && cleanParam !== 'cls') {
          add(cleanParam, 'variable');
        }
      }
    }
    for (const match of source.matchAll(/^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      add(match[1], 'type');
    }
    for (const match of source.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::[^=]+)?=/gm)) {
      add(match[1], 'variable');
    }
    for (const match of source.matchAll(/^\s*for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\b/gm)) {
      add(match[1], 'variable');
    }
  } else {
    for (const match of source.matchAll(/^\s*#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      add(match[1], 'variable');
    }
    for (const match of source.matchAll(/\b(?:class|struct|enum|interface)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
      add(match[1], 'type');
    }
    for (const match of source.matchAll(
      /\b(?:int|long|short|char|float|double|bool|boolean|void|auto|string|String|size_t)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g
    )) {
      add(match[1], 'function');
    }
    for (const match of source.matchAll(
      /\b(?:int|long|short|char|float|double|bool|boolean|auto|string|String|size_t)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|;|\[|,)/g
    )) {
      add(match[1], 'variable');
    }
  }

  return Array.from(found.values());
}
