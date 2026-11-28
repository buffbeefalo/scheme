'use strict';
const { memoryReading } = require('../public-first-run');

function memoryEvidence() {
  const { hostAvailableBytes, availableBytes, limitBytes, remainingBytes } = memoryReading();
  return { hostAvailable:hostAvailableBytes, availableBytes, limitBytes, remainingBytes:remainingBytes ?? null };
}

module.exports = {memoryEvidence};
