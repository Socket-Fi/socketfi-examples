import test from 'node:test';
import assert from 'node:assert/strict';
import { sponsorshipSetupError, synchronizeSponsoredAssets } from '../server/sponsorship.mjs';
import { readConfig } from '../shared/config.mjs';

test('localhost validation explains the flag without echoing credentials', () => {
  assert.throws(() => readConfig({NETWORK:'TESTNET', SOCKETFI_MODE:'custom', SOCKETFI_TENANT_ID:'ab'.repeat(32), SOCKETFI_LOCAL_DEVELOPMENT:'false', SOCKETFI_CLIENT_SECRET:'fixture-private'}), e => {
    assert.match(e.message, /Local development requires TESTNET/);
    assert.doesNotMatch(e.message, /fixture-private/);
    return true;
  });
});
test('known startup failures give setup guidance without upstream message or cause', () => {
  for (const code of ['SPONSOR_UNAVAILABLE','UNAUTHORIZED','OUTCOME_UNKNOWN','INVALID_RESPONSE','ASSET_POLICY_CHANGED']) {
    const error = sponsorshipSetupError({code, message:'fixture-private', cause:'fixture-private'}, 'TESTNET');
    assert.ok(error.message.includes(code));
    assert.doesNotMatch(error.stack, /fixture-private/);
    assert.equal(error.cause, undefined);
  }
  assert.doesNotMatch(sponsorshipSetupError({code:'fixture-private',message:'fixture-private'}, 'TESTNET').message, /fixture-private/);
});
test('asset synchronization stays fail closed and never retries as open', async () => {
  const calls=[];
  const direct={tenants:{configureSponsoredAssets:async (...args) => {calls.push(args); throw {code:'SPONSOR_UNAVAILABLE'};}}};
  await assert.rejects(synchronizeSponsoredAssets({direct,config:{network:'TESTNET'},assetCatalog:[{contract:'fixture-token'}],env:{SUPPORTED_ASSETS_FILE:'assets.json'}}), /SPONSOR_UNAVAILABLE/);
  assert.deepEqual(calls, [['TESTNET',{mode:'restricted',contracts:['fixture-token']}]]);
});
test('default policy synchronization and own-sponsor skip preserve behavior', async () => {
  const calls=[];
  const direct={tenants:{configureSponsoredAssets:async (...args)=>calls.push(args)}};
  const input={direct,config:{network:'TESTNET'},assetCatalog:[],env:{}};
  await synchronizeSponsoredAssets(input);
  direct.sponsor={};
  await synchronizeSponsoredAssets(input);
  await synchronizeSponsoredAssets({...input,direct:null});
  assert.deepEqual(calls,[['TESTNET',{mode:'open'}]]);
});
