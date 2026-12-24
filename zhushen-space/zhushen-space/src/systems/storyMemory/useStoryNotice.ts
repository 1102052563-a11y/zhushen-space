import {useCallback, useEffect, useRef, useState} from 'react';

export function useStoryNotice() {
  const [nmPhaseLog, log] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const setNmPhaseLog = useCallback((text:string, duration = 0) => {
    clearTimeout(timer.current);
    log(text);
    if (duration > 0) timer.current = setTimeout(() => log(''),duration);
  }, []);
  return {nmPhaseLog, setNmPhaseLog};
}
