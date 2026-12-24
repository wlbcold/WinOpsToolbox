import React, { useEffect, useMemo, useRef } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  toggleComment,
} from '@codemirror/commands';
import {
  autocompletion,
  acceptCompletion,
  closeCompletion,
  completionKeymap,
  completionStatus,
  startCompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import {
  bracketMatching,
  HighlightStyle,
  syntaxHighlighting,
} from '@codemirror/language';
import { sql as cmSql, MySQL, PostgreSQL, SQLite } from '@codemirror/lang-sql';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import type { DbType, TableMeta } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import {
  extractCurrentStatement,
  getSqlSuggestions,
} from './sql-completion/engine';

interface SqlCodeEditorProps {
  value: string;
  dialect: DbType;
  tables: TableMeta[];
  onChange: (value: string) => void;
  onExecuteCurrent: (statement: string) => void;
  onExecuteAll: (sql: string) => void;
  onFormat: () => void;
}

export const SqlCodeEditor: React.FC<SqlCodeEditorProps> = ({
  value,
  dialect,
  tables,
  onChange,
  onExecuteCurrent,
  onExecuteAll,
  onFormat,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const composingRef = useRef(false);

  const theme = useAppStore((s) => s.theme);
  const effectiveMode = useAppStore((s) => s.effectiveMode);

  // Keep latest callbacks/props in refs so CodeMirror doesn't recreate view
  const propsRef = useRef({
    dialect,
    tables,
    onChange,
    onExecuteCurrent,
    onExecuteAll,
    onFormat,
    sqlCaseMode: theme.sqlCaseMode,
    acceptOnEnter: theme.acceptOnEnter,
  });
  propsRef.current = {
    dialect,
    tables,
    onChange,
    onExecuteCurrent,
    onExecuteAll,
    onFormat,
    sqlCaseMode: theme.sqlCaseMode,
    acceptOnEnter: theme.acceptOnEnter,
  };

  const themeComp = useMemo(() => new Compartment(), []);
  const langComp = useMemo(() => new Compartment(), []);

  const buildCmTheme = () => {
    const isDark = effectiveMode === 'dark';
    const editorTheme = EditorView.theme(
      {
        '&': {
          height: '100%',
          backgroundColor: 'var(--bg-editor)',
          color: 'var(--text-primary)',
          fontSize: `${theme.editorFontSize}px`,
        },
        '.cm-content': {
          padding: '12px 0',
          caretColor: 'var(--accent)',
          fontFamily: 'var(--font-mono)',
        },
        '.cm-cursor, .cm-dropCursor': {
          borderLeftColor: 'var(--accent)',
          borderLeftWidth: '2px',
        },
        '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
          backgroundColor: 'var(--accent-soft) !important',
        },
        '.cm-gutters': {
          backgroundColor: 'var(--bg-editor)',
          color: 'var(--text-muted)',
          borderRight: '1px solid var(--border)',
          paddingRight: '4px',
        },
        '.cm-activeLine': {
          backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.035)',
        },
        '.cm-activeLineGutter': {
          backgroundColor: 'transparent',
          color: 'var(--accent)',
          fontWeight: '600',
        },
      },
      { dark: isDark },
    );

    const highlight = HighlightStyle.define([
      { tag: t.keyword, color: theme.colors.accent, fontWeight: '700' },
      { tag: [t.string, t.special(t.string)], color: isDark ? '#34d399' : '#047857' },
      { tag: t.number, color: isDark ? '#fbbf24' : '#b45309' },
      { tag: t.comment, color: isDark ? '#64748b' : '#94a3b8', fontStyle: 'italic' },
      { tag: [t.function(t.variableName), t.standard(t.name)], color: isDark ? '#38bdf8' : '#0369a1' },
      { tag: t.operator, color: isDark ? '#cbd5e1' : '#334155' },
      { tag: [t.bool, t.null], color: isDark ? '#f472b6' : '#be185d', fontWeight: '600' },
    ]);

    return [editorTheme, syntaxHighlighting(highlight)];
  };

  const buildDialect = (d: DbType) =>
    cmSql({
      dialect: d === 'mysql' || d === 'clickhouse' ? MySQL : d === 'postgres' ? PostgreSQL : SQLite,
    });

  useEffect(() => {
    if (!containerRef.current) return;

    const customCompletionSource = (context: CompletionContext): CompletionResult | null => {
      if (composingRef.current) return null;
      const doc = context.state.doc.toString();
      const { from, options } = getSqlSuggestions({
        sql: doc,
        cursor: context.pos,
        dialect: propsRef.current.dialect,
        tables: propsRef.current.tables,
        caseMode: propsRef.current.sqlCaseMode,
        explicit: context.explicit,
      });
      if (options.length === 0) return null;

      return {
        from,
        // Disable CM's internal fuzzy reorder so our clause-aware ranking stays exact (`fr` -> `FROM` #1)
        filter: false,
        options: options.map((opt) => ({
          label: opt.label,
          apply: opt.apply,
          type:
            opt.kind === 'keyword'
              ? 'keyword'
              : opt.kind === 'table'
                ? 'class'
                : opt.kind === 'column'
                  ? 'property'
                  : opt.kind === 'function'
                    ? 'function'
                    : 'text',
          detail: opt.detail,
          info: opt.info,
          boost: opt.boost,
        })),
      };
    };

    const sqlKeymap = keymap.of([
      {
        key: 'Tab',
        run: (view) => {
          if (composingRef.current) return false;
          if (completionStatus(view.state) === 'active') {
            return acceptCompletion(view);
          }
          return false;
        },
      },
      {
        key: 'Enter',
        run: (view) => {
          if (composingRef.current) return false;
          if (completionStatus(view.state) === 'active' && propsRef.current.acceptOnEnter) {
            return acceptCompletion(view);
          }
          return false;
        },
      },
      {
        key: 'Ctrl-Enter',
        run: (view) => {
          const sel = view.state.selection.main;
          if (!sel.empty) {
            propsRef.current.onExecuteCurrent(view.state.sliceDoc(sel.from, sel.to));
          } else {
            const stmt = extractCurrentStatement(view.state.doc.toString(), sel.head).statement.trim();
            if (stmt) propsRef.current.onExecuteCurrent(stmt);
          }
          return true;
        },
      },
      {
        key: 'Ctrl-Shift-Enter',
        run: (view) => {
          const sel = view.state.selection.main;
          propsRef.current.onExecuteAll(
            sel.empty ? view.state.doc.toString() : view.state.sliceDoc(sel.from, sel.to),
          );
          return true;
        },
      },
      {
        key: 'F5',
        run: (view) => {
          const sel = view.state.selection.main;
          propsRef.current.onExecuteAll(
            sel.empty ? view.state.doc.toString() : view.state.sliceDoc(sel.from, sel.to),
          );
          return true;
        },
      },
      {
        key: 'Ctrl-Shift-f',
        run: () => {
          propsRef.current.onFormat();
          return true;
        },
      },
      {
        key: 'Alt-/',
        run: (view) => startCompletion(view),
      },
      {
        key: 'Ctrl-/',
        run: toggleComment,
      },
      {
        key: 'Escape',
        run: closeCompletion,
      },
    ]);

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        bracketMatching(),
        highlightSelectionMatches(),
        history(),
        cmPlaceholder('输入 SQL，例如输入 fr 提示 FROM，按 Tab 补全；Ctrl+Enter 执行当前语句'),
        langComp.of(buildDialect(dialect)),
        autocompletion({
          override: [customCompletionSource],
          activateOnTyping: true,
          activateOnTypingDelay: 35,
          defaultKeymap: false,
          maxRenderedOptions: 40,
          icons: true,
          selectOnOpen: true,
        }),
        sqlKeymap,
        keymap.of([...completionKeymap, indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        themeComp.of(buildCmTheme()),
        EditorView.domEventHandlers({
          compositionstart: () => {
            composingRef.current = true;
          },
          compositionend: () => {
            composingRef.current = false;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            propsRef.current.onChange(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: containerRef.current });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Intentionally initialize once and reconfigure via compartments
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external value changes (e.g., switching draft tab or format)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (value !== current) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  // Reconfigure theme live when user changes colors/mode/font size
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeComp.reconfigure(buildCmTheme()),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, effectiveMode]);

  // Reconfigure SQL dialect
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langComp.reconfigure(buildDialect(dialect)),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialect]);

  return <div ref={containerRef} className="h-full w-full overflow-hidden" />;
};
