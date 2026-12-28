import type { Motif } from './catalog';
export function painter(ctx: CanvasRenderingContext2D, kind:'tier'|'bio'|'gear', level:number, motif:Motif|undefined, color:string):(t:number)=>void;
