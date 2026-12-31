// A bounded, regular-file-only read for the motion contracts (Q7 motion-picks.json, Q8 motion-offer.json), with the
// same rules as readBounded in scripts/ui-quality/manifest.ts: the file is opened once (no stat-then-read race),
// with O_NOFOLLOW so a symbolic link at the path is refused, and O_NONBLOCK so a FIFO cannot block the open; it must
// be a regular file (a FIFO, a device or a folder is never read); and at most maxBytes + 1 bytes are read, so an
// over-size file is refused without reading it all.
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

/** Why a contract file was not read. The message is the reason only; the caller names the file. */
export class ContractReadError extends Error {}

/** The file's text (UTF-8), or null when there is no file at `path`. Throws ContractReadError for a refused file. */
export function readContractFile(path: string, maxBytes: number): string | null {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    if (code === 'ELOOP' || code === 'EMLINK') throw new ContractReadError('is a symbolic link; not read');
    throw new ContractReadError(`cannot be opened: ${code ?? 'error'}`);
  }
  try {
    if (!fstatSync(fd).isFile()) throw new ContractReadError('is not a regular file; not read');
    const buf = Buffer.alloc(maxBytes + 1);
    let got = 0;
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, null);
      if (n === 0) break;
      got += n;
    }
    if (got > maxBytes) throw new ContractReadError(`is over the ${maxBytes}-byte limit; not read`);
    return buf.subarray(0, got).toString('utf8');
  } finally {
    closeSync(fd);
  }
}
