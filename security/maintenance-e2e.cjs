'use strict';
// Only the synthetic isolated application on loopback:4300 is permitted.
// Chrome uses a new profile and a dead remote proxy. No production keys, DB
// clients, seed/bootstrap scripts or SQL execution are used by this harness.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process');
const origin='http://127.0.0.1:4300';
const evidenceRoot=path.resolve(process.env.MAINTENANCE_EVIDENCE_DIR||path.join(os.tmpdir(),'tpms-maintenance-evidence'));
fs.mkdirSync(evidenceRoot,{recursive:true});const out=fs.mkdtempSync(path.join(evidenceRoot,'run-'));
const downloads=path.join(out,'pdfs');fs.mkdirSync(downloads);
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tpms-maintenance-chrome-'));
const checks=[],requests=[],exceptions=[],angularErrors=[];let chrome,ws,nextId=0,route='';const pending=new Map();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function check(name,ok,detail){checks.push({name,status:ok?'PASS':'FAIL',detail});console.log((ok?'PASS ':'FAIL ')+name);if(!ok)throw Error(name+': '+JSON.stringify(detail));}
async function localFetch(url,options){const u=new URL(url);if(u.hostname!=='127.0.0.1')throw Error('Non-loopback harness request refused');return fetch(url,{signal:AbortSignal.timeout(15000),...options});}
function send(method,params={},timeoutMs=20000){return new Promise((resolve,reject)=>{const id=++nextId;const timeout=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},timeoutMs);pending.set(id,{resolve:value=>{clearTimeout(timeout);resolve(value);},reject:error=>{clearTimeout(timeout);reject(error);}});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result?.value;}
async function until(expression,timeout=45000){const start=Date.now();while(Date.now()-start<timeout){if(await evaluate(expression))return;await delay(180);}throw Error('Timed out: '+expression+'\n'+await evaluate('document.body.innerText.slice(-1600)'));}
async function go(destination){if(!destination.startsWith('/'))throw Error('Only local routes allowed');route=destination.split('?')[0];await send('Page.navigate',{url:origin+destination});await until("document.querySelector('app-root') && document.documentElement.dataset.tpmsIsolated==='true' && !!document.querySelector('app-maintenance-page,app-maintenance-editor,app-dashboard,app-forbidden,app-production,app-reports')");}
async function ready(){await until("!document.querySelector('app-maintenance-page [role=status],app-maintenance-editor [role=status]')");}
async function fill(name,value){await evaluate(`(()=>{const e=document.querySelector('[name="${name}"]');if(!e)throw Error('Missing field ${name}');const p=e.tagName==='SELECT'?HTMLSelectElement.prototype:e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);await delay(100);}
async function clickText(text){await evaluate(`(()=>{const e=[...document.querySelectorAll('main.maintenance button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing button: '+${JSON.stringify(text)});e.click();})()`);await delay(100);}
async function shot(name){try{const r=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true},5000);fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(r.data,'base64'));}catch(e){console.log('Screenshot unavailable: '+name+' '+e.message);}}
async function stored(){return evaluate("JSON.parse(sessionStorage.getItem('tpms_maintenance_fixture_v1')||'[]')");}
async function exportPdf(lang){
  await delay(100);
  const before=fs.readdirSync(downloads).filter(f=>f.endsWith('.pdf')).length;
  await evaluate("document.querySelector('app-report-dialog button.btn-download').click()");
  const complete=f=>{try{const data=fs.readFileSync(path.join(downloads,f));return data.subarray(0,5).toString()==='%PDF-'&&data.subarray(-100).toString().includes('%%EOF');}catch{return false;}};
  const start=Date.now();while(Date.now()-start<40000&&(fs.readdirSync(downloads).filter(f=>f.endsWith('.pdf')).length===before||!fs.readdirSync(downloads).filter(f=>f.endsWith('.pdf')).every(complete)))await delay(250);
  const files=fs.readdirSync(downloads).filter(f=>f.endsWith('.pdf'));
  check('Browser production PDF '+lang,files.length===before+1&&files.every(complete),files);
  const newest=files.find(f=>!f.startsWith('maintenance-'));
  fs.renameSync(path.join(downloads,newest),path.join(downloads,'maintenance-production-'+lang+'.pdf'));
}
async function dashboardPdf(lang,day){
  await evaluate(`localStorage.setItem('tpms.language',${JSON.stringify(lang)})`);
  await go('/dashboard?fixture=configured');await until("!!document.querySelector('button.btn-report:not([disabled])')");
  await evaluate("document.querySelector('button.btn-report').click()");await until("!!document.querySelector('app-report-dialog')");
  const custom=lang==='ar'?'مخصص':'Custom';
  await evaluate(`(()=>{const e=[...document.querySelectorAll('app-report-dialog .preset-btn')].find(b=>b.textContent.includes(${JSON.stringify(custom)}));if(!e)throw Error('Custom date preset missing');e.click();})()`);
  await until("document.querySelectorAll('app-report-dialog input[type=date]').length===2");
  await evaluate(`(()=>{const a=[...document.querySelectorAll('app-report-dialog input[type=date]')];a.forEach(e=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(day)});e.dispatchEvent(new Event('input',{bubbles:true}));});})()`);
  await evaluate("(()=>{const s=document.querySelector('app-report-dialog fieldset select');s.value='fixture-line-1';s.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await exportPdf(lang);
}
async function reportsPdf(day){
  await evaluate("localStorage.setItem('tpms.language','ar')");
  await go('/reports?fixture=configured');
  await until("document.querySelectorAll('app-reports .filters-card input').length===2");
  const date=day.split('-').reverse().join('/');
  for(let i=0;i<2;i++){
    await evaluate(`(()=>{const field=document.querySelectorAll('app-reports .filters-card input')[${i}];
      field.value=${JSON.stringify(date)};field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await delay(120);
  }
  await evaluate("(()=>{const selects=document.querySelectorAll('app-reports .filters-card select');selects[1].value='fixture-line-1';selects[1].dispatchEvent(new Event('change',{bubbles:true}));selects[2].value='fixture-block';selects[2].dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("document.querySelectorAll('app-maintenance-report-panel tbody tr').length===3");
  await fill('maintenanceReportShift','fixture-shift');
  await fill('maintenanceReportSession','fixture-session');
  check('Reports preview honors date, line, shift and session',await evaluate("document.querySelector('app-maintenance-report-panel').innerText.includes('Synthetic belt fault') && !document.querySelector('app-maintenance-report-panel').innerText.includes('Synthetic open request')"));
  await shot('maintenance-reports-ar');
  await until("!!document.querySelector('app-reports .section-actions button:not([disabled])')");
  await evaluate("document.querySelector('app-reports .section-actions button').click()");
  await until("!!document.querySelector('app-report-dialog fieldset')");
  check('Reports export carries preview shift and session',await evaluate("(()=>{const fields=[...document.querySelectorAll('app-report-dialog fieldset select')];return fields.some(field=>field.value==='fixture-shift')&&fields.some(field=>field.value==='fixture-session');})()"));
  await exportPdf('ar');
}
(async()=>{
 try{
  const head=await localFetch(origin+'/maintenance',{method:'HEAD'});
  const csp=head.headers.get('content-security-policy')||'';
  check('Isolated server is healthy',head.status===200,head.status);
  check('CSP blocks remote connections and workers',csp.includes("connect-src 'self'")&&csp.includes("worker-src 'none'")&&!csp.includes('supabase'),csp);
  chrome=spawn(process.env.CHROME_BIN||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
    '--headless=new','--use-angle=swiftshader','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking',
    '--disable-background-timer-throttling','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-features=CalculateNativeWinOcclusion',
    '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=localhost;127.0.0.1;[::1]',
    '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  const portFile=path.join(profile,'DevToolsActivePort');const start=Date.now();while(!fs.existsSync(portFile)&&Date.now()-start<20000)await delay(150);
  const port=Number(fs.readFileSync(portFile,'utf8').split('\n')[0]);
  const targets=await(await localFetch('http://127.0.0.1:'+port+'/json')).json();
  const target=targets.find(t=>t.type==='page');ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  ws.addEventListener('message',event=>{const data=JSON.parse(String(event.data));if(data.id){const p=pending.get(data.id);pending.delete(data.id);data.error?p?.reject(Error(data.error.message)):p?.resolve(data.result);}
    if(data.method==='Network.requestWillBeSent'){const u=new URL(data.params.request.url);if(['http:','https:','ws:','wss:'].includes(u.protocol))requests.push({origin:u.origin,method:data.params.request.method});}
    if(data.method==='Runtime.exceptionThrown')exceptions.push(data.params.exceptionDetails.exception?.description||data.params.exceptionDetails.text);
    if(data.method==='Runtime.consoleAPICalled'&&data.params.type==='error'){
      const message=data.params.args.map(a=>a.description||a.value||'').join(' ').split('\n')[0];
      if(/NG\d{4}/.test(message))angularErrors.push({route,message});
    }
  });
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable');await send('Page.bringToFront');
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await go('/maintenance?fixture=configured');await ready();
  check('Desktop synthetic maintenance dashboard',await evaluate("document.querySelector('main.maintenance').innerText.includes('Synthetic belt fault')"));
  const day=await evaluate("document.querySelector('main.maintenance tbody td').textContent.trim()");
  await shot('maintenance-desktop-en');
  const blocked=await evaluate("(async()=>{try{await fetch('https://synthetic-maintenance-probe.supabase.invalid/rest/v1/probe');return false;}catch{return window.__tpmsBlockedRequests.length>0;}})()");
  check('Outbound fetch blocked before transport',blocked);
  await go('/maintenance/new?fixture=configured');await ready();
  await fill('notes','Synthetic unsaved mobile draft');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await delay(550);await ready();
  check('Unsaved form survives responsive outlet recreation',await evaluate("document.querySelector('[name=notes]').value==='Synthetic unsaved mobile draft'"));
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});await delay(550);await ready();
  await fill('lineId','fixture-line-1');await fill('shiftId','fixture-shift');await fill('sessionId','fixture-session');
  await fill('faultDescription','Synthetic overnight maintenance E2E');await fill('faultCategory','Synthetic electrical');
  await fill('status','COMPLETED');const next=new Date(day+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+1);
  await fill('startedAt',day+'T23:30');await fill('endedAt',next.toISOString().slice(0,10)+'T00:15');
  await fill('diagnosis','Synthetic diagnosis');await fill('correctiveAction','Synthetic corrective action');await fill('notes','Synthetic original notes');
  await clickText('Add TPMS repairer');await fill('user0','fixture-admin');
  await clickText('Add external repairer');await fill('external1','Synthetic E2E external repairer');
  await clickText('Add spare part');await fill('part0','Synthetic E2E seal');await fill('quantity0','2');await fill('unit0','piece');
  await clickText('Add spare part');await fill('part1','Synthetic E2E oil');await fill('quantity1','0.5');await fill('unit1','L');
  check('Overnight duration preview',await evaluate("document.querySelector('app-maintenance-editor .hint strong').textContent.trim()==='45'"));
  await clickText('Save maintenance record');await until("!!document.querySelector('app-maintenance-page') && location.pathname.includes('/records/')");
  let rows=await stored(),saved=rows.find(r=>r.faultDescription==='Synthetic overnight maintenance E2E');
  check('Create with multiple repairers and parts',!!saved&&saved.repairers.length===2&&saved.spareParts.length===2&&saved.version===1,saved?.id);
  check('Repair duration persisted without production writes',saved.repairDurationMinutes===45);
  check('Multiple faults share the same shift/session',rows.filter(r=>r.sessionId==='fixture-session').length===3);
  check('No financial or inventory fields',saved.spareParts.every(p=>Object.keys(p).sort().join(',')==='name,quantity,unit'));
  await go('/maintenance/records/'+saved.id+'/edit?fixture=configured&delay=300');await ready();
  await fill('notes','Synthetic revised notes');await fill('quantity0','0');await clickText('Save maintenance record');
  check('Invalid part quantity preserves input',await evaluate("document.querySelector('[role=alert]').textContent.includes('positive quantity') && document.querySelector('[name=notes]').value==='Synthetic revised notes'"));
  await fill('quantity0','3');await clickText('Save maintenance record');await until("!!document.querySelector('app-maintenance-page') && !location.pathname.endsWith('/edit')");
  saved=(await stored()).find(r=>r.id===saved.id);
  check('Update has immutable before/after audit',saved.version===2&&saved.history.length===2&&saved.history[0].after.notes==='Synthetic original notes'&&saved.history[1].after.notes==='Synthetic revised notes');
  for(const route of ['records','history','parts','repairers']){
    await go('/maintenance/'+route+'?fixture=configured');await ready();
    check('Maintenance '+route+' navigation',await evaluate("!document.querySelector('main.maintenance [role=alert]') && !!document.querySelector('main.maintenance table')"));
  }
  await go('/maintenance/records?fixture=configured');await ready();
  await fill('line','fixture-line-1');await fill('shift','fixture-shift');await fill('session','fixture-session');await clickText('Apply filters');await ready();
  check('Date line shift session filter',await evaluate("document.querySelectorAll('main.maintenance tbody tr').length===3"));
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await delay(500);await ready();
  check('Responsive layout preserves date/context filters',await evaluate("document.querySelector('[name=line]').value==='fixture-line-1' && document.querySelector('[name=session]').value==='fixture-session'"));
  check('Mobile content does not overflow the viewport',await evaluate("document.querySelector('main.maintenance').getBoundingClientRect().width<=innerWidth+1"));
  await shot('maintenance-mobile-en');
  await evaluate("localStorage.setItem('tpms.language','ar')");await go('/maintenance?fixture=configured');await ready();
  check('Arabic RTL interface',await evaluate("document.documentElement.dir==='rtl' && document.querySelector('main.maintenance').innerText.includes('الصيانة')"));
  await shot('maintenance-mobile-ar');
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await dashboardPdf('en',day);await reportsPdf(day);
  await go('/production?fixture=configured');await until("!!document.querySelector('app-production')");
  check('New production faults link to Maintenance',await evaluate("!!document.querySelector('app-production a[href^=\"/maintenance/new?\"][target=\"_blank\"]')"));
  check('Production no longer adds new legacy downtime events',await evaluate("!document.querySelector('app-production input[formcontrolname=durationMinutes]') && ![...document.querySelectorAll('app-production button')].some(b=>/add downtime event|إضافة توقف/i.test(b.textContent))"));
  await go('/maintenance?fixture=configured&role=User');await ready();
  check('User can read but cannot see create action',await evaluate("!!document.querySelector('app-maintenance-page') && !document.querySelector('main.maintenance a[href=\"/maintenance/new\"]')"));
  await go('/maintenance/new?fixture=configured&role=User');await until("location.pathname==='/forbidden'");
  check('User create route denied',await evaluate("!document.querySelector('app-maintenance-editor')"));
  await go('/maintenance/records/'+saved.id+'/edit?fixture=configured&role=User');await until("location.pathname==='/forbidden'");
  check('User edit route denied',await evaluate("!document.querySelector('app-maintenance-editor')"));
  await evaluate("localStorage.setItem('tpms.language','en')");await go('/maintenance?fixture=configured&maintenanceError=1');await ready();
  check('Read failure does not masquerade as empty',await evaluate("!!document.querySelector('main.maintenance [role=alert]') && !document.querySelector('main.maintenance').innerText.includes('No maintenance records match')"));
  const external=requests.filter(r=>!['http://127.0.0.1:4300','ws://127.0.0.1:4300'].includes(r.origin));
  check('Browser made zero remote requests',external.length===0,external);
  check('No unhandled application exception',exceptions.length===0,exceptions);
  const maintenanceErrors=angularErrors.filter(error=>error.route!=='/production'||!error.message.includes('NG0100'));
  check('No Angular console errors in Maintenance and Reports',maintenanceErrors.length===0,maintenanceErrors);
 }catch(error){checks.push({name:'Harness completion',status:'FAIL',detail:error.stack});process.exitCode=1;try{fs.writeFileSync(path.join(out,'failure-dom.txt'),await evaluate('document.body.innerText'));await shot('failure');}catch{}}
 finally{
  fs.writeFileSync(path.join(out,'maintenance-e2e-results.json'),JSON.stringify({checks,requests,exceptions,angularErrors,scope:'Synthetic browser only. No SQL or production clients executed.'},null,2));
  if(ws)try{await send('Browser.close',{},3000);}catch{}
  ws?.close();chrome?.kill();
  console.log(JSON.stringify({passed:checks.filter(c=>c.status==='PASS').length,failed:checks.filter(c=>c.status==='FAIL'),evidence:out},null,2));
 }
})();
