// Screenshot bytes for the UI's screenshot route (ui-state-detail). A path-taking helper for the
// read library's own use: createReadApi().loadScreenshot() calls it with the path screenshotPath()
// returned, and it is never re-exported from src/read/index.ts.
//
// The path is not opened by name. It is turned back into its parts under the runs root and opened
// through openIn(), so the file is opened with O_NOFOLLOW (and O_NONBLOCK: a FIFO never hangs) and
// the descriptor is checked to be that regular file under the root (assertOpenedIn), whatever changed
// on disk since screenshotPath() looked. The size is read from that same descriptor, and a file above
// MAX_SCREENSHOT_BYTES is refused before any byte is read.
import { closeSync, fstatSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { openIn } from './validate.ts';

/** What the screenshot route serves: the image bytes and their media type. */
export interface ScreenshotFile {
  bytes: Buffer;
  contentType: 'image/webp' | 'image/png';
}

/**
 * The largest screenshot served: 64 MiB. The crawler's own images stay far below it (a lossless WebP
 * is at most 16383 px high; taller pages are PNGs clipped to screenshots.maxHeightPx), so a bigger
 * file is not one the crawler wrote, and reading it whole into memory per request is refused.
 */
export const MAX_SCREENSHOT_BYTES = 64 * 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The image type the bytes start with: a PNG signature, or a RIFF container of type WEBP. */
function sniff(b: Buffer): 'webp' | 'png' | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/**
 * The screenshot at `absPath` (a path screenshotPath() returned, so already under `root`), read
 * through the descriptor-verified reader; null when the path is not below `root`, the file is gone,
 * a symlink or not a regular file, it is larger than `maxBytes`, or its bytes are not the image type
 * its extension names.
 */
export function readScreenshotIn(root: string, absPath: string, maxBytes = MAX_SCREENSHOT_BYTES): ScreenshotFile | null {
  const rel = relative(root, absPath);
  if (rel === '' || isAbsolute(rel)) return null;
  const parts = rel.split(sep);
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null;
  const ext = rel.endsWith('.webp') ? 'webp' : rel.endsWith('.png') ? 'png' : null;
  if (!ext) return null;
  let fd: number | null;
  try {
    fd = openIn(root, ...parts);
  } catch {
    return null;
  }
  if (fd === null) return null;
  let bytes: Buffer;
  try {
    if (fstatSync(fd).size > maxBytes) return null;
    bytes = readFileSync(fd);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
  // The file may have grown between the fstat and the read.
  if (bytes.length > maxBytes || sniff(bytes) !== ext) return null;
  return { bytes, contentType: ext === 'png' ? 'image/png' : 'image/webp' };
}
