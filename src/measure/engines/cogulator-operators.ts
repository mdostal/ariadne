// Cogulator's operator times: the eleven operators engine B (./cogulator.ts) writes.
//
// Source: Cogulator, https://github.com/Cogulator/Cogulator
//   file    packages/modeling-engine/src/default-operators.js
//   commit  e1fd3ff4b0ebb69ec2e3bcaa3f93322caab101b0
// Copyright 2014 The MITRE Corporation. Licensed under the Apache License, Version 2.0:
//   https://github.com/Cogulator/Cogulator/blob/e1fd3ff4b0ebb69ec2e3bcaa3f93322caab101b0/LICENSE
// See THIRD_PARTY_NOTICES.md at the repository root.
//
// What was taken: the resource, name and time in milliseconds of eleven of that file's 31 operators,
// unchanged, and one rule of Cogulator's processor (GomsProcessor.js getOperatorTime, same commit):
// Type and Tap are timed per character of their label, and a line's "(n ms)" modifier replaces the
// operator's time. Nothing else of Cogulator is in this repository, and none of its code runs here.
// spikes/cogulator-engine-b.ts checks these numbers against a clone of that commit, on demand.
//
// Pure: constants only, no imports. Safe to reach from src/read (the UI bundle).

/** The Cogulator commit the table was copied from. */
export const COGULATOR_COMMIT = 'e1fd3ff4b0ebb69ec2e3bcaa3f93322caab101b0';

export interface CogulatorOperator {
  /** Cogulator's spelling, as written in a model. */
  name: string;
  /** Cogulator's resource column. */
  resource: 'see' | 'cognitive' | 'hands' | 'system';
  /** Milliseconds: per use, or per character of the label when `perCharacter`. */
  ms: number;
  /** Type and Tap: Cogulator multiplies the time by the label's length. */
  perCharacter: boolean;
}

const row = (name: string, resource: CogulatorOperator['resource'], ms: number, perCharacter = false): Readonly<CogulatorOperator> =>
  Object.freeze({ name, resource, ms, perCharacter });

/** Keyed by Cogulator's lower-case operator name (what its processor reports). */
export const COGULATOR_OPERATORS = Object.freeze({
  look: row('Look', 'see', 550),
  think: row('Think', 'cognitive', 1250),
  cognitive_processor: row('Cognitive_processor', 'cognitive', 70),
  click: row('Click', 'hands', 320),
  hands: row('Hands', 'hands', 450),
  point: row('Point', 'hands', 950),
  swipe: row('Swipe', 'hands', 170),
  tap: row('Tap', 'hands', 450, true),
  touch: row('Touch', 'hands', 490),
  type: row('Type', 'hands', 280, true),
  wait: row('Wait', 'system', 1000),
});

export type CogulatorOperatorId = keyof typeof COGULATOR_OPERATORS;
