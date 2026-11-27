import { autocompletion, closeBrackets } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, foldGutter, foldKeymap, foldedRanges, indentOnInput, syntaxHighlighting, unfoldEffect } from '@codemirror/language';
import { html } from '@codemirror/lang-html';
import { json } from '@codemirror/lang-json';
import { xml } from '@codemirror/lang-xml';
import { MergeView } from '@codemirror/merge';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, Extension, Transaction } from '@codemirror/state';
import { EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection, type ViewUpdate } from '@codemirror/view';
import { formatter } from './formatter';
import { minifyXml } from './formatter-util';
import { findSourceTargetRange, getSourceTargetAtPosition } from './source-target';
import type { CodeEditorOption, CodeEditorRevealTarget } from './types';
import { codeMirrorTheme, readonlyTheme } from './theme/index';

export class CodeEditor {
  private diffContainerELe: HTMLElement;
  private option: CodeEditorOption;
  private readonly: boolean = false;
  private originalXml!: string;
  private changed = false;
  private formatVersion = 0;
  private userSelectionVersion = 0;
  private readonlyCompartment = new Compartment();
  private languageCompartment = new Compartment();
  private lineWrappingCompartment = new Compartment();
  private wrapLines = false;
  private mergeView?: MergeView;
  public codeEditor!: EditorView;

  constructor(containerELe: HTMLElement, diffContainerELe: HTMLElement, option: CodeEditorOption) {
    this.diffContainerELe = diffContainerELe;
    this.option = option;
    this.readonly = option.readonly;
    this.init(containerELe, option);
  }

  private init(containerELe: HTMLElement, option: CodeEditorOption) {
    const value = option.content || '';
    this.originalXml = value;
    this.codeEditor = new EditorView({
      state: this.createState(value),
      parent: containerELe,
    });

    if (option.format) {
      this.scheduleFormatDocument();
    }

    if (option.isShowDiff) {
      this.scheduleDiff();
    }
  }

  private createState(value: string, selection?: { anchor: number; head: number }) {
    return EditorState.create({
      doc: value,
      selection,
      extensions: this.createExtensions(false),
    });
  }

  private createExtensions(readonlyOriginal: boolean): Extension[] {
    const readonly = readonlyOriginal || this.readonly;

    return [
      lineNumbers(),
      foldGutter(),
      highlightSpecialChars(),
      history(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      highlightSelectionMatches(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      EditorView.domEventHandlers({
        keydown: event => {
          if (event.isComposing || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.key.toLowerCase() !== 'z') {
            return false;
          }
          if (!event.repeat) this.toggleLineWrapping();
          return true;
        },
      }),
      keymap.of([
        {
          key: 'Shift-Alt-f',
          run: () => {
            if (readonly) {
              return false;
            }

            void this.formatDocument(undefined, { markClean: false });
            return true;
          },
        },
        indentWithTab,
        ...defaultKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...searchKeymap,
      ]),
      this.languageCompartment.of(this.getLanguageExtension()),
      this.lineWrappingCompartment.of(this.wrapLines ? EditorView.lineWrapping : []),
      this.readonlyCompartment.of([EditorState.readOnly.of(readonly), EditorView.editable.of(!readonly), readonly ? readonlyTheme : []]),
      codeMirrorTheme,
      EditorView.updateListener.of(update => {
        if (!readonlyOriginal && update.docChanged) {
          this.changed = update.state.doc.toString() !== this.originalXml;
        }
        if (!readonlyOriginal && update.selectionSet && this.isUserSelectionUpdate(update)) {
          this.userSelectionVersion += 1;
        }
      }),
    ];
  }

  private isUserSelectionUpdate(update: ViewUpdate) {
    return update.transactions.some(transaction => {
      const userEvent = transaction.annotation(Transaction.userEvent);
      return typeof userEvent === 'string' && userEvent.startsWith('select');
    });
  }

  private getLanguageExtension() {
    switch (this.option.language || 'xml') {
      case 'html':
        return html({ autoCloseTags: true, matchClosingTags: true });
      case 'json':
        return json();
      case 'xml':
      case 'xml-lite':
      default:
        return xml();
    }
  }

  setLanguage(language: string) {
    if (this.option.language === language) return;
    this.option.language = language;
    this.formatVersion++;
    for (const view of [this.codeEditor, this.mergeView?.a, this.mergeView?.b]) {
      view?.dispatch({
        effects: this.languageCompartment.reconfigure(this.getLanguageExtension()),
      });
    }
  }

  private toggleLineWrapping() {
    this.wrapLines = !this.wrapLines;
    const effects = this.lineWrappingCompartment.reconfigure(this.wrapLines ? EditorView.lineWrapping : []);
    for (const view of [this.codeEditor, this.mergeView?.a, this.mergeView?.b]) {
      view?.dispatch({ effects });
    }
  }

  private getActiveValue() {
    return this.mergeView?.b.state.doc.toString() ?? this.codeEditor?.state.doc.toString() ?? this.option.content ?? '';
  }

  private getActiveEditorView() {
    return this.mergeView?.b ?? this.codeEditor;
  }

  private replaceEditorValue(view: EditorView, value: string) {
    const currentValue = view.state.doc.toString();
    if (currentValue === value) {
      return;
    }

    view.dispatch({
      changes: {
        from: 0,
        to: view.state.doc.length,
        insert: value,
      },
    });
  }

  async setValue(value: string) {
    const nextValue = value || '';

    this.option.content = nextValue;
    this.originalXml = nextValue;
    this.changed = false;
    this.userSelectionVersion = 0;

    if (this.codeEditor) {
      if (this.codeEditor.state.doc.toString() !== nextValue) {
        this.codeEditor.setState(this.createState(nextValue));
      }
    }

    if (this.mergeView) {
      this.rebuildMergeView(nextValue);
    }

    if (this.option.format) {
      this.scheduleFormatDocument();
    }

    if (this.option.isShowDiff) {
      this.scheduleDiff();
    }
  }

  toggleReadonly(readonly: boolean) {
    this.readonly = readonly;
    this.option.readonly = readonly;
    this.codeEditor?.dispatch({
      effects: this.readonlyCompartment.reconfigure([EditorState.readOnly.of(readonly), EditorView.editable.of(!readonly), readonly ? readonlyTheme : []]),
    });

    if (this.mergeView) {
      this.rebuildMergeView(this.getActiveValue());
    }
  }

  async layout() {
    this.codeEditor?.requestMeasure();
    this.mergeView?.a.requestMeasure();
    this.mergeView?.b.requestMeasure();
  }

  private unfoldRangesOverlappingSelection(view: EditorView, from: number, to: number) {
    const effects: ReturnType<typeof unfoldEffect.of>[] = [];
    foldedRanges(view.state).between(0, view.state.doc.length, (foldFrom, foldTo) => {
      const overlapsSelection = foldFrom <= to && foldTo >= from;
      if (overlapsSelection) {
        effects.push(unfoldEffect.of({ from: foldFrom, to: foldTo }));
      }
    });

    if (effects.length > 0) {
      view.dispatch({ effects });
    }
  }

  private revealRange(view: EditorView, range: { from: number; to: number }) {
    this.unfoldRangesOverlappingSelection(view, range.from, range.to);
    view.dispatch({
      selection: {
        anchor: range.from,
        head: range.to,
      },
      effects: EditorView.scrollIntoView(range.from, { y: 'center' }),
    });
    view.focus();
  }

  getCurrentRevealTarget(): CodeEditorRevealTarget {
    const view = this.getActiveEditorView();
    if (!view) {
      return {};
    }

    const selection = view.state.selection.main;
    const selectedText = selection.empty
      ? ''
      : view.state.doc
          .sliceString(selection.from, selection.to)
          .replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
    return {
      ...getSourceTargetAtPosition(view.state.doc.toString(), selection.head),
      targetText: selectedText || undefined,
    };
  }

  getUserSelectionVersion() {
    return this.userSelectionVersion;
  }

  revealTarget(target: CodeEditorRevealTarget) {
    const view = this.getActiveEditorView();
    if (!view || !target) {
      return false;
    }
    const range = findSourceTargetRange(view.state.doc.toString(), target);
    if (!range) {
      return false;
    }
    this.revealRange(view, range);
    return true;
  }

  diff() {
    if (!this.diffContainerELe) {
      return;
    }

    this.option.isShowDiff = true;
    this.rebuildMergeView(this.getActiveValue());
    void this.layout();
  }

  hideDiff() {
    this.option.isShowDiff = false;
    if (this.mergeView) {
      this.replaceEditorValue(this.codeEditor, this.mergeView.b.state.doc.toString());
      this.mergeView.destroy();
      this.mergeView = undefined;
      this.diffContainerELe.replaceChildren();
    }
  }

  isChanged() {
    return this.changed;
  }

  markClean() {
    this.originalXml = this.getActiveValue();
    this.option.content = this.originalXml;
    this.changed = false;
  }

  resetHistory() {
    const value = this.getActiveValue();
    const selection = this.getActiveEditorView()?.state.selection.main;
    this.originalXml = value;
    this.option.content = value;
    this.changed = false;
    this.codeEditor?.setState(
      this.createState(
        value,
        selection
          ? {
              anchor: Math.min(selection.anchor, value.length),
              head: Math.min(selection.head, value.length),
            }
          : undefined,
      ),
    );
    if (this.mergeView) {
      this.rebuildMergeView(value);
    }
  }

  dispose() {
    this.formatVersion++;
    this.mergeView?.destroy();
    this.mergeView = undefined;
    this.codeEditor?.destroy();
  }

  private rebuildMergeView(modifiedValue: string) {
    this.mergeView?.destroy();
    this.diffContainerELe.replaceChildren();

    this.mergeView = new MergeView({
      a: {
        doc: this.originalXml,
        extensions: this.createExtensions(true),
      },
      b: {
        doc: modifiedValue,
        extensions: [
          ...this.createExtensions(false),
          EditorView.updateListener.of(update => {
            if (!update.docChanged) {
              return;
            }

            this.changed = update.state.doc.toString() !== this.originalXml;
          }),
        ],
      },
      parent: this.diffContainerELe,
      revertControls: 'a-to-b',
      diffConfig: {
        scanLimit: 1000,
        timeout: 750,
      },
    });
  }

  private scheduleDiff() {
    window.setTimeout(() => {
      this.diff();
    }, 0);
  }

  private scheduleFormatDocument() {
    const version = ++this.formatVersion;

    window.setTimeout(() => {
      void this.formatDocument(version, { markClean: true });
    }, 0);
  }

  async formatDocument(version = ++this.formatVersion, options: { markClean?: boolean } = {}) {
    if (!this.codeEditor) {
      return;
    }

    const value = this.getActiveValue();
    const formatted = await formatter.formatXml(value);
    if (version !== this.formatVersion || this.getActiveValue() !== value) {
      return;
    }

    if (formatted !== value) {
      this.replaceEditorValue(this.codeEditor, formatted);
      if (this.mergeView) {
        this.rebuildMergeView(formatted);
      }
      this.option.content = formatted;
      if (options.markClean) {
        this.originalXml = formatted;
        this.changed = false;
      } else {
        this.changed = formatted !== this.originalXml;
      }
    }
  }

  async getValue(minify = true) {
    let value = this.getActiveValue();
    if (minify) {
      value = minifyXml(value);
    }
    return value;
  }
}
