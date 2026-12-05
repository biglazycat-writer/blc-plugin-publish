import {connect} from 'blc-plugin-sdk/browser';
import {waitForTask, type Json} from 'blc-plugin-sdk';
import type {WeChatMPConfig,WeChatMPDraftInput,WeChatMPDraftResult,WeChatMPEgressIP,WeChatMPMaterialPage,WeChatPublication} from '../types/models';
import type {ChapterIcon,ChapterIconLibrary} from '../../chapter-icon-types';
import type {MaterialType,MaterialUpload,MaterialCounts,MaterialRead} from '../../material-types';
export const sdk=await connect();
export async function invoke<T=unknown>(command:string,args:Json={}):Promise<T>{
 const task=await sdk.commands.invoke(command,args);
 return (await waitForTask(sdk.tasks,task.id,{timeoutMs:300000})).result as T;
}
export async function transfer(value:unknown){const text=JSON.stringify(value);if(new TextEncoder().encode(text).byteLength>32<<20)throw Error('发布内容超过 32 MiB');const id=crypto.randomUUID();for(let offset=0,index=0;offset<text.length;offset+=96*1024,index++)await invoke('transfer.put',{id,index,chunk:text.slice(offset,offset+96*1024)});return id;}
async function readRecord<T>(command: string): Promise<{value:T;hash:string}> {
  let text = '', hash = '';
  for (;;) {
    const part = await invoke<{ chunk: string; total: number; hash: string }>(command, { offset: text.length, hash });
    if (part.total > 32 << 20 || !part.chunk && text.length < part.total) throw Error('无效的发布设置片段');
    hash = part.hash;
    text += part.chunk;
    if (text.length >= part.total) return {value:JSON.parse(text) as T,hash};
  }
}
export async function readArticleRecord<T>(): Promise<T> {return (await readRecord<T>('article.settings.read')).value;}
export async function readImage(src:string){if(src.startsWith('data:'))return src;let result='',hash='';for(;;){const part=await sdk.images.read({src,offset:result.length,hash});hash=part.hash;result+=part.chunk;if(result.length>=part.total)return result;}}
export const publishingApi={
 listSystemFonts:()=>sdk.ui.listSystemFonts(),
 readFavoriteFonts:()=>sdk.storage.get('heading-font-favorites'),
 saveFavoriteFonts:(fonts:string[])=>sdk.storage.set('heading-font-favorites',fonts),
 readChapterIcons:async():Promise<ChapterIconLibrary>=>{const {value,hash}=await readRecord<ChapterIcon[]>('chapter.icons.read');return {icons:value,revision:hash};},
 saveChapterIcons:async(icons:ChapterIcon[],revision:string)=>invoke<{saved:boolean}>('chapter.icons.save',{transferId:await transfer({icons,revision})}),
 getWeChatMPConfig:()=>invoke<WeChatMPConfig>('config.read'),
 saveWeChatMPConfig:(value:WeChatMPConfig,clearSecret:boolean)=>invoke<WeChatMPConfig>('config.save',{...value,clearSecret}),
 testWeChatMPConnection:()=>invoke<WeChatMPConfig>('connection.test'),
 detectWeChatMPEgressIP:()=>invoke<WeChatMPEgressIP>('connection.ip'),
 listWeChatMPMaterial:(offset:number,count:number,type:MaterialType='image')=>invoke<WeChatMPMaterialPage>('materials.list',{offset,count,type}),
 getMaterialCounts:()=>invoke<MaterialCounts>('materials.counts'),
 uploadMaterial:async(value:MaterialUpload)=>invoke<{media_id:string;url:string}>('materials.upload',{transferId:await transfer(value)}),
 deleteMaterial:(media_id:string)=>invoke<{deleted:boolean}>('materials.delete',{media_id}),
 readMaterial:async(type:MaterialType,media_id:string):Promise<{blob?:Blob;url?:string;title?:string;introduction?:string}>=>{
  let text='',hash='',mime='',total=-1;
  for(;;){
   const part=await invoke<MaterialRead>('materials.read',{type,media_id,offset:text.length,hash});
   if(part.url)return {url:part.url,title:part.title,introduction:part.introduction};
   if(!Number.isSafeInteger(part.total)||part.total<1||part.total>15<<20||typeof part.chunk!=='string'||!part.chunk&&text.length<part.total||text.length+part.chunk.length>part.total||hash&&hash!==part.hash||total!==-1&&total!==part.total)throw Error('无效的素材预览片段');
   text+=part.chunk;hash=part.hash;mime=part.mime;total=part.total;
   if(text.length>=part.total){const binary=atob(text),bytes=Uint8Array.from(binary,char=>char.charCodeAt(0));return {blob:new Blob([bytes],{type:mime})};}
  }
 },
 createWeChatMPDraft:async(value:WeChatMPDraftInput)=>invoke<WeChatMPDraftResult>('draft.create',{transferId:await transfer(value)}),
 schedulePublication:async(value:WeChatMPDraftInput,at:string)=>invoke<WeChatPublication>('publication.schedule',{transferId:await transfer(value),at}),
 listPublications:()=>invoke<WeChatPublication[]>('publication.list'),
 cancelPublication:(id:string)=>invoke<WeChatPublication>('publication.cancel',{id}),
 readImageAsDataURL:readImage,
};
