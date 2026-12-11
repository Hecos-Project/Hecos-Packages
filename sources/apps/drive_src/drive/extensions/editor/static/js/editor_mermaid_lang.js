/**
 * editor_mermaid_lang.js
 * Monaco 'mermaid' language configuration, Monarch tokenizer, templates & snippets.
 */
(function (global) {
  'use strict';

  let _langRegistered = false;

  const TEMPLATES = {
    flowchart: `flowchart TD\n    A([Start]) --> B{Condition?}\n    B -->|Yes| C[Process Task]\n    B -->|No| D[Alternative Path]\n    C --> E([Done])\n    D --> E`,
    sequence: `sequenceDiagram\n    autonumber\n    actor User\n    participant UI as Hecos WebUI\n    participant API as Core Backend\n    User->>UI: Send prompt\n    UI->>API: POST /api/chat\n    API-->>UI: Stream response\n    UI-->>User: Render Mermaid diagram`,
    class: `classDiagram\n    class HecosPlugin {\n        +String tag\n        +String version\n        +status() dict\n    }\n    class MermaidExtension {\n        +renderSvg(source) str\n        +exportPng() blob\n    }\n    HecosPlugin <|-- MermaidExtension`,
    state: `stateDiagram-v2\n    [*] --> Idle\n    Idle --> Editing: Open .mmd file\n    Editing --> Rendered: Valid syntax\n    Editing --> Warning: Syntax incomplete\n    Warning --> Rendered: Fixed\n    Rendered --> [*]`,
    er: `erDiagram\n    PACKAGE ||--o{ INSTALLED_FILE : tracks\n    PACKAGE {\n        string id PK\n        string version\n        string status\n    }\n    INSTALLED_FILE {\n        int id PK\n        string pkg_id FK\n        string filepath\n    }`,
    gantt: `gantt\n    title Project Roadmap\n    dateFormat YYYY-MM-DD\n    section Architecture\n    Core Extension     :done, a1, 2026-12-01, 2d\n    Monaco Integration :active, a2, after a1, 3d\n    section Verification\n    End-to-End Tests   :a3, after a2, 2d`,
    mindmap: `mindmap\n  root((Hecos Mermaid))\n    Chat AI\n      Streaming Cache\n      SVG / PNG Export\n    Document Reader\n      Markdown Preview\n      Standalone .mmd\n    Monaco IDE\n      Syntax Highlight\n      Live Split Preview`,
  };

  function registerLanguage(monaco) {
    if (_langRegistered || !monaco || !monaco.languages) return;
    _langRegistered = true;

    const existing = (monaco.languages.getLanguages?.() || []).some((l) => l.id === 'mermaid');
    if (!existing) {
      monaco.languages.register({
        id: 'mermaid',
        extensions: ['.mmd', '.mermaid'],
        aliases: ['Mermaid', 'mermaid'],
      });
    }

    monaco.languages.setLanguageConfiguration('mermaid', {
      comments: { lineComment: '%%' },
      brackets: [
        ['{', '}'],
        ['[', ']'],
        ['(', ')'],
      ],
      autoClosingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
      ],
      surroundingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
      ],
    });

    monaco.languages.setMonarchTokensProvider('mermaid', {
      defaultToken: '',
      tokenPostfix: '.mermaid',
      keywords: [
        'flowchart', 'graph', 'sequenceDiagram', 'classDiagram', 'stateDiagram', 'stateDiagram-v2',
        'erDiagram', 'gantt', 'pie', 'gitGraph', 'mindmap', 'timeline', 'journey',
        'quadrantChart', 'requirementDiagram', 'xychart-beta', 'sankey-beta', 'block-beta',
        'architecture-beta', 'kanban', 'packet-beta',
        'TD', 'TB', 'BT', 'LR', 'RL',
        'subgraph', 'end', 'direction', 'participant', 'actor', 'activate', 'deactivate',
        'loop', 'alt', 'else', 'opt', 'par', 'and', 'critical', 'option', 'break', 'rect',
        'note', 'over', 'right of', 'left of', 'section', 'title', 'dateFormat', 'axisFormat',
        'excludes', 'includes', 'todayMarker', 'class', 'classDef', 'style', 'linkStyle', 'click',
        'state', 'autonumber', 'box', 'link', 'callback', 'accTitle', 'accDescr',
        'commit', 'branch', 'checkout', 'merge', 'cherry-pick', 'tag',
        'done', 'active', 'crit', 'milestone', 'after',
      ],
      tokenizer: {
        root: [
          [/%%\{[\s\S]*?\}%%/, 'comment'],
          [/%%.*$/, 'comment'],
          [/"([^"\\]|\\.)*"/, 'string'],
          [/'([^'\\]|\\.)*'/, 'string'],
          [/`[^`]*`/, 'string'],
          [/(\-\-\>|\-\.\-\>|\=\=\>|\-\-[ox]|<<?\-\->>?|\-\->>?|\|\|\-\-o\{|\}o\-\-\|\||\|o\-\-o\|)/, 'operator'],
          [/(\-\-\-|\=\=\=|\-\.\-|\:\:\:|-->)/, 'operator'],
          [/[\[\]{}()]/, '@brackets'],
          [/\b\d+(\.\d+)?\b/, 'number'],
          [/[A-Za-z_][A-Za-z0-9_-]*/, {
            cases: {
              '@keywords': 'keyword',
              '@default': 'identifier',
            },
          }],
        ],
      },
    });

    monaco.languages.registerCompletionItemProvider('mermaid', {
      provideCompletionItems: (model, position) => {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const items = Object.entries(TEMPLATES).map(([k, snippet]) => ({
          label: `mermaid:${k}`,
          kind: monaco.languages.CompletionItemKind.Snippet,
          documentation: `Insert ${k} Mermaid diagram template`,
          insertText: snippet,
          range,
        }));
        ['flowchart TD', 'sequenceDiagram', 'classDiagram', 'stateDiagram-v2', 'erDiagram', 'gantt', 'mindmap', 'subgraph ', 'classDef '].forEach((kw) => {
          items.push({
            label: kw,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: kw,
            range,
          });
        });
        return { suggestions: items };
      },
    });
  }

  global._HecosMermaidLang = {
    TEMPLATES,
    registerLanguage,
  };
})(window);
