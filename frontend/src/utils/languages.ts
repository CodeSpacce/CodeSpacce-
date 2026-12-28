import type { LanguageDefinition, LanguageId } from '../types/workspace';

export const LANGUAGES: ReadonlyArray<LanguageDefinition> = [
  {
    id: 'c',
    monacoLanguage: 'c',
    name: 'C',
    shortLabel: 'C',
    extension: '.c',
    defaultFileName: 'main.c',
    compilers: ['GCC 14.4.0 (C)'],
    defaultCompiler: 'GCC 14.4.0 (C)',
    starterCode: `#include <stdio.h>

int main(void) {
    printf("Welcome to CodeSpacce!\\n");
    int a = 12, b = 30;
    printf("Sum = %d\\n", a + b);
    return 0;
}
`,
  },
  {
    id: 'cpp',
    monacoLanguage: 'cpp',
    name: 'C++',
    shortLabel: 'C++',
    extension: '.cpp',
    defaultFileName: 'main.cpp',
    compilers: ['G++ 14.4.0 (C++)'],
    defaultCompiler: 'G++ 14.4.0 (C++)',
    starterCode: `#include <iostream>
using namespace std;

int main() {
    cout << "Welcome to CodeSpacce! \\n";
    cout << "Enter two numbers: ";
    int a, b;
    if (!(cin >> a >> b)) {
        cerr << "Please enter two integers in the Input tab before running." << endl;
        return 1;
    }

    long long sum = static_cast<long long>(a) + b;
    cout << "Sum = " << sum << endl;

    return 0;
}
`,
  },
  {
    id: 'python',
    monacoLanguage: 'python',
    name: 'Python',
    shortLabel: 'PY',
    extension: '.py',
    defaultFileName: 'main.py',
    compilers: ['Python 3.13.18'],
    defaultCompiler: 'Python 3.13.18',
    starterCode: `def greet(name: str) -> str:
    return f"Welcome to CodeSpacce, {name}!"

if __name__ == "__main__":
    print(greet("Developer"))
    numbers = [10, 20, 30]
    print(f"Total = {sum(numbers)}")
`,
  },
  {
    id: 'html',
    monacoLanguage: 'html',
    name: 'HTML',
    shortLabel: 'HTML',
    extension: '.html',
    defaultFileName: 'index.html',
    compilers: ['HTML5 Browser Preview'],
    defaultCompiler: 'HTML5 Browser Preview',
    starterCode: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>CodeSpacce Preview</title>
  </head>
  <body>
    <main style="font-family: system-ui, sans-serif; padding: 24px;">
      <h1>Welcome to CodeSpacce</h1>
      <p>Edit this HTML file and click Run to render a local preview.</p>
    </main>
  </body>
</html>
`,
  },
  {
    id: 'css',
    monacoLanguage: 'css',
    name: 'CSS',
    shortLabel: 'CSS',
    extension: '.css',
    defaultFileName: 'styles.css',
    compilers: ['CSS3 Style Engine'],
    defaultCompiler: 'CSS3 Style Engine',
    starterCode: `:root {
  --accent: #1a7b6b;
  --surface: #131a22;
  --text: #e6edf3;
}

.workspace-card {
  background: var(--surface);
  color: var(--text);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-left: 3px solid var(--accent);
  padding: 16px 20px;
}
`,
  },
  {
    id: 'javascript',
    monacoLanguage: 'javascript',
    name: 'JavaScript',
    shortLabel: 'JS',
    extension: '.js',
    defaultFileName: 'script.js',
    compilers: ['Browser JS (ES2023)', 'Node.js v24.24.0 (Compiler API)'],
    defaultCompiler: 'Browser JS (ES2023)',
    starterCode: `function sum(values) {
  return values.reduce((acc, n) => acc + n, 0);
}

console.log("Welcome to CodeSpacce!");
console.log("Sum =", sum([14, 28, 42]));
`,
  },
  {
    id: 'java',
    monacoLanguage: 'java',
    name: 'Java',
    shortLabel: 'JAVA',
    extension: '.java',
    defaultFileName: 'Main.java',
    compilers: ['OpenJDK 21.0.13.1 LTS'],
    defaultCompiler: 'OpenJDK 21.0.13.1 LTS',
    starterCode: `public class Main {
    public static void main(String[] args) {
        System.out.println("Welcome to CodeSpacce!");
        int a = 15, b = 27;
        System.out.println("Sum = " + (a + b));
    }
}
`,
  },
  {
    id: 'php',
    monacoLanguage: 'php',
    name: 'PHP',
    shortLabel: 'PHP',
    extension: '.php',
    defaultFileName: 'main.php',
    compilers: ['PHP 8.4.29 CLI'],
    defaultCompiler: 'PHP 8.4.29 CLI',
    starterCode: `<?php
echo "Welcome to CodeSpacce!\\n";
$values = [10, 20, 12];
echo "Sum = " . array_sum($values) . "\\n";
`,
  },
  {
    id: 'ruby',
    monacoLanguage: 'ruby',
    name: 'Ruby',
    shortLabel: 'RB',
    extension: '.rb',
    defaultFileName: 'main.rb',
    compilers: ['Ruby 3.4.13'],
    defaultCompiler: 'Ruby 3.4.13',
    starterCode: `puts "Welcome to CodeSpacce!"
numbers = [8, 16, 18]
puts "Sum = #{numbers.sum}"
`,
  },
  {
    id: 'go',
    monacoLanguage: 'go',
    name: 'Go',
    shortLabel: 'GO',
    extension: '.go',
    defaultFileName: 'main.go',
    compilers: ['Go 1.26.12'],
    defaultCompiler: 'Go 1.26.12',
    starterCode: `package main

import "fmt"

func main() {
    fmt.Println("Welcome to CodeSpacce!")
    a, b := 14, 28
    fmt.Printf("Sum = %d\\n", a+b)
}
`,
  },
];

export const LANGUAGE_MAP: Record<LanguageId, LanguageDefinition> = LANGUAGES.reduce(
  (acc, lang) => {
    acc[lang.id] = lang;
    return acc;
  },
  {} as Record<LanguageId, LanguageDefinition>
);

export function getLanguageById(languageId: LanguageId): LanguageDefinition {
  return LANGUAGE_MAP[languageId];
}

export function inferLanguageFromFileName(fileName: string): LanguageId | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.cc') || lower.endsWith('.cxx') || lower.endsWith('.hpp')) return 'cpp';
  if (lower.endsWith('.h')) return 'c';
  if (lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.mjs') || lower.endsWith('.cjs') || lower.endsWith('.jsx')) return 'javascript';
  const match = LANGUAGES.find((lang) => lower.endsWith(lang.extension));
  return match ? match.id : null;
}

export function detectLanguageFromFilename(
  fileName: string,
  fallback: LanguageId = 'cpp'
): LanguageId {
  return inferLanguageFromFileName(fileName) ?? fallback;
}

export function normalizeCompilerVersion(
  languageId: LanguageId,
  compilerVersion?: string | null
): string {
  const lang = getLanguageById(languageId);
  if (compilerVersion && lang.compilers.includes(compilerVersion)) {
    return compilerVersion;
  }
  if (languageId === 'javascript' && compilerVersion?.toLowerCase().includes('node')) {
    return 'Node.js v24.24.0 (Compiler API)';
  }
  return lang.defaultCompiler;
}
