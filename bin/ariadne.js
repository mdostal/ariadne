#!/usr/bin/env node
// Thin launcher so `npx ariadne` works without a build step.
import { register } from 'tsx/esm/api';
register();
await import('../src/cli.ts');
