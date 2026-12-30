const { createDb, owner } = require('./test-user-documents.cjs')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

async function test() {
  const db = await createDb()
  try {
    await db.exec(`reset role; create role service_role bypassrls;
      create table public.churn_bonuses(id uuid primary key);
      create table public.accounts(id uuid primary key);
      create table public.notifications(type text check (type in ('bonus_deadline')));
      insert into accounts values ('${owner}');
      insert into churn_bonuses values ('${owner}');`)
    await db.exec(readFileSync(join(__dirname, '../supabase/migrations/20261229040000_bonus_monitor.sql'), 'utf8'))
    await db.exec(`insert into notifications values ('bonus_refund');
      set role service_role;
      insert into bonus_monitors values ('${owner}','${owner}','${owner}','2026-01-01','2026-04-01',1500000,1493657,true,1,'{}','[]',now());
      reset role; set role authenticated;
      insert into bonus_push_subscriptions(endpoint,keys) values ('https://web.push.apple.com/preview','{"auth":"test","p256dh":"test"}');`)
    const count = async (name) => (await db.query('select * from '+name)).rows.length
    assert.equal(await count('bonus_monitors'),1)
    assert.equal(await count('bonus_push_subscriptions'),1)
    await assert.rejects(db.exec('update bonus_monitors set at_risk=false'), {code:'42501'})
    await db.exec("set request.jwt.claim.sub='00000000-0000-4000-a000-000000000002'")
    assert.equal(await count('bonus_monitors'),0)
    assert.equal(await count('bonus_push_subscriptions'),0)
    await db.exec("reset role; delete from churn_bonuses")
    assert.equal(await count('bonus_monitors'),0)
    console.log('PASS bonus monitoring grants, notification type, user isolation and deletion')
  } finally {await db.close()}
}
test().catch(e=>{console.error(e.message);process.exitCode=1})
