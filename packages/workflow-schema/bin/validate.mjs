#!/usr/bin/env node

import { readFileSync } from 'node:fs';

import { parseWorkflowJson } from '../dist/index.js';

const file = process.argv[2];

if (!file) {
  console.error('usage: dingbantongshi-validate <workflow.json>');
  process.exit(2);
}

let text;
try {
  text = readFileSync(file, 'utf8');
} catch (error) {
  console.error(
    `failed to read ${file}: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(2);
}

const result = parseWorkflowJson(text);

if (!result.valid) {
  console.error(`Invalid workflow: ${file}`);
  for (const issue of result.issues) {
    console.error(`- ${issue.path}: ${issue.message}`);
  }
  process.exit(1);
}

console.log(`OK: ${file}`);
