import type {HistoryResult} from '../helper/history-view.mts';
import {dayMs,isoDay,midnight} from '../core/history';

const colors=['#438ddd','#e68735','#29a390','#b779d0','#ce647c','#859632'];
export function historyChart(data:HistoryResult,width:number) {
  const {start,end,groups}=data;
  const peak=groups.reduce((max,g)=>g.points.reduce((n,p)=>Math.max(n,p.value??0),max),0);
  const days=(end-start)/dayMs;
  const x=(t:number)=>20+460*((t-start)/dayMs+.5)/days;
  const y=(v:number)=>135-120*v/(peak||1);
  const marks=[...new Set(data.events.filter(e=>e.at>=start&&e.at<end).map(e=>isoDay(e.at)))];
  const lines=marks.map(day=>`<path d="M${x(midnight(day))} 8v127" stroke="#999" stroke-dasharray="2 5"/>`);
  const series=groups.map((g,i)=>{
    const color=colors[i%colors.length];
    const cells=Array<string>(Math.min(days,Math.max(8,width-6))).fill(' ');
    let previous:{t:number;y:number}|undefined;
    for (const p of g.points) {
      if (p.value==null) continue;
      const t=midnight(p.day),height=y(p.value);
      if (previous && t-previous.t===dayMs) lines.push(
        `<path d="M${x(previous.t)} ${previous.y} L${x(t)} ${height}" stroke="${color}" stroke-width="2"/>`);
      lines.push(`<circle cx="${x(t)}" cy="${height}" r="3" fill="${color}"/>`);
      previous={t,y:height};
      const index=Math.floor((t-start)/(end-start)*cells.length);
      const bar='▁▂▃▄▅▆▇█'[Math.round(7*p.value/(peak||1))]!;
      if (cells[index]!<bar) cells[index]=bar;
    }
    return {label:g.label,color,bars:cells.join('')};
  });
  return {peak,series,compressed:days>Math.max(8,width-6),
    svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 145" width="500" height="145"><path d="M15 135H485" stroke="#999"/>${lines.join('')}</svg>`};
}
