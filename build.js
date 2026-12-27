// Artificially slow build: it only waits and does not load the CPU.
// 15 minutes is longer than the target limit of 10 minutes.
import { setTimeout as sleep } from 'node:timers/promises';

const TOTAL_S = 15 * 60;
const STEP_S = 30;

console.log(`build: start, will take ${TOTAL_S} s`);
for (let elapsed = STEP_S; elapsed <= TOTAL_S; elapsed += STEP_S) {
  await sleep(STEP_S * 1000);
  console.log(`build: ${elapsed} of ${TOTAL_S} s elapsed`);
}
console.log('build: done');
