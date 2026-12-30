const { createDb, owner } = require('./test-user-documents.cjs')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

async function test() {
  const db = await createDb()
  try {
    await db.exec(`insert into public.user_documents(name,payload) values
      ('review','{"closed":["a","b"],"plan":["private"]}'),
      ('other','{"closed":["ignore"]}');
      reset role; create role service_role;`)
    await db.exec(readFileSync(join(__dirname, '../supabase/migrations/20261229023000_closed_card_accounts.sql'), 'utf8'))
    for (const role of ['anon','authenticated']) {
      await db.exec('reset role; set role ' + role)
      await assert.rejects(db.query('select * from public.closed_card_accounts'), {code:'42501'})
    }
    await db.exec('reset role; set role service_role')
    await assert.rejects(db.query('select * from public.user_documents'), {code:'42501'})
    const read = async () => (await db.query('select * from public.closed_card_accounts order by account_id')).rows
    assert.deepEqual(await read(), ['a','b'].map(account_id => ({user_id:owner, account_id})))
    await db.exec(`reset role; set role authenticated;
      update public.user_documents set payload='{"closed":[]}', revision=2 where name='review';
      reset role; set role service_role`)
    assert.deepEqual(await read(), [])
    console.log('PASS closure visibility, grants and reopening')
  } finally { await db.close() }
}
test().catch(e=>{console.error(e.message);process.exitCode=1})
