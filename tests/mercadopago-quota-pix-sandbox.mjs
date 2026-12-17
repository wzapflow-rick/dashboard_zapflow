import assert from 'node:assert/strict';
import {runProbe} from '../scripts/mercadopago-quota-pix-sandbox.mjs';
const noop=()=>{ throw new Error('no network allowed'); };
assert.deepEqual(await runProbe({},noop),{ambiente:'sem_requisição'});
await assert.rejects(runProbe({ZF_RUN_MP_PIX_SANDBOX:'1',MP_PIX_SANDBOX_TOKEN:'APP_USR-dummy-is-unsafe-even-if-labeled-test'},noop),/bloqueado/);
await assert.rejects(runProbe({ZF_RUN_MP_PIX_SANDBOX:'1',MP_ACCESS_TOKEN:'TEST-environment-variable-wrong-name'},noop),/bloqueado/);
const env={ZF_RUN_MP_PIX_SANDBOX:'1',MP_PIX_SANDBOX_TOKEN:'TEST-fake-key-test-only-no-network',MP_PIX_SANDBOX_REQUEST_ID:'123e4567-e89b-42d3-a456-426614174000'};
let n=0;
const fake=async (url, options)=>{
  n++;
  if (n===1) {
    assert.equal(url,'https://api.mercadopago.com/v1/payments');
    assert.equal(options.method,'POST');
    assert.equal(options.headers['X-Idempotency-Key'],env.MP_PIX_SANDBOX_REQUEST_ID);
    assert.ok(!('notification_url' in JSON.parse(options.body)));
  }
  return Response.json({
    live_mode:false, id:924, external_reference:'zfquota_sandbox_'+env.MP_PIX_SANDBOX_REQUEST_ID,
    currency_id:'BRL', payment_method_id:'pix', transaction_amount:29.9,status:n===1?'pending':'approved',
    point_of_interaction:{transaction_data:{qr_code:'0002013212'}},
  });
};
const result=await runProbe(env,fake);
assert.equal(result.criacao.status,'pending');
assert.equal(result.consulta.status,'approved');
await assert.rejects(runProbe(env,async()=>Response.json({id:924,live_mode:true})),/live_mode/);
console.log('PASS: disabled by default, TEST-only, no legacy fallback, stable key, provider marker, no callback');
