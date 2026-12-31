// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const yaml = readFileSync(process.env.BASED_CLA_WORKFLOW || new URL('../.github/workflows/cla.yml', import.meta.url), 'utf8')
const script = yaml.split('          script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n')
const run = new Function('github','context','core', 'return (async()=>{' + script + '})()')
const u = (databaseId,login) => ({databaseId,login})
const owner = u(257752893,'elija-7580')
const external = u(123,'external')
const late = u(456,'late-author')
const sign = 'I have read the CLA Document and I hereby sign the CLA'
const comment = (user,body) => ({id:9,user:{id:user.databaseId,login:user.login,type:'User'},body,created_at:'2026-01-01'})

async function simulate(o = {}) {
  const states=[], writes=[], msgs=[], errors=[]
  let calls=0, conflicts=o.conflicts??0
  let stored=structuredClone(o.signed??[])
  const pr={number:1,state:'open',head:{sha:'a',repo:{id:5}},base:{sha:'b'},user:{id:(o.submitter??owner).databaseId,login:(o.submitter??owner).login}}
  const comments=o.comments??[]
  const second = {...pr, number:2, user:{id:123,login:'external'}, base:{sha:'other-base'}}
  const pullRequests=o.sharedHead?[pr,second]:[pr]
  const pages=o.pages??[[o.authors??[owner]]]
  const github={rest:{
    pulls:{
      list:async()=>pullRequests,
      get:async({pull_number})=>{calls++;const target=pullRequests.find(p=>p.number===pull_number);return {data:{...target,head:{...target.head,sha:o.race&&calls>3?'new':'a'}}}}
    },
    repos:{
      createCommitStatus:async x=>states.push(x),
      getContent:async()=>({data:{content:Buffer.from(JSON.stringify({signedContributors:stored})).toString('base64'),sha:'blob'}}),
      createOrUpdateFileContents:async x=>{
        if(conflicts-- > 0)throw Object.assign(new Error('race'),{status:409})
        writes.push(x);stored=JSON.parse(Buffer.from(x.content,'base64')).signedContributors
      }
    },
    issues:{
      listComments:async()=>comments,
      updateComment:async x=>msgs.push(x),
      createComment:async x=>msgs.push(x)
    }},
    paginate:async(fn,args)=>fn(args),
    graphql:async(_query,args)=>{
      if(o.graphFail)throw new Error('api down')
      const ix=args.cursor===null?0:Number(args.cursor)
      return {repository:{pullRequest:{headRefOid:'a',commits:{
        totalCount:pages.flat().length,
        pageInfo:{hasNextPage:ix+1<pages.length,endCursor:String(ix+1)},
        nodes:pages[ix].map(authors=>({commit:{authors:{pageInfo:{hasNextPage:false},nodes:authors.map(user=>({user}))}}}))
      }}}}
    }
  }
  const payload={repository:{id:5},workflow_run:{event:o.workflowEvent??'pull_request',head_sha:o.runSha??'a',head_repository:{id:5}},issue:{number:1,pull_request:{}},comment:{body:o.trigger??'recheck'},inputs:{pr:'1'}}
  await run(github,{repo:{owner:'owner',repo:'repo'},serverUrl:'https://github.com',runId:1,eventName:o.event??'workflow_run',payload},{info:()=>{},warning:()=>{},setFailed:x=>errors.push(x)})
  assert(states.every(x=>x.sha==='a' && /^cla\/pr-[12]$/.test(x.context)))
  return {states:states.map(x=>x.state),contexts:states.map(x=>x.context),writes:writes.length,signed:stored.map(x=>x.id),msgs:msgs.length,errors:errors.length}
}

const cases=[
  ['maintainer allowlist',{}, {states:['pending','success'],writes:0}],
  ['unsigned contributor',{authors:[external],submitter:external},{states:['pending','failure'],writes:0,msgs:1}],
  ['stored contributor signature',{authors:[external],submitter:external,signed:[{id:123}]},{states:['pending','success'],writes:0}],
  ['matching signature recorded',{authors:[external],submitter:external,comments:[comment(external,sign)]},{states:['pending','success'],writes:1,signed:[123]}],
  ['wrong signer cannot sign for another',{authors:[external],submitter:external,comments:[comment(late,sign)]},{states:['pending','failure'],writes:0}],
  ['unknown author fails closed',{authors:[null]},{states:['pending','failure'],writes:0}],
  ['fork workflow without PR payload resolves current metadata',{authors:[owner]},{states:['pending','success'],writes:0}],
  ['stale workflow sha ignored',{runSha:'old'},{states:[],writes:0}],
  ['unsigned author in later commit page',{pages:[[[owner]],[[late]]]},{states:['pending','failure'],writes:0}],
  ['optimistic signature storage conflict retried',{authors:[external],submitter:external,comments:[comment(external,sign)],conflicts:1},{states:['pending','success'],writes:1,signed:[123]}],
  ['unrelated issue comment ignored',{event:'issue_comment',trigger:'hello'},{states:[],writes:0}],
  ['head changes never mark success',{race:true},{states:['pending','error'],writes:0}],
  ['API failure never marks success',{graphFail:true},{states:['pending','error'],writes:0}],
  ['external submitter with allowlisted author still needs CLA',{submitter:external},{states:['pending','failure'],writes:0}],
  ['same HEAD on separate PRs cannot transfer success',{sharedHead:true},{states:['pending','success','pending','failure'],contexts:['cla/pr-1','cla/pr-1','cla/pr-2','cla/pr-2'],writes:0}],
  ['signature must match exact legal statement',{authors:[external],submitter:external,comments:[comment(external,sign.toLowerCase())]},{states:['pending','failure'],writes:0}],
  ['recognized Dependabot author allowlisted',{authors:[u(49699333,'dependabot[bot]')],submitter:u(49699333,'dependabot[bot]')},{states:['pending','success'],writes:0}],
  ['non-PR workflow event ignored',{workflowEvent:'push'},{states:[],writes:0}]
]
for(const [name,opts,expected] of cases) test(name,async()=>{
  const result=await simulate(opts)
  for(const [key,value] of Object.entries(expected))assert.deepEqual(result[key],value)
})

test('privileged workflow does not use PR code, artifacts, PAT or blocked trigger',()=>{
  assert.doesNotMatch(yaml,/^\s*pull_request_target:/m)
  assert.doesNotMatch(yaml,/uses:\s*actions\/(?:checkout|download-artifact)/)
  assert.doesNotMatch(yaml,/PERSONAL_ACCESS_TOKEN|actions:\s*write/)
  assert.match(yaml,/uses: actions\/github-script@[a-f0-9]{40}/)
})
