import type { CodeEditorRevealTarget, HtmlElementPathItem } from './types';

const VOID_HTML_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function findNormalizedTextRange(value: string, query: string, scope: { from: number; to: number } = { from: 0, to: value.length }) {
  const sourceMap: number[] = [];
  let normalized = '';
  let previousWasWhitespace = false;

  for (let index = scope.from; index < scope.to; index++) {
    const character = value[index];
    if (/\s/.test(character)) {
      if (!previousWasWhitespace) {
        normalized += ' ';
        sourceMap.push(index);
        previousWasWhitespace = true;
      }
      continue;
    }

    normalized += character;
    sourceMap.push(index);
    previousWasWhitespace = false;
  }

  const normalizedQuery = query.replace(/\s+/g, ' ').trim();
  const start = normalized.indexOf(normalizedQuery);
  if (start < 0) {
    return undefined;
  }

  const end = start + normalizedQuery.length - 1;
  return {
    from: sourceMap[start],
    to: sourceMap[end] + 1,
  };
}

function findTextRange(value: string, text: string, scope: { from: number; to: number } = { from: 0, to: value.length }) {
  const query = text.trim();
  if (!query || scope.from >= scope.to) {
    return undefined;
  }

  const index = value.indexOf(query, scope.from);
  if (index >= scope.from && index + query.length <= scope.to) {
    return { from: index, to: index + query.length };
  }

  return findNormalizedTextRange(value, query, scope);
}

function findTextParentElementRange(value: string, text: string, scope: { from: number; to: number } = { from: 0, to: value.length }) {
  const textRange = findTextRange(value, text, scope);
  if (!textRange) {
    return undefined;
  }

  const target = getSourceTargetAtPosition(value, textRange.from);
  const targetPath = target.targetPath;
  if (!targetPath?.length) {
    return textRange;
  }

  const elementRange = findHtmlElementPathRange(value, targetPath);
  if (!elementRange || elementRange.from < scope.from || elementRange.to > scope.to) {
    return textRange;
  }

  return elementRange;
}

function getBodyContentRange(value: string) {
  const bodyOpenMatch = /<body\b[^>]*>/i.exec(value);
  if (!bodyOpenMatch || bodyOpenMatch.index === undefined) {
    return { from: 0, to: value.length };
  }

  const from = bodyOpenMatch.index + bodyOpenMatch[0].length;
  const bodyCloseIndex = value.toLowerCase().lastIndexOf('</body>');
  return {
    from,
    to: bodyCloseIndex > from ? bodyCloseIndex : value.length,
  };
}

function pathMatches(left: HtmlElementPathItem[], right: HtmlElementPathItem[]) {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((item, index) => {
    const target = right[index];
    return item.tagName === target.tagName && item.index === target.index;
  });
}

function findHtmlElementPathRange(value: string, targetPath: HtmlElementPathItem[]) {
  if (targetPath.length === 0) {
    return undefined;
  }

  const scanRange = getBodyContentRange(value);
  const tagPattern = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<\/?([a-zA-Z][\w:-]*)\b[^>]*>/g;
  const stack: Array<{
    childIndex: number;
    from: number;
    path: HtmlElementPathItem[];
    tagName: string;
  }> = [{ childIndex: 0, from: 0, path: [], tagName: '' }];

  tagPattern.lastIndex = scanRange.from;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(value)) && match.index < scanRange.to) {
    const tagText = match[0];
    if (!match[1] || tagText.startsWith('<!--') || tagText.startsWith('<!') || tagText.startsWith('<?')) {
      continue;
    }

    const tagName = match[1].toLowerCase();
    const isClosingTag = /^<\s*\//.test(tagText);
    if (isClosingTag) {
      while (stack.length > 1) {
        const frame = stack.pop();
        if (frame && pathMatches(frame.path, targetPath)) {
          return {
            from: frame.from,
            to: match.index + tagText.length,
          };
        }
        if (frame?.tagName === tagName) {
          break;
        }
      }
      continue;
    }

    const parent = stack[stack.length - 1];
    const path = [...parent.path, { tagName, index: parent.childIndex }];
    parent.childIndex += 1;

    const isSelfClosingTag = /\/\s*>$/.test(tagText) || VOID_HTML_TAGS.has(tagName);
    if (pathMatches(path, targetPath) && isSelfClosingTag) {
      return {
        from: match.index,
        to: match.index + tagText.length,
      };
    }

    if (!isSelfClosingTag) {
      stack.push({
        childIndex: 0,
        from: match.index,
        path,
        tagName,
      });
    }
  }

  return undefined;
}

function findHtmlElementIdRange(value: string, id: string) {
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const idPattern = new RegExp(`\\sid\\s*=\\s*(["'])${escapedId}\\1`, 'i');
  const match = idPattern.exec(value);
  if (!match || match.index === undefined) {
    return undefined;
  }

  const target = getSourceTargetAtPosition(value, match.index + 1);
  if (target.targetPath?.length) {
    const elementRange = findHtmlElementPathRange(value, target.targetPath);
    if (elementRange) {
      return {
        ...elementRange,
        tagName: target.targetPath.at(-1)?.tagName,
      };
    }
  }

  const tagStart = value.lastIndexOf('<', match.index);
  const tagEnd = value.indexOf('>', match.index);
  if (tagStart < 0 || tagEnd < tagStart) {
    return undefined;
  }

  const tagName = /^<\s*([a-zA-Z][\w:-]*)/.exec(value.slice(tagStart, tagEnd + 1))?.[1]?.toLowerCase();
  return { from: tagStart, to: tagEnd + 1, tagName };
}

export function getSourceTargetAtPosition(value: string, position: number): CodeEditorRevealTarget {
  const scanRange = getBodyContentRange(value);
  const tagPattern = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<\/?([a-zA-Z][\w:-]*)\b([^>]*)>/g;
  const stack: Array<{
    childIndex: number;
    from: number;
    path: HtmlElementPathItem[];
    tagName: string;
    tagText: string;
  }> = [{ childIndex: 0, from: 0, path: [], tagName: '', tagText: '' }];

  tagPattern.lastIndex = scanRange.from;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(value)) && match.index < scanRange.to) {
    if (match.index > position) {
      const frame = stack.length > 1 ? stack[stack.length - 1] : undefined;
      if (!frame) {
        return {};
      }
      const id = /\sid\s*=\s*["']([^"']+)["']/i.exec(frame.tagText)?.[1];
      return {
        targetId: id,
        targetPath: frame.path,
      };
    }

    const tagText = match[0];
    if (!match[1] || tagText.startsWith('<!--') || tagText.startsWith('<!') || tagText.startsWith('<?')) {
      continue;
    }

    const tagName = match[1].toLowerCase();
    const isClosingTag = /^<\s*\//.test(tagText);
    const tagEnd = match.index + tagText.length;
    if (isClosingTag) {
      if (position >= match.index && position <= tagEnd) {
        const frame = stack.length > 1 ? stack[stack.length - 1] : undefined;
        if (!frame) {
          return {};
        }
        const id = /\sid\s*=\s*["']([^"']+)["']/i.exec(frame.tagText)?.[1];
        return {
          targetId: id,
          targetPath: frame.path,
        };
      }

      while (stack.length > 1) {
        const frame = stack.pop();
        if (frame?.tagName === tagName) {
          break;
        }
      }
      continue;
    }

    const parent = stack[stack.length - 1];
    const path = [...parent.path, { tagName, index: parent.childIndex }];
    parent.childIndex += 1;
    const id = /\sid\s*=\s*["']([^"']+)["']/i.exec(tagText)?.[1];

    if (position >= match.index && position <= tagEnd) {
      return {
        targetId: id,
        targetPath: path,
      };
    }

    const isSelfClosingTag = /\/\s*>$/.test(tagText) || VOID_HTML_TAGS.has(tagName);
    if (!isSelfClosingTag) {
      stack.push({
        childIndex: 0,
        from: match.index,
        path,
        tagName,
        tagText,
      });
    }
  }

  const frame = stack.length > 1 ? stack[stack.length - 1] : undefined;
  if (!frame) {
    return {};
  }

  const id = /\sid\s*=\s*["']([^"']+)["']/i.exec(frame.tagText)?.[1];
  return {
    targetId: id,
    targetPath: frame.path,
  };
}

/** Resolve a source target by ID, then path, then text. */
export function findSourceTargetRange(value: string, target: CodeEditorRevealTarget) {
  const { targetId, targetPath, targetText } = target;
  if (targetId) {
    const element = findHtmlElementIdRange(value, targetId);
    if (element) {
      const clickedTagName = targetPath?.at(-1)?.tagName;
      const idIsExactClickedNode = Boolean(clickedTagName && clickedTagName === element.tagName);
      const range = !targetText || !targetPath?.length || idIsExactClickedNode ? element : findTextParentElementRange(value, targetText, element);
      if (range) return range;
    }
  }

  if (targetPath?.length) {
    const element = findHtmlElementPathRange(value, targetPath);
    if (element) {
      const range = targetText ? findTextParentElementRange(value, targetText, element) : element;
      if (range) return range;
    }
  }

  return targetText ? findTextParentElementRange(value, targetText) : undefined;
}
