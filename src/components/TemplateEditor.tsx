import React, { useEffect, useRef } from 'react';
import { Trash2 } from 'lucide-react';
import {
  TOKEN_DEFINITIONS,
  TOKEN_DEF_MAP,
  TemplatePart,
  TokenKey,
  normalizeTemplate,
} from '../core/generator';
import { UI_TEXT } from '../config/uiText';

interface TemplateEditorProps {
  value: TemplatePart[];
  onChange: (next: TemplatePart[]) => void;
}

function serializeKey(parts: TemplatePart[]): string {
  return JSON.stringify(normalizeTemplate(parts));
}

function createTokenSpanElement(key: TokenKey): HTMLSpanElement {
  const def = TOKEN_DEF_MAP[key];
  const span = document.createElement('span');
  span.setAttribute('contenteditable', 'false');
  span.setAttribute('data-token', key);
  span.className = `tpl-token ${def.colorClass}`;
  span.textContent = def.label;
  return span;
}

function parseDomToTemplate(root: HTMLElement): TemplatePart[] {
  const parts: TemplatePart[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      // Preserve consecutive spaces (convert NBSP -> ASCII space), strip zero-width & newlines
      const raw = (node.textContent ?? '')
        .replace(/\u200B/g, '')
        .replace(/\u00A0/g, ' ')
        .replace(/[\r\n]/g, '');
      if (raw.length > 0) {
        parts.push({ kind: 'text', value: raw });
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;

    const tokenAttr = el.getAttribute('data-token') as TokenKey | null;
    if (tokenAttr && tokenAttr in TOKEN_DEF_MAP) {
      parts.push({ kind: 'token', key: tokenAttr });
      return;
    }

    // Template editor does not accept line breaks (<br>)
    if (el.tagName === 'BR') {
      return;
    }

    el.childNodes.forEach((child) => walk(child));
  };

  root.childNodes.forEach((child) => walk(child));
  return normalizeTemplate(parts);
}

export const TemplateEditor: React.FC<TemplateEditorProps> = ({ value, onChange }) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const lastSyncedKeyRef = useRef<string>('');

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const incomingKey = serializeKey(value);
    if (incomingKey === lastSyncedKeyRef.current) return;

    el.innerHTML = '';
    for (const part of value) {
      if (part.kind === 'text') {
        el.appendChild(document.createTextNode(part.value));
      } else {
        el.appendChild(createTokenSpanElement(part.key));
      }
    }
    lastSyncedKeyRef.current = incomingKey;
  }, [value]);

  const emitChange = () => {
    const el = editorRef.current;
    if (!el) return;
    const parsed = parseDomToTemplate(el);
    lastSyncedKeyRef.current = serializeKey(parsed);
    onChange(parsed);
  };

  const saveSelection = () => {
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
  };

  const insertToken = (key: TokenKey) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();

    const sel = window.getSelection();
    if (!sel) return;

    let range: Range;
    if (sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      range = sel.getRangeAt(0);
    } else if (
      savedRangeRef.current &&
      el.contains(savedRangeRef.current.commonAncestorContainer)
    ) {
      range = savedRangeRef.current.cloneRange();
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }

    range.deleteContents();
    const span = createTokenSpanElement(key);
    range.insertNode(span);

    const afterRange = document.createRange();
    afterRange.setStartAfter(span);
    afterRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(afterRange);
    savedRangeRef.current = afterRange.cloneRange();

    emitChange();
  };

  const handleClear = () => {
    const el = editorRef.current;
    if (el) {
      el.innerHTML = '';
      el.focus();
    }
    lastSyncedKeyRef.current = serializeKey([]);
    onChange([]);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    // Preserve spaces, strip line breaks
    const plain = e.clipboardData
      .getData('text/plain')
      .replace(/\u00A0/g, ' ')
      .replace(/[\r\n]+/g, '');
    if (!plain) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(plain);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    emitChange();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Allow Ctrl+Enter to bubble up to global generate shortcut
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      return;
    }
    // Block plain Enter in template editor so newlines are never inserted
    if (e.key === 'Enter') {
      e.preventDefault();
      return;
    }
  };

  return (
    <div className="template-editor-wrap">
      <div className="token-toolbar">
        <div className="token-btn-group">
          {TOKEN_DEFINITIONS.map((def) => (
            <button
              key={def.key}
              type="button"
              className={`token-insert-btn ${def.colorClass}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertToken(def.key)}
            >
              <span className="token-insert-key">{UI_TEXT.tokens[def.key].insertText}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="token-clear-btn"
          title={UI_TEXT.config.clearTemplateTitle}
          onClick={handleClear}
        >
          <Trash2 size={12} />
        </button>
      </div>

      <div
        ref={editorRef}
        className="token-editor-surface"
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        role="textbox"
        aria-multiline="false"
        aria-label={UI_TEXT.config.templateLabel}
        data-placeholder={UI_TEXT.config.templatePlaceholder}
        onInput={emitChange}
        onKeyUp={saveSelection}
        onMouseUp={saveSelection}
        onBlur={saveSelection}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
      />
    </div>
  );
};
