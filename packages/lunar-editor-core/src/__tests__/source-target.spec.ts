import { findSourceTargetRange, getSourceTargetAtPosition } from '../code/source-target';
import type { CodeEditorRevealTarget } from '../code/types';

const inside = '<p>Same\n  quote</p>';
const outside = '<p id="outside">Same quote</p>';
const source = `<html><head><title>Report</title></head><body><article id="report">${inside}</article>${outside}<img id="image" src="page.png"></body></html>`;

function selectedMarkup(target: CodeEditorRevealTarget) {
  const range = findSourceTargetRange(source, target);
  return range && source.slice(range.from, range.to);
}

test('source lookup scopes normalized text to the matching parent ID, then falls back to path', () => {
  const path = [
    { tagName: 'article', index: 0 },
    { tagName: 'p', index: 0 },
  ];

  expect(selectedMarkup({ targetId: 'report', targetPath: path, targetText: 'Same quote' })).toBe(inside);
  expect(selectedMarkup({ targetId: 'missing', targetPath: path, targetText: 'Same quote' })).toBe(inside);
  expect(selectedMarkup({ targetText: 'Same quote' })).toBe(outside);
});

test('source lookup recovers IDs and body-relative paths for text and void elements', () => {
  expect(getSourceTargetAtPosition(source, source.indexOf('Same quote') + 3)).toEqual({
    targetId: 'outside',
    targetPath: [{ tagName: 'p', index: 1 }],
  });
  const image = getSourceTargetAtPosition(source, source.indexOf('page.png'));
  expect(image).toEqual({ targetId: 'image', targetPath: [{ tagName: 'img', index: 2 }] });
  expect(selectedMarkup(image)).toBe('<img id="image" src="page.png">');
});
