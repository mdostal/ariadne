// A failed job's designed text (integration-fixes-3): jobLabel, JobProgress, the Jobs page and the inbox
// all read errorText, so an error code this UI has no text for (a status file written by a newer Ariadne)
// gets a generic designed title that names the code, never error.message, and never throws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { JobErrorCode } from '../src/jobs.ts';
import { ERROR_TEXT, errorText } from '../ui/lib/job-messages.ts';
import { jobLabel } from '../ui/lib/job-view.ts';
import type { PublicJob } from '../ui/lib/public-job.ts';

const failed = (code: unknown): PublicJob =>
  ({ id: 'j1', kind: 'measure', state: 'failed', cancelRequested: false, error: code === undefined ? null : { code } }) as unknown as PublicJob;

test('a known code keeps its own text; no code is the internal error', () => {
  for (const code of Object.keys(ERROR_TEXT) as JobErrorCode[]) {
    assert.equal(errorText(code), ERROR_TEXT[code]);
    assert.equal(jobLabel(failed(code)), ERROR_TEXT[code].title);
  }
  assert.equal(errorText(undefined), ERROR_TEXT.internal);
  assert.equal(errorText(null), ERROR_TEXT.internal);
  assert.equal(jobLabel(failed(undefined)), ERROR_TEXT.internal.title);
});

test('an unknown code: a generic designed title with the code, and the job log action', () => {
  const t = errorText('from-a-newer-ariadne');
  assert.equal(t.title, 'Job failed with error code from-a-newer-ariadne');
  assert.match(t.message, /no text for this error code/);
  assert.deepEqual(t.actions, ['copy-log']);
  assert.equal(jobLabel(failed('from-a-newer-ariadne')), 'Job failed with error code from-a-newer-ariadne');
});

test('a code that is not a short slug is not shown, and object keys are not codes', () => {
  // ERROR_TEXT's inherited keys are not codes it has text for.
  assert.equal(errorText('constructor').title, 'Job failed with error code constructor');
  for (const code of ['toString', '__proto__', '<img src=x onerror=alert(1)>', 'a'.repeat(100), 'Has Spaces', 42, {}, ['internal']]) {
    assert.equal(errorText(code).title, 'Job failed with an unrecognised error', String(code));
    assert.doesNotThrow(() => jobLabel(failed(code)));
  }
});
