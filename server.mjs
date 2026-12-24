import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import {MODELS,SYSTEM,schema,normalize,amountCents,validDate} from './core.mjs';
const PORT=Number(process.env.PORT||8080), SERVER_KEY=process.env.OPENROUTER_API_KEY?.trim()||'';
if(!SERVER_KEY)throw Error('OPENROUTER_API_KEY is required');
const config=(k,d,min,max)=>{const n=Number(process.env[k]||d);if(!Number.isFinite(n)||n<min||n>max)throw Error('Invalid '+k);return n;};
const DAILY=config('DAILY_BUDGET_USD',3,0.01,10000), RESERVE=config('RESERVE_PER_CALL_USD',0.20,0.01,100), MAX_CALLS=config('MAX_CALLS_PER_DAY',100,1,100000), IP_CALLS=config('MAX_CALLS_PER_IP_DAY',12,1,10000), RATE=config('MAX_REQUESTS_PER_IP_MINUTE',4,1,100);
const dataDir=process.env.DATA_DIR||new URL('./data',import.meta.url).pathname;
mkdirSync(dataDir,{recursive:true});
const ledgerPath=dataDir+'/budget.json';
let ledger;
function day(){return new Date().toISOString().slice(0,10);}
function blank(){return {day:day(),spent:0,calls:0,ips:{}};}
try{ledger=JSON.parse(readFileSync(ledgerPath,'utf8'));if(!ledger||typeof ledger.spent!=='number'||!Number.isFinite(ledger.spent)||ledger.spent<0||typeof ledger.calls!=='number'||!ledger.ips)throw Error('Invalid budget ledger');}catch(e){if(e.code!=='ENOENT')throw e;ledger=blank();}
function save(){writeFileSync(ledgerPath+'.tmp',JSON.stringify(ledger),{mode:0o600});renameSync(ledgerPath+'.tmp',ledgerPath);}
function resetDay(){if(ledger.day!==day()){ledger=blank();save();}}
function ip(req){const raw=process.env.TRUST_PROXY==='1'?req.headers['x-real-ip']||req.socket.remoteAddress:req.socket.remoteAddress;return createHash('sha256').update(String(raw)).digest('hex');}
const rates=new Map();
function throttle(id){const now=Date.now();for(const [k,v] of rates)if(now-v.start>=60000)rates.delete(k);let r=rates.get(id);if(!r){if(rates.size>=10000)return false;r={start:now,count:0};rates.set(id,r);}return ++r.count<=RATE;}
function reserve(id){resetDay();if(ledger.spent+RESERVE>DAILY+1e-9||ledger.calls>=MAX_CALLS||(ledger.ips[id]||0)>=IP_CALLS){const e=Error('Лимит распознавания исчерпан. Повторите завтра (UTC).');e.status=429;throw e;}
 ledger.spent+=RESERVE;ledger.calls++;ledger.ips[id]=(ledger.ips[id]||0)+1;save();return ledger.day;}
function settle(resDay,cost){if(ledger.day===resDay&&typeof cost==='number'&&Number.isFinite(cost)&&cost>=0){ledger.spent=Math.max(0,ledger.spent-RESERVE+cost);save();}}
const MAX=15*1024*1024, MAX_ACTIVE=3;
let active=0, reading=0;
const types={'/':'text/html; charset=utf-8','/app.js':'text/javascript; charset=utf-8','/core.mjs':'text/javascript; charset=utf-8','/style.css':'text/css; charset=utf-8'};
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"};
function json(res,status,obj){res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj));}
async function body(req){
 const chunks=[];let size=0;
 for await(const c of req){size+=c.length;if(size>MAX){const e=Error('Файл слишком большой');e.status=413;throw e;}chunks.push(c);}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function dataPart(data,mime){
 const prefix='data:'+mime+';base64,';
 if(!['image/jpeg','image/png','image/webp','application/pdf'].includes(mime)||typeof data!=='string'||!data.startsWith(prefix)||data.length>14*1024*1024||!/^[A-Za-z0-9+/]+={0,2}$/.test(data.slice(prefix.length)))throw Error('Некорректный формат документа');
 const bytes=Buffer.from(data.slice(prefix.length),'base64');
 if(bytes.length>10*1024*1024)throw Error('Максимум 10 МБ');
 const ok=mime==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):mime==='image/jpeg'?bytes[0]===255&&bytes[1]===216:mime==='image/webp'?bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP':bytes.toString('ascii',0,5)==='%PDF-';
 if(!ok)throw Error('Содержимое файла не соответствует формату');
 return mime==='application/pdf'?{type:'file',file:{filename:'document.pdf',file_data:data}}:{type:'image_url',image_url:{url:data}};
}
async function callModel(key,model,part,signal,id){
 const reservation=reserve(id);
 const payload={model,messages:[{role:'system',content:SYSTEM},{role:'user',content:[{type:'text',text:'Извлеки операции из приложенного документа. Верни все найденные операции.'},part]}],
 temperature:0,max_tokens:10000,provider:{require_parameters:true,data_collection:'deny',zdr:true,max_price:{prompt:1,completion:5}},response_format:{type:'json_schema',json_schema:{name:'transactions',strict:true,schema}}};
 const r=await fetch('https://openrouter.ai/api/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','X-Title':'CheckCSV'},body:JSON.stringify(payload),signal:AbortSignal.any([signal,AbortSignal.timeout(100000)])});
 if(!r.ok){const e=Error(r.status===401?'Неверный API-ключ OpenRouter':r.status===402?'Недостаточно средств в OpenRouter':r.status===429?'Лимит запросов OpenRouter':r.status===404?'Нет доступного провайдера с ZDR для модели':'OpenRouter вернул ошибку '+r.status);e.status=r.status;throw e;}
 const j=await r.json(), choice=j.choices?.[0];
 settle(reservation,j.usage?.cost);
 if(choice?.finish_reason==='length')throw Error('Документ слишком объёмный: разделите его на части');
 const parsed=JSON.parse(choice?.message?.content||'');
 if(!Array.isArray(parsed.transactions)||!Array.isArray(parsed.warnings)||parsed.transactions.length>1000)throw Error('Некорректный ответ модели');
 return {transactions:parsed.transactions.map(normalize),warnings:parsed.warnings.filter(x=>typeof x==='string').map(x=>x.slice(0,300)),model,cost:typeof j.usage?.cost==='number'?j.usage.cost:null};
}
async function recognize(req,res){
 const id=ip(req);if(!throttle(id))return json(res,429,{error:'Слишком много запросов. Повторите через минуту.'});
 if(active>=MAX_ACTIVE)return json(res,429,{error:'Сервис занят. Повторите позже.'});
 if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{error:'Ожидается JSON'});
 if(reading>=MAX_ACTIVE)return json(res,429,{error:'Сервис занят. Повторите позже.'});
 let input;reading++;
 try{input=await body(req);}catch(e){return json(res,e.status||400,{error:'Некорректный или слишком большой запрос'});}finally{reading--;}
 const key=SERVER_KEY;
 let part;try{part=dataPart(input.data,input.mime);}catch(e){return json(res,400,{error:e.message});}
 if(active>=MAX_ACTIVE)return json(res,429,{error:'Сервис занят. Повторите позже.'});
 active++;
 const controller=new AbortController();
 res.on('close',()=>controller.abort());
 try{
  let result;
  const primary=input.mode==='accurate'?MODELS[1]:MODELS[0];
  try{result=await callModel(key,primary,part,controller.signal,id);}catch(e){if([401,402,403,429].includes(e.status)||controller.signal.aborted||primary===MODELS[1])throw e;}
  if(!result){result=await callModel(key,MODELS[1],part,controller.signal,id);result.warnings.push('Использована резервная модель.');}
  else if(primary===MODELS[0]&&(!result.transactions.length||result.transactions.some(t=>!validDate(t.date)||amountCents(t.amount)===null||!t.type||t.review))){
   try{const second=await callModel(key,MODELS[1],part,controller.signal,id);const score=x=>x.transactions.filter(t=>validDate(t.date)&&amountCents(t.amount)!==null&&t.type&&!t.review).length;
    if(second.transactions.length>=result.transactions.length&&score(second)>=score(result)) {if(result.cost!==null&&second.cost!==null)second.cost+=result.cost;else second.cost=null;result=second;result.warnings.push('Сомнительные данные перепроверены резервной моделью.');}
    else result.warnings.push('Перепроверка не улучшила результат. Проверьте вручную.');
   }catch{result.warnings.push('Перепроверка недоступна. Проверьте вручную.');}
  }
  return json(res,200,result);
 }catch(e){return json(res,e.status===429?429:502,{error:e.status?e.message:(e.name==='TimeoutError'?'Истекло время ожидания OpenRouter':'Не удалось распознать документ. Проверьте доступность модели и формат файла.')});}
 finally{active--;}
}
http.createServer(async(req,res)=>{
 try{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/health')return json(res,200,{ok:true});
 if(path==='/api/config'&&req.method==='GET')return json(res,200,{models:MODELS});
 if(path==='/api/recognize'&&req.method==='POST'){
  if(req.headers['sec-fetch-site']==='cross-site')return json(res,403,{error:'Cross-origin request denied'});
  return await recognize(req,res);
 }
 if(req.method==='GET'&&Object.hasOwn(types,path)){const f=await readFile(new URL('./public'+(path==='/'?'/index.html':path),import.meta.url));res.writeHead(200,{...headers,'Content-Type':types[path]});return res.end(f);}
 return json(res,404,{error:'Not found'});
 }catch{if(!res.headersSent)json(res,500,{error:'Ошибка сервера'});else res.end();}
}).listen(PORT,'0.0.0.0',()=>console.log('CheckCSV listening on '+PORT));
