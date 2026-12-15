const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs')
const draft={project:'group/project',operationId:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',format:'local.issue.v1',title:'Test',body:'Sample',confidential:true}
function run(config, options={}) {
 const written=[], receipts=new Map()
 const repo={siteId:'one',repositoryPath:draft.project,issuesEnabled:'Y'}
 let response, disabled=false
 const forum={one:(entity,key)=>entity.endsWith('SmithyRepository')?repo:entity.endsWith('ForumOperationReceipt')?receipts.get(key.operationId):{},
  create:(entity,value)=>receipts.set(value.operationId,value),hash:x=>x,now:()=>100,millis:x=>x,
  find:()=>({orderBy:()=>({limit:()=>({list:()=>Array(options.count||0).fill({createdAt:1})})})})}
 const ec={user:{userId:options.user},web:{response:{setHeader(){}},request:{getHeader:k=>({'x-app-report':'1',...options.headers})[k]},parameters:{},
  sendJsonResponse:x=>{response=x}},artifactExecution:{disableAuthz(){disabled=true},enableAuthz(){disabled=false}},
  resource:{getLocationText:()=>JSON.stringify(config),script:path=>path.endsWith('Core.js')?{M:'',forum,mounted:()=>true}:()=>({fileIssue:item=>written.push(item)})}}
 const api=vm.runInNewContext(fs.readFileSync(__dirname+'/../../screen/Smithy/AnonymousReports.js','utf8'),{ec})
 return {written,send(overrides={},site='one'){ec.web.parameters.packet=JSON.stringify({...draft,...overrides});api.submit(site);assert.equal(disabled,false);return response}}
}
const enabled={enabled:true,projects:{'group/project':{repositoryId:'repo'}}}
test('off by default, explicit repository and site only',()=>{
 for(const c of [undefined,{}, {...enabled,enabled:false}])assert.equal(run(c).send().accepted,false)
 const app=run(enabled)
 for(const p of [{project:'group/other'},{body:''},{title:'a\nb'},{confidential:false},{trace:'password'},{trace:'A01.60001'},{operationId:'bad'}])assert.equal(app.send(p).accepted,false)
 assert.equal(app.send({},'another').accepted,false);assert.equal(app.written.length,0)
})
test('no session, credentials, browser origin or unmarked request',()=>{
 for(const headers of [{cookie:'session'},{authorization:'token'},{origin:'https://example.org'},{'x-app-report':null}])assert.equal(run(enabled,{headers}).send().accepted,false)
 assert.equal(run(enabled,{user:'reader'}).send().accepted,false)
})
test('fixed confidentiality, no supplied author, one receipt per payload',()=>{
 const app=run(enabled)
 for(let i=0;i<2;i++)assert.equal(app.send({partyId:'owner',trace:'A01.10'}).operationId,draft.operationId)
 assert.equal(app.send({title:'changed'}).accepted,false)
 assert.equal(app.written.length,1);assert.equal(app.written[0].confidential,true)
 assert.notEqual(app.written[0].partyId,'owner');assert.equal(app.written[0].canModerate,false)
 assert.equal(run(enabled,{count:10}).send().busy,true)
})
