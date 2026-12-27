import type * as monacoType from 'monaco-editor/editor/editor.api';

export type CustomCompletionLanguageId =
  | 'c'
  | 'cpp'
  | 'python'
  | 'java'
  | 'php'
  | 'ruby'
  | 'go';

export const CUSTOM_COMPLETION_LANGUAGES: ReadonlyArray<CustomCompletionLanguageId> = [
  'c',
  'cpp',
  'python',
  'java',
  'php',
  'ruby',
  'go',
];

export interface LanguageCompletionEntry {
  label: string;
  insertText: string;
  detail: string;
  documentation: string;
  kind: monacoType.languages.CompletionItemKind;
  isSnippet?: boolean;
  memberOnly?: boolean;
  directiveOnly?: boolean;
}

function buildKeywordEntries(
  words: ReadonlyArray<string>,
  languageLabel: string,
  kind: monacoType.languages.CompletionItemKind
): LanguageCompletionEntry[] {
  return words.map((kw) => ({
    label: kw,
    insertText: kw,
    detail: `${languageLabel} keyword`,
    documentation: `${languageLabel} language keyword '${kw}'.`,
    kind,
  }));
}

export function buildStaticCompletions(
  monacoInstance: typeof monacoType
): Record<CustomCompletionLanguageId, ReadonlyArray<LanguageCompletionEntry>> {
  const { CompletionItemKind } = monacoInstance.languages;

  const cKeywordList = [
    'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do',
    'double', 'else', 'enum', 'extern', 'float', 'for', 'if', 'int', 'long',
    'register', 'return', 'short', 'signed', 'sizeof', 'static', 'struct',
    'switch', 'typedef', 'union', 'unsigned', 'void', 'volatile', 'while',
  ];
  const cKeywords = buildKeywordEntries(cKeywordList, 'C', CompletionItemKind.Keyword);

  const cppKeywords = buildKeywordEntries(
    [
      ...cKeywordList,
      'bool', 'catch', 'class', 'constexpr', 'delete', 'explicit',
      'false', 'friend', 'inline', 'namespace', 'new', 'noexcept', 'nullptr',
      'operator', 'override', 'private', 'protected', 'public', 'template',
      'this', 'throw', 'true', 'try', 'typename', 'using', 'virtual',
    ],
    'C++',
    CompletionItemKind.Keyword
  );

  const pythonKeywords = buildKeywordEntries(
    [
      'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue',
      'def', 'del', 'elif', 'else', 'except', 'False', 'finally', 'for',
      'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'None',
      'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'True', 'try',
      'while', 'with', 'yield',
    ],
    'Python',
    CompletionItemKind.Keyword
  );

  const javaKeywords = buildKeywordEntries(
    [
      'abstract', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class',
      'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final',
      'finally', 'float', 'for', 'if', 'implements', 'import', 'instanceof',
      'int', 'interface', 'long', 'new', 'null', 'package', 'private',
      'protected', 'public', 'return', 'short', 'static', 'super', 'switch',
      'this', 'throw', 'throws', 'try', 'void', 'while',
    ],
    'Java',
    CompletionItemKind.Keyword
  );

  const phpKeywords = buildKeywordEntries(
    [
      'abstract', 'and', 'array', 'as', 'break', 'callable', 'case', 'catch',
      'class', 'clone', 'const', 'continue', 'declare', 'default', 'do', 'echo',
      'else', 'elseif', 'empty', 'enum', 'extends', 'false', 'final', 'finally',
      'fn', 'for', 'foreach', 'function', 'global', 'if', 'implements', 'include',
      'instanceof', 'interface', 'isset', 'match', 'namespace', 'new', 'null',
      'or', 'print', 'private', 'protected', 'public', 'readonly', 'require',
      'return', 'static', 'switch', 'throw', 'trait', 'true', 'try', 'use',
      'var', 'while', 'yield',
    ],
    'PHP',
    CompletionItemKind.Keyword
  );

  const rubyKeywords = buildKeywordEntries(
    [
      'alias', 'and', 'begin', 'break', 'case', 'class', 'def', 'defined?',
      'do', 'else', 'elsif', 'end', 'ensure', 'false', 'for', 'if', 'in',
      'module', 'next', 'nil', 'not', 'or', 'private', 'protected', 'public',
      'raise', 'redo', 'require', 'require_relative', 'rescue', 'retry',
      'return', 'self', 'super', 'then', 'true', 'undef', 'unless', 'until',
      'when', 'while', 'yield',
    ],
    'Ruby',
    CompletionItemKind.Keyword
  );

  const goKeywords = buildKeywordEntries(
    [
      'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else',
      'fallthrough', 'false', 'for', 'func', 'go', 'goto', 'if', 'import',
      'interface', 'map', 'nil', 'package', 'range', 'return', 'select',
      'struct', 'switch', 'true', 'type', 'var',
    ],
    'Go',
    CompletionItemKind.Keyword
  );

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
        label: 'fprintf',
        insertText: 'fprintf(${1:stderr}, "${2:%s}\\n"${3:, value});',
        detail: '<stdio.h>',
        documentation: 'Write formatted output to a stream.',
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
        label: 'calloc',
        insertText: '(${1:int} *)calloc(${2:count}, sizeof(${1:int}))',
        detail: '<stdlib.h>',
        documentation: 'Allocate zero-initialized dynamic memory on the heap.',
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
        label: 'strcmp',
        insertText: 'strcmp(${1:left}, ${2:right})',
        detail: '<string.h>',
        documentation: 'Compare two null-terminated strings lexicographically.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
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
        label: 'while-loop',
        insertText: 'while (${1:condition}) {\n    ${2}\n}',
        detail: 'Control flow',
        documentation: 'Standard C while loop.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'struct-def',
        insertText: 'typedef struct {\n    ${1:int value;}\n} ${2:Node};',
        detail: 'Type snippet',
        documentation: 'Define a typed C struct.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: '#include <stdio.h>',
        insertText: '#include <stdio.h>',
        detail: 'Header',
        documentation: 'Standard input/output library.',
        kind: CompletionItemKind.Module,
        directiveOnly: true,
      },
      {
        label: '#include <stdlib.h>',
        insertText: '#include <stdlib.h>',
        detail: 'Header',
        documentation: 'General utilities and memory management.',
        kind: CompletionItemKind.Module,
        directiveOnly: true,
      },
      {
        label: '#include <string.h>',
        insertText: '#include <string.h>',
        detail: 'Header',
        documentation: 'C string manipulation utilities.',
        kind: CompletionItemKind.Module,
        directiveOnly: true,
      },
      {
        label: '#include <stdbool.h>',
        insertText: '#include <stdbool.h>',
        detail: 'Header',
        documentation: 'Boolean type and values in C.',
        kind: CompletionItemKind.Module,
        directiveOnly: true,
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
        label: 'class-def',
        insertText: 'class ${1:ClassName} {\npublic:\n    ${2:// members}\n};',
        detail: 'Class snippet',
        documentation: 'Standard C++ class declaration.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: '#include <iostream>',
        insertText: '#include <iostream>',
        detail: 'Header',
        documentation: 'Standard C++ I/O streams.',
        kind: CompletionItemKind.Module,
        directiveOnly: true,
      },
      {
        label: '#include <vector>',
        insertText: '#include <vector>',
        detail: 'Header',
        documentation: 'STL std::vector container.',
        kind: CompletionItemKind.Module,
        directiveOnly: true,
      },
      {
        label: '#include <algorithm>',
        insertText: '#include <algorithm>',
        detail: 'Header',
        documentation: 'STL algorithms (sort, find, reverse).',
        kind: CompletionItemKind.Module,
        directiveOnly: true,
      },
      {
        label: '#include <unordered_map>',
        insertText: '#include <unordered_map>',
        detail: 'Header',
        documentation: 'STL hash map container.',
        kind: CompletionItemKind.Module,
        directiveOnly: true,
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
        label: 'emplace_back',
        insertText: 'emplace_back(${1:args})',
        detail: 'STL method',
        documentation: 'Construct element in-place at the end of vector.',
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
        label: 'find',
        insertText: 'find(${1:key})',
        detail: 'STL method',
        documentation: 'Search container for matching element or key.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'clear',
        insertText: 'clear()',
        detail: 'STL method',
        documentation: 'Remove all elements from container.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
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
        label: 'zip',
        insertText: 'zip(${1:iter_a}, ${2:iter_b})',
        detail: 'built-in',
        documentation: 'Iterate multiple iterables in parallel tuples.',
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
        label: 'class-def',
        insertText: 'class ${1:ClassName}:\n    def __init__(self${2:, value}):\n        ${3:pass}',
        detail: 'Class snippet',
        documentation: 'Define a Python class with constructor.',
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
        label: 'try-except',
        insertText: 'try:\n    ${1:pass}\nexcept ${2:Exception} as ${3:err}:\n    ${4:print(err)}',
        detail: 'Error handling',
        documentation: 'Python try/except block snippet.',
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
        label: 'extend',
        insertText: 'extend(${1:iterable})',
        detail: 'list method',
        documentation: 'Append elements from iterable to list.',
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
        label: 'replace',
        insertText: 'replace(${1:old}, ${2:new})',
        detail: 'str method',
        documentation: 'Return string copy with occurrences replaced.',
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
        label: 'items',
        insertText: 'items()',
        detail: 'dict method',
        documentation: 'Return view of dictionary (key, value) pairs.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'keys',
        insertText: 'keys()',
        detail: 'dict method',
        documentation: 'Return view of dictionary keys.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'values',
        insertText: 'values()',
        detail: 'dict method',
        documentation: 'Return view of dictionary values.',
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
        label: 'Arrays.sort',
        insertText: 'Arrays.sort(${1:arr});',
        detail: 'java.util.Arrays',
        documentation: 'Sort array in ascending order.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'for-each',
        insertText: 'for (${1:var} ${2:item} : ${3:collection}) {\n    ${4}\n}',
        detail: 'Control flow',
        documentation: 'Enhanced Java for-each loop.',
        kind: CompletionItemKind.Snippet,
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
        label: 'size',
        insertText: 'size()',
        detail: 'Collection method',
        documentation: 'Return number of elements in collection or map.',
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
        label: 'put',
        insertText: 'put(${1:key}, ${2:value})',
        detail: 'Map method',
        documentation: 'Associate key with value in map.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'get',
        insertText: 'get(${1:indexOrKey})',
        detail: 'List / Map method',
        documentation: 'Retrieve element by index or key.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'containsKey',
        insertText: 'containsKey(${1:key})',
        detail: 'Map method',
        documentation: 'Check whether map contains the specified key.',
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
        label: 'trim',
        insertText: 'trim()',
        detail: 'String method',
        documentation: 'Remove leading and trailing whitespace.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
    ],
    php: [
      ...phpKeywords,
      {
        label: 'echo',
        insertText: 'echo ${1:"Welcome"} . "\\n";',
        detail: 'Output construct',
        documentation: 'Write one or more strings to output.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'print_r',
        insertText: 'print_r(${1:$value});',
        detail: 'built-in',
        documentation: 'Print human-readable representation of a variable.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'var_dump',
        insertText: 'var_dump(${1:$value});',
        detail: 'built-in',
        documentation: 'Dump structured type and value debug information.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'count',
        insertText: 'count(${1:$items})',
        detail: 'Array / Countable',
        documentation: 'Count elements in an array or Countable object.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'strlen',
        insertText: 'strlen(${1:$text})',
        detail: 'String built-in',
        documentation: 'Return string byte length.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'array_sum',
        insertText: 'array_sum(${1:$numbers})',
        detail: 'Array built-in',
        documentation: 'Calculate sum of numeric values in an array.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'array_map',
        insertText: 'array_map(fn(${1:$item}) => ${2:$item}, ${3:$items})',
        detail: 'Array built-in',
        documentation: 'Apply callback to every element of an array.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'array_filter',
        insertText: 'array_filter(${1:$items}, fn(${2:$item}) => ${3:true})',
        detail: 'Array built-in',
        documentation: 'Filter array elements using a callback.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'explode',
        insertText: 'explode("${1:,}", ${2:$text})',
        detail: 'String built-in',
        documentation: 'Split a string by a delimiter into an array.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'implode',
        insertText: 'implode("${1:, }", ${2:$items})',
        detail: 'String built-in',
        documentation: 'Join array elements with a string glue.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'json_encode',
        insertText: 'json_encode(${1:$data}, JSON_PRETTY_PRINT)',
        detail: 'JSON built-in',
        documentation: 'Encode PHP value into a JSON string.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'json_decode',
        insertText: 'json_decode(${1:$json}, true)',
        detail: 'JSON built-in',
        documentation: 'Decode JSON string into associative array or value.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'function-def',
        insertText: 'function ${1:solve}(${2:$input}): ${3:void}\n{\n    ${4}\n}',
        detail: 'Function snippet',
        documentation: 'Define a typed PHP function.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'foreach-kv',
        insertText: 'foreach (${1:$items} as ${2:$key} => ${3:$value}) {\n    ${4}\n}',
        detail: 'Control flow',
        documentation: 'Iterate over associative array keys and values.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: '__construct',
        insertText: '__construct(${1})',
        detail: 'Magic method',
        documentation: 'Class constructor method.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'format',
        insertText: 'format("${1:Y-m-d H:i:s}")',
        detail: 'DateTime method',
        documentation: 'Format a DateTime/DateTimeImmutable instance.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
    ],
    ruby: [
      ...rubyKeywords,
      {
        label: 'puts',
        insertText: 'puts ${1:"Welcome"}',
        detail: 'Kernel method',
        documentation: 'Write object(s) followed by newline to stdout.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'print',
        insertText: 'print ${1:"Value: "}',
        detail: 'Kernel method',
        documentation: 'Write object(s) without trailing newline.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'gets',
        insertText: 'gets&.chomp',
        detail: 'Kernel method',
        documentation: 'Read line from stdin and strip trailing newline.',
        kind: CompletionItemKind.Function,
      },
      {
        label: 'def-method',
        insertText: 'def ${1:method_name}(${2:args})\n  ${3}\nend',
        detail: 'Method snippet',
        documentation: 'Define a Ruby method.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'class-def',
        insertText: 'class ${1:ClassName}\n  def initialize(${2:args})\n    ${3}\n  end\nend',
        detail: 'Class snippet',
        documentation: 'Define a Ruby class with initialize.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'each',
        insertText: 'each do |${1:item}|\n  ${2}\nend',
        detail: 'Enumerable method',
        documentation: 'Iterate over every element in collection.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'map',
        insertText: 'map { |${1:item}| ${2:item} }',
        detail: 'Enumerable method',
        documentation: 'Transform each element into a new array.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'select',
        insertText: 'select { |${1:item}| ${2:true} }',
        detail: 'Enumerable method',
        documentation: 'Filter elements matching block predicate.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'reduce',
        insertText: 'reduce(${1:0}) { |${2:acc}, ${3:item}| ${2:acc} + ${3:item} }',
        detail: 'Enumerable method',
        documentation: 'Fold collection into a single accumulated value.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'length',
        insertText: 'length',
        detail: 'String / Array method',
        documentation: 'Return number of characters or elements.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'empty?',
        insertText: 'empty?',
        detail: 'Collection / String predicate',
        documentation: 'Return true when collection or string has zero elements.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'sum',
        insertText: 'sum',
        detail: 'Enumerable method',
        documentation: 'Sum elements in enumerable.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'strip',
        insertText: 'strip',
        detail: 'String method',
        documentation: 'Remove leading and trailing whitespace.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
      {
        label: 'split',
        insertText: 'split(${1:" "})',
        detail: 'String method',
        documentation: 'Divide string into substrings by delimiter.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'join',
        insertText: 'join(${1:", "})',
        detail: 'Array method',
        documentation: 'Combine array items into a string.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
    ],
    go: [
      ...goKeywords,
      {
        label: 'fmt.Println',
        insertText: 'fmt.Println(${1:"Welcome"})',
        detail: 'fmt package',
        documentation: 'Format and print line with spaces and newline.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'fmt.Printf',
        insertText: 'fmt.Printf("${1:%v}\\n", ${2:value})',
        detail: 'fmt package',
        documentation: 'Format according to format specifier and write to stdout.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'fmt.Sprintf',
        insertText: 'fmt.Sprintf("${1:%s}", ${2:value})',
        detail: 'fmt package',
        documentation: 'Format and return resulting string.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'make',
        insertText: 'make(${1:[]int}, ${2:0})',
        detail: 'built-in',
        documentation: 'Allocate and initialize a slice, map, or channel.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'append',
        insertText: 'append(${1:slice}, ${2:elem})',
        detail: 'built-in',
        documentation: 'Append elements to the end of a slice.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'len',
        insertText: 'len(${1:value})',
        detail: 'built-in',
        documentation: 'Return length of string, array, slice, map, or channel.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'cap',
        insertText: 'cap(${1:slice})',
        detail: 'built-in',
        documentation: 'Return capacity of slice, array, or channel.',
        kind: CompletionItemKind.Function,
        isSnippet: true,
      },
      {
        label: 'func-main',
        insertText: 'package main\n\nimport "fmt"\n\nfunc main() {\n\t${1:fmt.Println("Hello")}\n}',
        detail: 'Entry point',
        documentation: 'Executable Go main package template.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'func-def',
        insertText: 'func ${1:solve}(${2:params}) ${3:int} {\n\t${4:return 0}\n}',
        detail: 'Function snippet',
        documentation: 'Define a Go function.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'for-range',
        insertText: 'for ${1:i}, ${2:v} := range ${3:items} {\n\t${4}\n}',
        detail: 'Control flow',
        documentation: 'Iterate over slice, map, or string with range.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'if-err',
        insertText: 'if err != nil {\n\t${1:return err}\n}',
        detail: 'Error handling',
        documentation: 'Idiomatic Go error check.',
        kind: CompletionItemKind.Snippet,
        isSnippet: true,
      },
      {
        label: 'Println',
        insertText: 'Println(${1:value})',
        detail: 'fmt.Println',
        documentation: 'Write formatted arguments followed by newline.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'Printf',
        insertText: 'Printf("${1:%v}\\n", ${2:value})',
        detail: 'fmt.Printf',
        documentation: 'Write formatted string to stdout.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'Sprintf',
        insertText: 'Sprintf("${1:%s}", ${2:value})',
        detail: 'fmt.Sprintf',
        documentation: 'Format into a string.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'Split',
        insertText: 'Split(${1:s}, "${2:,}")',
        detail: 'strings.Split',
        documentation: 'Split string into slice by separator.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'Join',
        insertText: 'Join(${1:elems}, "${2:,}")',
        detail: 'strings.Join',
        documentation: 'Concatenate slice of strings using separator.',
        kind: CompletionItemKind.Method,
        isSnippet: true,
        memberOnly: true,
      },
      {
        label: 'Error',
        insertText: 'Error()',
        detail: 'error interface',
        documentation: 'Return error message string.',
        kind: CompletionItemKind.Method,
        memberOnly: true,
      },
    ],
  };
}

export interface ExtractedSymbol {
  name: string;
  kind: 'function' | 'variable' | 'type';
}

const EXCLUDED_IDENTIFIERS = new Set([
  'if', 'else', 'for', 'while', 'switch', 'return', 'catch', 'def', 'class',
  'struct', 'void', 'int', 'char', 'float', 'double', 'long', 'boolean', 'public',
  'private', 'protected', 'static', 'final', 'const', 'auto', 'using', 'namespace',
  'main', 'True', 'False', 'None', 'func', 'type', 'var', 'package', 'import',
  'function', 'echo', 'print', 'puts', 'module', 'end', 'do', 'self', 'nil',
  'true', 'false', 'null', 'err', 'ok', 'i',
]);

function stripLineComments(source: string, languageId: CustomCompletionLanguageId): string {
  if (languageId === 'python' || languageId === 'ruby') {
    return source.replace(/^\s*#.*$/gm, '');
  }
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

/**
 * Extracts local variables, functions, parameters, and types declared in the active buffer
 * so autocomplete surfaces file-local symbols alongside keywords/snippets.
 */
export function extractDocumentSymbols(
  source: string,
  languageId: CustomCompletionLanguageId
): ExtractedSymbol[] {
  const cleaned = stripLineComments(source, languageId);
  const found = new Map<string, ExtractedSymbol>();
  const add = (name: string, kind: ExtractedSymbol['kind']) => {
    const clean = name.trim();
    if (!clean || clean.length < 2 || EXCLUDED_IDENTIFIERS.has(clean)) return;
    if (!found.has(clean)) {
      found.set(clean, { name: clean, kind });
    }
  };

  const addParamList = (rawParams: string | undefined, pattern: 'python' | 'typed' | 'php' | 'go' | 'ruby') => {
    if (!rawParams) return;
    for (const part of rawParams.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      if (pattern === 'python') {
        const name = trimmed.split(/[:=]/)[0]?.replace(/^\*{1,2}/, '').trim();
        if (name && name !== 'self' && name !== 'cls') add(name, 'variable');
      } else if (pattern === 'ruby') {
        const name = trimmed.split(/[=:]/)[0]?.replace(/^[*&]+/, '').trim();
        if (name) add(name, 'variable');
      } else if (pattern === 'php') {
        const match = trimmed.match(/(\$[A-Za-z_][A-Za-z0-9_]*)/);
        if (match) add(match[1], 'variable');
      } else if (pattern === 'go') {
        const withoutType = trimmed.split(/\s+/)[0]?.trim();
        if (withoutType) add(withoutType, 'variable');
      } else {
        const withoutDefault = trimmed.split('=')[0]?.trim() ?? '';
        const tokens = withoutDefault.replace(/[\[\]]/g, '').trim().split(/\s+/);
        const last = tokens[tokens.length - 1]?.replace(/^[*&]+/, '').trim();
        if (last && /^[A-Za-z_][A-Za-z0-9_]*$/.test(last)) {
          add(last, 'variable');
        }
      }
    }
  };

  if (languageId === 'python') {
    for (const match of cleaned.matchAll(/^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/gm)) {
      add(match[1], 'function');
      addParamList(match[2], 'python');
    }
    for (const match of cleaned.matchAll(/^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      add(match[1], 'type');
    }
    for (const match of cleaned.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::[^=]+)?=/gm)) {
      add(match[1], 'variable');
    }
    for (const match of cleaned.matchAll(/^\s*for\s+([A-Za-z0-9_,\s]+?)\s+in\b/gm)) {
      for (const loopVar of match[1].split(',')) {
        const clean = loopVar.trim();
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(clean)) add(clean, 'variable');
      }
    }
  } else if (languageId === 'php') {
    for (const match of cleaned.matchAll(/\b(?:class|interface|trait|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
      add(match[1], 'type');
    }
    for (const match of cleaned.matchAll(/\bfunction\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/g)) {
      add(match[1], 'function');
      addParamList(match[2], 'php');
    }
    for (const match of cleaned.matchAll(/(\$[A-Za-z_][A-Za-z0-9_]*)\s*=/g)) {
      add(match[1], 'variable');
    }
    for (const match of cleaned.matchAll(/\bconst\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/g)) {
      add(match[1], 'variable');
    }
  } else if (languageId === 'ruby') {
    for (const match of cleaned.matchAll(/^\s*(?:class|module)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      add(match[1], 'type');
    }
    for (const match of cleaned.matchAll(/^\s*def\s+(?:self\.)?([A-Za-z_][A-Za-z0-9_!?=]*)(?:\(([^)]*)\))?/gm)) {
      add(match[1], 'function');
      addParamList(match[2], 'ruby');
    }
    for (const match of cleaned.matchAll(/^\s*(@{0,2}[A-Za-z_][A-Za-z0-9_]*)\s*=/gm)) {
      add(match[1], 'variable');
    }
  } else if (languageId === 'go') {
    for (const match of cleaned.matchAll(/\btype\s+([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
      add(match[1], 'type');
    }
    for (const match of cleaned.matchAll(/\bfunc\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/g)) {
      add(match[1], 'function');
      addParamList(match[2], 'go');
    }
    for (const match of cleaned.matchAll(/\b([A-Za-z0-9_,\s]+?)\s*:=/g)) {
      for (const lhs of match[1].split(',')) {
        const clean = lhs.trim();
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(clean) && clean !== '_') add(clean, 'variable');
      }
    }
    for (const match of cleaned.matchAll(/\b(?:var|const)\s+([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
      add(match[1], 'variable');
    }
  } else {
    for (const match of source.matchAll(/^\s*#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      add(match[1], 'variable');
    }
    for (const match of cleaned.matchAll(/\b(?:class|struct|enum|interface)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
      add(match[1], 'type');
    }
    for (const match of cleaned.matchAll(
      /\b(?:int|long|short|char|float|double|bool|boolean|void|auto|string|String|size_t|vector<[^>]+>)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/g
    )) {
      add(match[1], 'function');
      addParamList(match[2], 'typed');
    }
    for (const match of cleaned.matchAll(
      /\b(?:int|long|short|char|float|double|bool|boolean|auto|string|String|size_t)\s+([^;()\n]+);/g
    )) {
      for (const decl of match[1].split(',')) {
        const varMatch = decl.trim().replace(/^[*&]+/, '').match(/^([A-Za-z_][A-Za-z0-9_]*)/);
        if (varMatch) add(varMatch[1], 'variable');
      }
    }
  }

  return Array.from(found.values());
}

export interface CompletionQueryParams {
  lineNumber: number;
  column: number;
  lineContent: string;
  wordStartColumn: number;
  wordEndColumn: number;
  sourceText: string;
  peerSources?: ReadonlyArray<string>;
}

/**
 * Resolves context-aware autocomplete suggestions for C, C++, Python, Java, PHP, Ruby, and Go:
 * - Member context (`.`, `->`, `::`) surfaces member methods cleanly without keyword noise
 * - `#include` directives in C/C++ replace from `#` cleanly
 * - Normal typing ranks file-local & open-tab symbols above stdlib/snippets and keywords
 */
export function resolveCodeSpacceSuggestions(
  monacoInstance: typeof monacoType,
  languageId: CustomCompletionLanguageId,
  staticCompletions: ReadonlyArray<LanguageCompletionEntry>,
  params: CompletionQueryParams
): monacoType.languages.CompletionItem[] {
  const { CompletionItemKind, CompletionItemInsertTextRule } = monacoInstance.languages;
  const linePrefix = params.lineContent.slice(0, Math.max(0, params.column - 1));

  const directiveMatch =
    (languageId === 'c' || languageId === 'cpp') ? linePrefix.match(/(#[^\s]*)$/) : null;
  const isDirectiveContext = Boolean(directiveMatch);
  const isMemberContext = !isDirectiveContext && /(?:\.|->|::)\s*[A-Za-z_0-9?]*$/.test(linePrefix);

  const rangeStartColumn = directiveMatch
    ? params.column - directiveMatch[1].length
    : params.wordStartColumn;

  const range = {
    startLineNumber: params.lineNumber,
    endLineNumber: params.lineNumber,
    startColumn: rangeStartColumn,
    endColumn: params.wordEndColumn,
  };

  const seenLabels = new Set<string>();
  const suggestions: monacoType.languages.CompletionItem[] = [];

  if (isDirectiveContext) {
    for (const item of staticCompletions) {
      if (!item.directiveOnly) continue;
      if (seenLabels.has(item.label)) continue;
      seenLabels.add(item.label);
      suggestions.push({
        label: item.label,
        kind: item.kind,
        insertText: item.insertText,
        detail: item.detail,
        documentation: item.documentation,
        sortText: `0_${item.label}`,
        range,
      });
    }
    return suggestions;
  }

  if (!isMemberContext) {
    const activeSymbols = extractDocumentSymbols(params.sourceText, languageId);
    for (const sym of activeSymbols) {
      if (seenLabels.has(sym.name)) continue;
      seenLabels.add(sym.name);
      suggestions.push({
        label: sym.name,
        kind:
          sym.kind === 'function'
            ? CompletionItemKind.Function
            : sym.kind === 'type'
              ? CompletionItemKind.Struct
              : CompletionItemKind.Variable,
        insertText: sym.name,
        detail: `Local ${sym.kind} (current file)`,
        sortText: `0_${sym.name}`,
        range,
      });
    }

    for (const peerSource of params.peerSources ?? []) {
      const peerSymbols = extractDocumentSymbols(peerSource, languageId);
      for (const sym of peerSymbols) {
        if (seenLabels.has(sym.name)) continue;
        seenLabels.add(sym.name);
        suggestions.push({
          label: sym.name,
          kind:
            sym.kind === 'function'
              ? CompletionItemKind.Function
              : sym.kind === 'type'
                ? CompletionItemKind.Struct
                : CompletionItemKind.Variable,
          insertText: sym.name,
          detail: `Workspace ${sym.kind} (open file)`,
          sortText: `1_${sym.name}`,
          range,
        });
      }
    }
  }

  for (const item of staticCompletions) {
    if (isMemberContext) {
      if (!item.memberOnly) continue;
    } else {
      if (item.memberOnly) continue;
    }
    if (seenLabels.has(item.label)) continue;
    seenLabels.add(item.label);

    const priorityPrefix =
      item.memberOnly ? '0_' : item.kind === CompletionItemKind.Keyword ? '3_' : '2_';

    suggestions.push({
      label: item.label,
      kind: item.kind,
      insertText: item.insertText,
      insertTextRules: item.isSnippet ? CompletionItemInsertTextRule.InsertAsSnippet : undefined,
      detail: item.detail,
      documentation: item.documentation,
      sortText: `${priorityPrefix}${item.label}`,
      range,
    });
  }

  return suggestions;
}
