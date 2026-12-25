import { publicMvuText } from './publicPaths';

/** 仅允许事务完整回退后，将规则冲突降级为保留正文、变量待核对。 */
export class MvuValidationError extends Error {
  constructor(reason: string) { super(publicMvuText(reason)); }
}
