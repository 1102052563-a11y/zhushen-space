import { create } from 'zustand';
import { extractDndChoices } from './dndChoices';

/** 仅供输入区预填。独立于消息、回放锚点、存档与行动发送，完成或取消即撤掉。 */
type Pending = { id:number; owner:object; choices:string[] };
export const useReadingChoices = create<{ current?: Pending }>(()=>({}));

export function readingChoices() {
  const owner={};
  let seen=false;
  const show=(id:number,choices:string[]|undefined) => {
    if (seen || !choices?.length) return false;
    seen=true;
    useReadingChoices.setState({current:{owner,id,choices}});
    return true;
  };
  return {
    show,
    stream(id:number,prose:string) {
      if (seen || !/<\/dnd-check\s*>/i.test(prose)) return false;
      return show(id,extractDndChoices(prose).dndChoices);
    },
    clear() {
      if (useReadingChoices.getState().current?.owner===owner)
        useReadingChoices.setState({current:undefined});
    },
  };
}
