'use strict';
// Record launch arguments in a real terminal without starting any provider.
// The account observation is a separate input. The recorder cannot pass a login check.
module.exports = function recordProgram(t, runtime) {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const facts = require('../lib/public-first-run');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-arguments-'));
  const file = path.join(dir,'record-arguments');
  fs.writeFileSync(file, '#!/bin/sh\ncase " $* " in *" --session-id "*|*" --resume "*|*" --no-alt-screen "*) printf "%s\\n" "$*"; [ -z "$COMMAND_DECK_AUTONOMOUS_TOKEN" ] || echo AUTONOMOUS_TOKEN_PRESENT; exec cat;; *) exit 64;; esac\n', {mode:0o700});
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const binary = facts.runtimeBinary;
  t.mock.method(facts,'runtimeBinary',name=>name===runtime?file:binary(name));
  const read = facts.readCapabilities;
  t.mock.method(facts,'readCapabilities',options=>read({...options,
    runtimes:{shell:{installed:true,configured:true},[runtime]:{installed:true,configured:true}}}));
};

if (require.main === module) {
  require('node:test')('the terminal argument recorder refuses authentication and unrelated launches', t => {
    const assert = require('node:assert/strict');
    module.exports(t, 'claude');
    const file = require('../lib/public-first-run').runtimeBinary('claude');
    const {spawnSync} = require('node:child_process');
    assert.equal(spawnSync(file, ['auth','status','--json']).status,64);
    assert.equal(spawnSync(file, ['unrelated']).status,64);
    assert.equal(spawnSync(file, ['--resume','field-example'],{input:''}).status,0);
  });
}
