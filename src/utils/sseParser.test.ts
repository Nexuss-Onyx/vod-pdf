import test from 'node:test';
import assert from 'node:assert/strict';
import { createSseBufferParser } from './sseParser.ts';

test('createSseBufferParser parses chunked SSE events, comments, CRLF, and trailing flush', () => {
  const parser = createSseBufferParser();

  assert.deepEqual(parser.push(': ping\n\n'), []);
  assert.deepEqual(parser.push('event: text_delta\nda'), []);

  const frames = parser.push('ta: {"delta":"Hello "}\r\n\r\nevent: text_delta\ndata: {"delta":"world"}\n\n');
  assert.deepEqual(frames, [
    { event: 'text_delta', data: '{"delta":"Hello "}' },
    { event: 'text_delta', data: '{"delta":"world"}' },
  ]);

  assert.deepEqual(parser.push('event: done\ndata: {"ok":true}'), []);
  assert.deepEqual(parser.flush(), [{ event: 'done', data: '{"ok":true}' }]);
});

test('createSseBufferParser joins multi-line data fields cleanly', () => {
  const parser = createSseBufferParser();
  const frames = parser.push('event: message\ndata: line1\ndata: line2\n\n');
  assert.deepEqual(frames, [{ event: 'message', data: 'line1\nline2' }]);
});
