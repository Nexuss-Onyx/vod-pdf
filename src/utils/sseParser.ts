export interface SseFrame {
  event: string;
  data: string;
}

/**
 * Incremental Server-Sent Events (SSE) frame parser.
 * Handles arbitrary chunk boundaries, CRLF/LF newlines, multi-line data fields,
 * and heartbeat comment lines (`: ping`).
 */
export function createSseBufferParser() {
  let buffer = '';

  const parseFrame = (rawFrame: string): SseFrame | null => {
    const lines = rawFrame.split(/\r?\n/);
    let event = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(':')) {
        continue;
      }
      if (line.startsWith('event:')) {
        event = line.slice(6).trim() || 'message';
      } else if (line.startsWith('data:')) {
        const value = line.slice(5);
        dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
      }
    }

    if (dataLines.length === 0) {
      return null;
    }

    return {
      event,
      data: dataLines.join('\n'),
    };
  };

  return {
    push(chunk: string): SseFrame[] {
      buffer += chunk;
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? '';

      const frames: SseFrame[] = [];
      for (const part of parts) {
        const parsed = parseFrame(part);
        if (parsed) frames.push(parsed);
      }
      return frames;
    },
    flush(): SseFrame[] {
      if (!buffer.trim()) {
        buffer = '';
        return [];
      }
      const parsed = parseFrame(buffer);
      buffer = '';
      return parsed ? [parsed] : [];
    },
  };
}
