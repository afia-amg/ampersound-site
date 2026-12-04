'use strict';
// Donated ($0) bookings: the current signature is the booking, nothing is ever
// collected, and the exception cannot leak to paid portals. ClickUp is mocked.
const test=require('node:test'),assert=require('node:assert/strict');
process.env.CLICKUP_API_TOKEN='mock-only';
process.env.STRIPE_WEBHOOK_SECRET='mock-only-secret';
const root='../netlify/functions/';
const R=require(root+'_payment-receipts'),I=require(root+'_integration');
const C=R.PORTALS['green-wave-utah'];
let records={},commentRows={};
global.fetch=async(url,opts={})=>{
 const path=String(url).replace('https://api.clickup.com/api/v2','');
 if((opts.method||'GET')!=='GET')throw Error('Unexpected write '+path);
 const m=/^\/task\/([^/?]+)(\/comment)?/.exec(path);
 if(!m)throw Error('Unexpected mock GET '+path);
 return{ok:true,json:async()=>structuredClone(m[2]?{comments:commentRows[m[1]]||[]}:records[m[1]])};
};
const sig={comment_text:'Agreement signed digitally\nSigned by: KellyAnne Ward\nDate: 2026-12-10T18:00:00.000Z\nTotal: $0.00'};
function agreement({total=0,email=C.email,status='sent'}={}){
 const fields=[{id:I.AGREEMENT_FIELDS.email[0],value:email},{id:I.AGREEMENT_FIELDS.eventDate[0],value:'2027-02-27'},{id:I.AGREEMENT_FIELDS.eventType[0],value:'Community Event'}];
 if(total!=='omit')fields.push({id:I.AGREEMENT_FIELDS.total[0],value:total});
 const a={id:C.taskId,list:{id:I.AGREEMENTS_LIST},status:{status},custom_fields:fields};
 records={[a.id]:a};commentRows={[a.id]:[]};return a;
}
test('Green Wave is registered as a $0 donated booking with no Stripe link',()=>{
 assert.equal(C.paymentMethod,'donated');assert.equal(C.amount,0);assert.equal(C.taskId,'86bd8pep4');assert.equal(C.linkId,undefined);
});
test('unsigned donated booking stays locked and says so',async()=>{
 const s=await R.bookingState(C,agreement());
 assert.equal(s.unlocked,false);assert.equal(s.signed,false);assert.equal(s.verified,false);assert.equal(s.source,'donated');
});
test('a current signature alone opens a donated booking',async()=>{
 const a=agreement();commentRows[a.id]=[sig];
 const s=await R.bookingState(C,a);
 assert.equal(s.unlocked,true);assert.equal(s.signed,true);assert.equal(s.signedName,'KellyAnne Ward');
 assert.equal(s.verified,false,'no payment is ever claimed as verified');assert.equal(s.source,'existing-booking');
});
test('a reset signature locks a donated booking again',async()=>{
 const a=agreement();commentRows[a.id]=[{comment_text:'AMG_SIGNATURE_RESET_V1'},sig];
 assert.equal((await R.bookingState(C,a)).unlocked,false);
});
test('donated path fails closed when the agreement carries a fee or no fee field',async()=>{
 for(const total of [100,'omit','',null]){
  const a=agreement({total});commentRows[a.id]=[sig];
  await assert.rejects(R.bookingState(C,a),/Donated booking mismatch/);
 }
});
test('donated path fails closed for another agreement, a non-zero registry amount, or a wrong email',async()=>{
 const a=agreement();commentRows[a.id]=[sig];
 await assert.rejects(R.bookingState({...C,taskId:'someone-else'},a),/Donated booking mismatch/);
 await assert.rejects(R.bookingState({...C,amount:100},a),/Donated booking mismatch/);
 await assert.rejects(R.bookingState(C,agreement({email:'other@example.invalid'})),/email mismatch/);
});
test('lost or archived donated agreement cannot open',async()=>{
 const a=agreement({status:'lost'});commentRows[a.id]=[sig];
 assert.equal((await R.bookingState(C,a)).unlocked,false);
 const b=agreement();b.archived=true;commentRows[b.id]=[sig];
 assert.equal((await R.bookingState(C,b)).unlocked,false);
});
test('paid portals are unchanged: a signature without a receipt keeps them locked',async()=>{
 const angela={id:'86bctjffd',list:{id:I.AGREEMENTS_LIST},status:{status:'signed'},custom_fields:[{id:I.AGREEMENT_FIELDS.email[0],value:'angelahussain99@gmail.com'},{id:I.AGREEMENT_FIELDS.deposit[0],value:637.5}]};
 records[angela.id]=angela;commentRows[angela.id]=[sig];
 const s=await R.bookingState(R.PORTALS['angela-joe'],angela);
 assert.equal(s.unlocked,false);assert.equal(s.source,'stripe-webhook');
});
