import {dayMs,isoDay,midnight} from '../core/history.ts'
import type {Picked} from '../core/explore.ts'
export const shift=(d:string,n:number)=>isoDay(midnight(d)+n*dayMs)
export const days=(a:string,b:string)=>1+(midnight(b)-midnight(a))/dayMs
export function calendar(zone:string){
 const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})
 const day=(t:number)=>zone==='UTC'?isoDay(t):fmt.format(t)
 const instant=(t:number)=>new Intl.DateTimeFormat('en-GB',{timeZone:zone,dateStyle:'medium',timeStyle:'long'}).format(t)+' ('+new Date(t).toISOString()+')'
 function start(d:string){
   const t=midnight(d)
   if(zone==='UTC')return t
   let low=t-2*dayMs,high=t+2*dayMs
   while(high-low>1){const mid=Math.floor((low+high)/2);if(day(mid)<d)low=mid;else high=mid}
   return high
 }
 function range(a:string,b:string){
   if(days(a,b)<1)throw Error('Choose an end date on or after the start.')
   return {a,b,start:start(a),end:start(shift(b,1)),zone}
 }
 return {day,instant,start,range}
}
export type Range=ReturnType<ReturnType<typeof calendar>['range']>
export function periods(q:Picked,now:number,first:number,last:number){
 const c=calendar(q.zone!),today=c.day(now)
 // Otherwise `period` is a number of days up to today.
 const recent=q.period==='custom'?c.range(q.start!,q.end!):q.period==='all'?c.range(c.day(first),c.day(last)):
   q.period==='yesterday'?c.range(shift(today,-1),shift(today,-1)):c.range(shift(today,1-(Number(q.period)||30)),today)
 const earlier=q.compare==='off'?null:q.compare==='custom'?c.range(q.from!,q.through!):
   c.range(shift(recent.a,-days(recent.a,recent.b)),shift(recent.a,-1))
 if(earlier&&earlier.end>recent.start)throw Error('Earlier must finish before Recent starts. Your previous dates are still in use.')
 const excluded=(q.exclude||'').split(',').filter(Boolean).map(d=>c.range(d,d))
 return {today,earlier,recent,excluded}
}
export function buckets(r:Range,weekly:boolean){
 const list=[]
 for(let d=r.a;d<=r.b;){
  const sunday=weekly?shift(d,6-(new Date(midnight(d)).getUTCDay()+6)%7):d
  const end=sunday>r.b?r.b:sunday
  list.push({date:d,end});d=shift(end,1)
 }
 return list
}
