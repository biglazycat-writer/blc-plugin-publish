import sharp from 'sharp';
import { ProxyAgent, FormData, fetch as request } from 'undici';
import { isIP } from 'node:net';
import { COVER_ASPECTS, type CoverCrop, type CoverRotation } from './cover-crop.js';

export type Draft = {title:string;author?:string;content:string;digest?:string;thumb_media_id?:string;thumb_data_url?:string;cover_crops?:CoverCrop[];cover_rotation?:CoverRotation;need_open_comment?:boolean;only_fans_can_comment?:boolean;images?:{placeholder:string;data_url:string}[]};
export class WeChatError extends Error { constructor(public code:number,message:string){super(`微信接口 ${code}: ${message}`)} }
const hints:Record<number,string>={40164:'请将出口 IP 加入公众号的 IP 白名单',40001:'AppSecret 无效或 access_token 已失效',40125:'AppSecret 无效',40013:'AppID 无效',48001:'账号未获得接口权限',45009:'接口调用次数已达上限',40113:'不支持的图片格式'};
function coverPercentList(crops: CoverCrop[]) {
 const ratios = new Set<string>();
 if (!Array.isArray(crops) || !crops.length || crops.length > 2) throw Error('封面裁剪区域无效');
 return crops.map(crop => {
  if (!crop) throw Error('封面裁剪区域无效');
  const { ratio, x1, y1, x2, y2 } = crop;
  if (!Object.hasOwn(COVER_ASPECTS, ratio) || ratios.has(ratio)
    || ![x1, y1, x2, y2].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
    || x1 >= x2 || y1 >= y2) throw Error('封面裁剪区域无效');
  ratios.add(ratio);
  const coord = (value: number) => String(Number(value.toFixed(6)));
  return { ratio, x1: coord(x1), y1: coord(y1), x2: coord(x2), y2: coord(y2) };
 });
}
export function decodeImage(url:string){const match=/^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(url);if(!match)throw Error('无效的图片数据');const data=Buffer.from(match[2],'base64');if(!data.length||data.length>20<<20)throw Error('图片必须在 20 MiB 以内');return data;}
export function prepareImage(url:string,limit:number){
 return prepareImageBytes(decodeImage(url),limit);
}
async function prepareImageBytes(data:Buffer,limit:number,rotation:CoverRotation=0){
 const image=sharp(data,{limitInputPixels:40_000_000}),meta=await image.metadata();
 if(!rotation&&(meta.format==='png'||meta.format==='jpeg')&&data.length<=limit&&(!meta.orientation||meta.orientation===1)){
  return {data,mime:meta.format==='png'?'image/png':'image/jpeg'};
 }
 const oriented=image.autoOrient();
 if(rotation)oriented.rotate(rotation);
 if(rotation&&meta.format==='png'){
  const rotated=await oriented.clone().png().toBuffer();
  if(rotated.length<=limit)return {data:rotated,mime:'image/png'};
 }
 for(const size of [2000,1600,1200,900,640]){
  for(const quality of [85,70,55]){
   const out=await oriented.clone().resize({width:size,height:size,fit:'inside',withoutEnlargement:true}).flatten({background:'#ffffff'}).jpeg({quality}).toBuffer();
   if(out.length<=limit)return {data:out,mime:'image/jpeg'};
  }
 }
 throw Error('图片压缩后仍超过微信接口限制');
}
export async function echoIP(proxy:string,signal:AbortSignal,endpoints:string[]=['https://myip.ipip.net','https://api.ipify.org','https://ifconfig.me/ip']){
 if(proxy){const url=new URL(proxy);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('代理仅支持不含账号密码的 HTTP(S) 地址')}
 const dispatcher=proxy?new ProxyAgent(proxy):undefined;
 try{
  for(const endpoint of endpoints){signal.throwIfAborted();
   try{const r=await request(endpoint,{signal,dispatcher,redirect:'error',headers:{'user-agent':'blc-plugin-publish'}});if(!r.ok)continue;const text=(await r.text()).slice(0,4096);
    const ip=(text.match(/(?:\d{1,3}\.){3}\d{1,3}/g)??[]).find((s:string)=>isIP(s));if(ip)return{ip,via_proxy:!!proxy};
   }catch{signal.throwIfAborted()}
  }
  throw Error('未能获取出口 IP，请检查网络或插件代理设置');
 }finally{void dispatcher?.close()}
}
export class WeChatClient {
 private tokenValue='';private expires=0;private fetching?:Promise<string>;private dispatcher?:ProxyAgent;
 constructor(readonly appID:string,private secret:string,private proxy='',private base='https://api.weixin.qq.com'){
  if(proxy){const url=new URL(proxy);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('代理仅支持不含账号密码的 HTTP(S) 地址');this.dispatcher=new ProxyAgent(proxy)}
 }
 close(){void this.dispatcher?.close()}
 private redact(message:string){for(const value of [this.secret,this.tokenValue])if(value)message=message.split(value).join('[已隐藏]');return message.slice(0,500)}
 async json(path:string,body:unknown,signal:AbortSignal,auth=true){
  const token=auth?await this.token(signal):'';const url=new URL(path,this.base);if(token)url.searchParams.set('access_token',token);
  let response;try{response=await request(url,{method:body===undefined?'GET':'POST',headers:body instanceof FormData?undefined:{'Content-Type':'application/json'},body:body instanceof FormData?body:body===undefined?undefined:JSON.stringify(body),signal,dispatcher:this.dispatcher,redirect:'error'})}catch{signal.throwIfAborted();throw Error('连接微信接口失败，请检查网络或插件代理设置')}
  if(!response.ok)throw Error(`微信接口 HTTP ${response.status}`);
  const text=await response.text();if(text.length>2<<20)throw Error('微信接口响应过大');let data:any;try{data=JSON.parse(text)}catch{throw Error('微信接口返回无效 JSON')}
  if(data.errcode){const message=this.redact(String(data.errmsg??''));if([40001,40014,42001].includes(data.errcode)){this.tokenValue='';this.expires=0}throw new WeChatError(data.errcode,`${hints[data.errcode]??'请求失败'}；${message}`)}return data;
 }
 async token(signal:AbortSignal):Promise<string>{
  if(!this.appID||!this.secret)throw Error('请在插件的账号设置中填写 AppID 与 AppSecret');
  if(this.tokenValue&&Date.now()<this.expires)return this.tokenValue;
  if(!this.fetching)this.fetching=(async()=>{const q=new URLSearchParams({grant_type:'client_credential',appid:this.appID,secret:this.secret});const r=await this.json('/cgi-bin/token?'+q,undefined,signal,false);if(!r.access_token)throw Error('微信未返回 access_token');this.tokenValue=r.access_token;this.expires=Date.now()+Math.max(1,(r.expires_in??7200)-300)*1000;return this.tokenValue})().finally(()=>{this.fetching=undefined});
  return this.fetching;
 }
 async detectIP(signal:AbortSignal){this.tokenValue='';this.expires=0;try{await this.token(signal);return{ip:'',whitelisted:true,via_proxy:!!this.proxy,message:'当前出口已在白名单中'}}catch(error){if(!(error instanceof WeChatError)||error.code!==40164)throw error;const candidates=error.message.match(/(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]{4,}/g)??[];const ip=candidates.find(s=>isIP(s));return{ip:ip??'',whitelisted:false,via_proxy:!!this.proxy,message:error.message}}}
 async upload(dataURL:string,cover:boolean,signal:AbortSignal){
  return this.uploadImage(await prepareImage(dataURL,cover?10<<20:1<<20),cover,signal);
 }
 private async uploadImage({data,mime}:{data:Buffer;mime:string},cover:boolean,signal:AbortSignal){
  const form=new FormData();
  form.set('media',new Blob([new Uint8Array(data)],{type:mime}),mime==='image/png'?'image.png':'image.jpg');
  const result=await this.json(cover?'/cgi-bin/material/add_material?type=image':'/cgi-bin/media/uploadimg',form,signal);
  if(cover?!result.media_id:!result.url)throw Error('微信未返回图片上传结果');
  return result;
 }
 private async materialImage(mediaID:string,signal:AbortSignal){
  const url=new URL('/cgi-bin/material/get_material',this.base);
  url.searchParams.set('access_token',await this.token(signal));
  const response=await request(url,{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({media_id:mediaID}),
   signal,dispatcher:this.dispatcher,redirect:'error',
  }).catch(()=>{
   signal.throwIfAborted();
   throw Error('无法连接微信素材库');
  });
  if(!response.ok||!response.body||response.headers.get('Content-Type')?.includes('application/json')){
   await response.body?.cancel().catch(()=>{});
   throw Error('无法读取微信素材原图，请检查素材是否仍存在');
  }
  const chunks:Buffer[]=[];
  let length=0;
  for await(const chunk of response.body){
   length+=chunk.length;
   if(length>20<<20)throw Error('微信素材原图超过 20 MiB');
   chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks,length);
 }
 async materials(offset:number,count:number,signal:AbortSignal){const r=await this.json('/cgi-bin/material/batchget_material',{type:'image',offset:Math.max(0,offset),count:Math.max(1,Math.min(20,count||20))},signal);return{items:r.item??[],total_count:r.total_count??0,item_count:r.item_count??0};}
 async submitPublication(draftID:string,signal:AbortSignal):Promise<string>{
  const result=await this.json('/cgi-bin/freepublish/submit',{media_id:draftID},signal);
  const id=result.publish_id;
  if(!(typeof id==='string'&&id.trim())&&!(Number.isSafeInteger(id)&&id>0))throw Error('微信未返回有效的发表任务 ID');
  return String(id);
 }
 async publicationStatus(publishID:string,signal:AbortSignal):Promise<{state:'processing'|'published'|'failed';articleID?:string;message?:string}>{
  const result=await this.json('/cgi-bin/freepublish/get',{publish_id:publishID},signal);
  switch(result.publish_status){
   case 0:return {state:'published',articleID: typeof result.article_id==='string' ? result.article_id : undefined};
   case 1:return {state:'processing'};
   case 2:return {state:'failed',message:'微信原创检测未通过'};
   case 3:return {state:'failed',message:'微信发表任务失败'};
   case 4:return {state:'failed',message:'微信审核未通过'};
   case 5:return {state:'failed',message:'已发表的文章已被删除'};
   case 6:return {state:'failed',message:'已发表的文章已被微信限制展示'};
   default:throw Error('微信返回了未知的发表状态');
  }
 }
 async draft(incoming:Draft,signal:AbortSignal,progress:(n:number,message:string)=>Promise<void>=async()=>{}){
  const title=incoming.title?.trim();if(!title||[...title].length>64)throw Error('标题必须为 1–64 个字符');if(!incoming.content?.trim())throw Error('文章正文为空');
  if(!incoming.thumb_media_id&&!incoming.thumb_data_url)throw Error('请选择封面图片');
  const rotation=incoming.cover_rotation??0;
  if(![0,90,180,270].includes(rotation))throw Error('封面旋转角度无效');
  const crops = incoming.cover_crops === undefined ? undefined : coverPercentList(incoming.cover_crops);
  let content=incoming.content;const images=[];let failed=0;
  for(const [index,img]of(incoming.images??[]).entries()){signal.throwIfAborted();await progress((index+1)/((incoming.images?.length??0)+3),'上传正文图片');try{const r=await this.upload(img.data_url,false,signal);content=content.split(img.placeholder).join(r.url);images.push({placeholder:img.placeholder,url:r.url,error:''})}catch(error){signal.throwIfAborted();failed++;images.push({placeholder:img.placeholder,url:'',error:String((error as Error).message)})}}
  let thumb=incoming.thumb_media_id??'';
  if(rotation){
   await progress(.8,'处理并上传封面');
   const original=thumb?await this.materialImage(thumb,signal):decodeImage(incoming.thumb_data_url!);
   const result=await this.uploadImage(await prepareImageBytes(original,10<<20,rotation),true,signal);
   thumb=result.media_id;
  }else if(!thumb){
   await progress(.8,'上传封面');
   thumb=(await this.upload(incoming.thumb_data_url!,true,signal)).media_id;
  }
  const article:any={title,author:incoming.author?.trim()??'',digest:[...(incoming.digest?.trim()??'')].slice(0,120).join(''),content,thumb_media_id:thumb,need_open_comment:incoming.need_open_comment?1:0,only_fans_can_comment:incoming.only_fans_can_comment?1:0};
  if(crops) article.cover_info={crop_percent_list:crops};
  await progress(.95,'创建草稿');const r=await this.json('/cgi-bin/draft/add',{articles:[article]},signal);if(!r.media_id)throw Error('微信未返回草稿 ID');
  return{media_id:r.media_id,images,failed_images:failed,thumb_media_id:thumb,message:failed?`草稿已创建，${failed} 张正文图片上传失败，请在公众号后台补图。`:'草稿已创建，请在公众号后台预览确认后再发表。'};
 }
}
