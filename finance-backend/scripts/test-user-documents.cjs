// Isolated PostgreSQL smoke test. No hosted Supabase project or credentials.
// d=$(mktemp -d) && npm install --prefix "$d" --save-exact @electric-sql/pglite@0.6.4
// NODE_PATH="$d/node_modules" node scripts/test-user-documents.cjs
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const owner = '00000000-0000-4000-a000-000000000001'
const other = '00000000-0000-4000-a000-000000000002'

async function createDb() {
  const db = new PGlite()
  await db.exec(`
    create role authenticated;
    create role anon;
    create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values ('${owner}'), ('${other}');
    create function auth.uid() returns uuid language sql stable as $$
      select current_setting('request.jwt.claim.sub', true)::uuid
    $$;
    grant usage on schema auth to authenticated;
  `)
  await db.exec(readFileSync(join(__dirname, '../supabase/migrations/20261228211442_user_documents.sql'), 'utf8'))
  await db.exec(`set role authenticated; set request.jwt.claim.sub = '${owner}'`)
  return db
}

async function test() {
  const db = await createDb()
  const query = async (sql) => (await db.query(sql)).rows
  const denied = (sql, code = '42501') => assert.rejects(query(sql), { code })
  try {
    const insert = "insert into public.user_documents(name,payload) values ('plan','{}') returning revision"
    assert.deepEqual(await query(insert), [{revision: 1}])
    await denied(insert, '23505')
    await denied("insert into public.user_documents(name,payload,revision) values ('test','{}',2)")
    await denied("update public.user_documents set payload='[]'", '23514')
    await denied("update public.user_documents set revision=3", '23514')
    const write = "update public.user_documents set payload='[1]', revision=2 where name='plan' and revision=1 returning payload, revision"
    assert.deepEqual(await query(write), [{payload:[1], revision:2}])
    assert.deepEqual(await query(write), [])
    await denied("update public.user_documents set name='other',revision=3")
    await denied(`update public.user_documents set user_id='${other}',revision=3`)
    await denied("delete from public.user_documents")
    await db.exec(`set request.jwt.claim.sub = '${other}'`)
    assert.deepEqual(await query("select * from public.user_documents"), [])
    assert.deepEqual(await query("update public.user_documents set revision=3 returning revision"), [])
    await denied(`insert into public.user_documents(user_id,name,payload) values ('${owner}','other','{}')`)
    assert.deepEqual(await query(insert), [{revision: 1}])
    await db.exec("reset role; set role anon")
    await denied("select * from public.user_documents")
    await denied(insert)
    await db.exec(`reset role; delete from auth.users where id='${owner}'`)
    assert.deepEqual(await query("select user_id from public.user_documents"), [{user_id: other}])
    console.log('PASS user_documents: ownership, revision conflicts, grants, account deletion')
  } finally {
    await db.close()
  }
}

module.exports = {createDb, owner}
if (require.main === module) test().catch((error) => {console.error(error.message); process.exitCode = 1})
